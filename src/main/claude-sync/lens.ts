// Claude → MA: the reverse direction of transform.ts. Each pull takes Claude's
// edited copy plus MA's original and writes back only what Claude can express,
// so MA-only fields (icon, globs, MA tool names Claude has no word for) survive.
// Pure; index.ts does the I/O.

import matter from 'gray-matter';
import type { EnvValue, ExtensionConfig } from '../extensions/types';
import { isInputRef, isSecretRef } from '../extensions/types';
import type { PullAbility } from './plan';
import { CLAUDE_EXTRAS_KEY, guideEnvSection, mapTool } from './transform';

const REVERSE_TOOL: Record<string, string> = {
  Read: 'read',
  Write: 'write',
  Edit: 'edit',
  Bash: 'bash',
  Grep: 'grep',
  Glob: 'find',
  WebFetch: 'web_fetch',
  WebSearch: 'web_search',
  Task: 'agent',
};

/** Splits `Read, Bash(git add:*, git commit:*)` on top-level commas only. */
export function splitTools(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value !== 'string') return [];
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ' ') && depth === 0) {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Claude's tool list back in MA's words. Keeps MA's own spelling for tools that
 * still map, keeps tools Claude can't express, and adds new ones.
 */
export function reverseTools(claudeTools: string[], original: string[] = []): string[] {
  const wanted = new Set(claudeTools);
  const covered = new Set<string>();
  const out: string[] = [];
  for (const tool of original) {
    const claude = mapTool(tool);
    if (claude === null) out.push(tool);
    else if (wanted.has(claude)) {
      out.push(tool);
      covered.add(claude);
    }
  }
  const capitalized = original.length > 0 && original.every((t) => /^[A-Z]/.test(t));
  for (const tool of claudeTools) {
    if (covered.has(tool)) continue;
    covered.add(tool);
    const ma = REVERSE_TOOL[tool];
    out.push(ma ? (capitalized && !ma.includes('_') ? capitalize(ma) : ma) : tool);
  }
  return [...new Set(out)];
}

function parse(text: string): { data: Record<string, unknown>; body: string } {
  // Copy: gray-matter caches parsed results by input string.
  const parsed = matter(text);
  return { data: { ...(parsed.data as Record<string, unknown>) }, body: parsed.content };
}

function stringify(body: string, data: Record<string, unknown>): string {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  return Object.keys(clean).length > 0 ? matter.stringify(body, clean) : body;
}

function extrasExcept(data: Record<string, unknown>, known: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => !known.includes(k)));
}

const SKILL_KNOWN = ['name', 'description', 'allowed-tools'];
const AGENT_KNOWN = ['name', 'description', 'tools', 'model'];

function setExtras(data: Record<string, unknown>, extras: Record<string, unknown>): void {
  if (Object.keys(extras).length > 0) data[CLAUDE_EXTRAS_KEY] = extras;
  else delete data[CLAUDE_EXTRAS_KEY];
}

function setTools(data: Record<string, unknown>, field: string, tools: string[]): void {
  if (tools.length > 0) data[field] = tools;
  else delete data[field];
}

const isIcon = (rel: string): boolean => /^icon\.[a-z0-9]+$/i.test(rel);

export interface SkillPull {
  /** Every file the MA skill should have, SKILL.md included (icons untouched). */
  files: Map<string, string>;
  /** MA files Claude no longer has. */
  deletes: string[];
}

/** `maFiles` is MA's skill folder as it is now, SKILL.md included. */
export function pullSkill(
  claudeFiles: Map<string, string>,
  maFiles: Map<string, string>,
): SkillPull {
  const claude = parse(claudeFiles.get('SKILL.md') ?? '');
  const ma = parse(maFiles.get('SKILL.md') ?? '');
  const data = { ...ma.data };
  if (typeof claude.data.description === 'string') data.description = claude.data.description;
  setTools(
    data,
    'alwaysAllow',
    reverseTools(
      splitTools(claude.data['allowed-tools']),
      Array.isArray(ma.data.alwaysAllow) ? (ma.data.alwaysAllow as string[]) : [],
    ),
  );
  setExtras(data, extrasExcept(claude.data, SKILL_KNOWN));

  // MA's icon stays MA's: a Claude-side icon.* never overwrites it.
  const files = new Map([...claudeFiles].filter(([rel]) => !isIcon(rel)));
  files.set('SKILL.md', stringify(claude.body, data));
  const deletes = [...maFiles.keys()].filter((rel) => !files.has(rel) && !isIcon(rel));
  return { files, deletes };
}

/** `acceptModel` says whether MA knows Claude's model id; unknown ones keep MA's. */
export function pullAgent(
  claudeText: string,
  maText: string,
  acceptModel: (model: string) => boolean,
): { text: string; warnings: string[] } {
  const claude = parse(claudeText);
  const ma = parse(maText);
  const data = { ...ma.data };
  const warnings: string[] = [];
  if (typeof claude.data.description === 'string') data.description = claude.data.description;
  setTools(
    data,
    'tools',
    reverseTools(
      splitTools(claude.data.tools),
      Array.isArray(ma.data.tools) ? (ma.data.tools as string[]) : [],
    ),
  );
  const model = claude.data.model;
  if (model === undefined || model === 'inherit') delete data.model;
  else if (typeof model === 'string' && acceptModel(model)) data.model = model;
  else if (model !== data.model) warnings.push(`kept MA's model; MA doesn't know "${model}"`);
  setExtras(data, extrasExcept(claude.data, AGENT_KNOWN));
  return { text: stringify(claude.body, data), warnings };
}

/** Claude's copy of an extension guide back into guide.md, minus the env note MA appended. */
export function pullGuide(
  claudeSkillMd: string,
  guideText: string,
  envNames: string[],
  configDescription: string,
): string {
  const claude = parse(claudeSkillMd);
  const guide = parse(guideText);
  let body = claude.body.trimEnd();
  const section = guideEnvSection(envNames).trim();
  if (section && body.endsWith(section)) body = body.slice(0, -section.length).trimEnd();
  const data = { ...guide.data };
  const description = claude.data.description;
  const current = (guide.data.description as string | undefined) || configDescription;
  if (typeof description === 'string' && description !== current) data.description = description;
  return stringify(`${body.trim()}\n`, data);
}

/* ------------------------------ values ------------------------------ */

export type ValueWrite = { store: 'secret' | 'input'; key: string; value: string };

/** Where a Claude value goes in MA (null: nothing to write), or why it can't. */
export function envWrite(name: string, ref: EnvValue, value: string): ValueWrite | null | string {
  if (isSecretRef(ref)) return { store: 'secret', key: ref.secret, value };
  if (isInputRef(ref)) return { store: 'input', key: ref.input, value: value.trim() };
  if (ref === value) return null;
  return `${name} is fixed in extension.json; edit it there`;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const sameList = (a: unknown, b: unknown): boolean =>
  JSON.stringify(Array.isArray(a) ? a : []) === JSON.stringify(Array.isArray(b) ? b : []);

/**
 * What a pull of an MCP server's Claude config writes into MA. Only env values
 * bound to MA's setup can come back; command, args, url, and headers live in
 * extension.json, which MA doesn't rewrite.
 */
export function mcpPull(
  config: ExtensionConfig,
  claude: Record<string, unknown>,
): { ok: true; writes: ValueWrite[] } | { ok: false; reason: string } {
  const mcp = config.mcp;
  if (!mcp) return { ok: false, reason: 'not an MCP extension' };
  const fixed = 'is fixed in extension.json; edit it there';
  if (mcp.transport !== 'stdio') {
    return { ok: false, reason: `the server's url/headers ${fixed}` };
  }
  if (claude.command !== mcp.command || !sameList(claude.args, mcp.args)) {
    return { ok: false, reason: `the command/args ${fixed}` };
  }
  const claudeEnv = isRecord(claude.env) ? claude.env : {};
  const bound = mcp.envFromBinding ? (config.env ?? {}) : {};
  const writes: ValueWrite[] = [];
  for (const key of Object.keys(claudeEnv)) {
    if (!(key in bound)) return { ok: false, reason: `${key} was added in Claude` };
  }
  for (const [key, ref] of Object.entries(bound)) {
    const value = claudeEnv[key];
    if (typeof value !== 'string') return { ok: false, reason: `${key} was removed in Claude` };
    const write = envWrite(key, ref, value);
    if (typeof write === 'string') return { ok: false, reason: write };
    if (write) writes.push(write);
  }
  return { ok: true, writes };
}

export function envPull(name: string, ref: EnvValue | undefined): PullAbility {
  if (ref === undefined) return { ok: false, reason: 'not in extension.json' };
  if (isSecretRef(ref) || isInputRef(ref)) return { ok: true };
  return { ok: false, reason: `${name} is fixed in extension.json; edit it there` };
}

/* ------------------------------ import ------------------------------ */

export function importSkill(claudeFiles: Map<string, string>, name: string): Map<string, string> {
  const claude = parse(claudeFiles.get('SKILL.md') ?? '');
  const data: Record<string, unknown> = {
    name,
    description:
      typeof claude.data.description === 'string' && claude.data.description
        ? claude.data.description
        : name,
  };
  setTools(data, 'alwaysAllow', reverseTools(splitTools(claude.data['allowed-tools'])));
  setExtras(data, extrasExcept(claude.data, SKILL_KNOWN));
  const files = new Map(claudeFiles);
  files.set('SKILL.md', stringify(claude.body, data));
  return files;
}

export function importAgent(
  claudeText: string,
  name: string,
  acceptModel: (model: string) => boolean,
): string {
  const claude = parse(claudeText);
  const data: Record<string, unknown> = {
    name,
    description:
      typeof claude.data.description === 'string' && claude.data.description
        ? claude.data.description
        : name,
  };
  setTools(data, 'tools', reverseTools(splitTools(claude.data.tools)));
  const model = claude.data.model;
  if (typeof model === 'string' && model !== 'inherit' && acceptModel(model)) data.model = model;
  setExtras(data, extrasExcept(claude.data, AGENT_KNOWN));
  return stringify(claude.body, data);
}

export interface McpImport {
  config: ExtensionConfig;
  guide: string;
  /** Env values to store in MA's keychain, keyed by secret name. */
  secrets: Record<string, string>;
}

/**
 * A Claude MCP server as an MA extension. Every env value becomes a secret,
 * since MA can't tell tokens from settings. HTTP servers with headers aren't
 * imported: MA's headers are plain text in extension.json.
 */
export function importMcp(slug: string, claude: Record<string, unknown>): McpImport | string {
  const base = {
    schemaVersion: 1 as const,
    slug,
    name: slug,
    description: `MCP server imported from Claude Code (${slug}).`,
    version: '0.1.0',
    provenance: { createdBy: 'user' as const, createdAt: new Date().toISOString() },
  };
  // No body: a guide body would itself sync back to Claude as a skill.
  const guide = (description: string) => stringify('', { name: slug, description });
  const type = typeof claude.type === 'string' ? claude.type : 'stdio';

  if (type === 'http' || type === 'sse') {
    if (typeof claude.url !== 'string') return 'no url';
    if (isRecord(claude.headers) && Object.keys(claude.headers).length > 0) {
      return 'its headers may hold credentials; add it in MA by hand';
    }
    return {
      config: { ...base, mcp: { transport: type, url: claude.url } },
      guide: guide(base.description),
      secrets: {},
    };
  }
  if (type !== 'stdio' || typeof claude.command !== 'string') return `unsupported type "${type}"`;

  const env = isRecord(claude.env) ? claude.env : {};
  const secrets: Record<string, string> = {};
  const envConfig: Record<string, EnvValue> = {};
  const fields: Record<string, { label: string }> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue;
    // Names differing only in case (`Token`/`TOKEN`) mustn't share one secret.
    let secret = key.toLowerCase();
    for (let n = 2; secret in secrets; n++) secret = `${key.toLowerCase()}_${n}`;
    envConfig[key] = { secret };
    secrets[secret] = value;
    fields[secret] = { label: key };
  }
  const hasEnv = Object.keys(envConfig).length > 0;
  return {
    config: {
      ...base,
      mcp: {
        transport: 'stdio',
        command: claude.command,
        args: Array.isArray(claude.args) ? claude.args.map(String) : [],
        ...(hasEnv ? { envFromBinding: true } : {}),
      },
      ...(hasEnv ? { env: envConfig, setup: { fields } } : {}),
    },
    guide: guide(base.description),
    secrets,
  };
}
