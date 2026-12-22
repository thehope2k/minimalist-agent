import matter from 'gray-matter';
import type { LoadedSkill } from '../skills/types';
import type { LoadedAgent } from '../agents/types';
import type { EnvValue, LoadedExtension } from '../extensions/types';
import { isInputRef, isSecretRef, isPlaceholderValue } from '../extensions/types';

export function toClaudeName(slug: string): string {
  return (
    slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64) || 'unnamed'
  );
}

// `ls` has no Claude counterpart; Glob covers listing.
const TOOL_MAP: Record<string, string> = {
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  bash: 'Bash',
  grep: 'Grep',
  find: 'Glob',
  glob: 'Glob',
  ls: 'Glob',
  web_fetch: 'WebFetch',
  webfetch: 'WebFetch',
  web_search: 'WebSearch',
  websearch: 'WebSearch',
  agent: 'Task',
  task: 'Task',
  todowrite: 'TodoWrite',
};

const CLAUDE_NATIVE = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Bash',
  'BashOutput',
  'KillShell',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
  'Task',
  'TodoWrite',
  'NotebookEdit',
  'SlashCommand',
  'Skill',
]);

/** Claude tool names MA keeps verbatim (they come back from Claude on a pull). */
export function isClaudeNativeTool(tool: string): boolean {
  return CLAUDE_NATIVE.has(tool) || tool.startsWith('mcp__') || /^[A-Z][A-Za-z]+\(.+\)$/.test(tool);
}

/** The Claude name for an MA tool, or null when Claude has none. */
export function mapTool(tool: string): string | null {
  return TOOL_MAP[tool.toLowerCase()] ?? (isClaudeNativeTool(tool) ? tool : null);
}

export function mapTools(tools: string[] | undefined): { mapped: string[]; dropped: string[] } {
  const mapped: string[] = [];
  const dropped: string[] = [];
  for (const tool of tools ?? []) {
    const claude = mapTool(tool);
    if (!claude) dropped.push(tool);
    else if (!mapped.includes(claude)) mapped.push(claude);
  }
  return { mapped, dropped };
}

/**
 * Frontmatter keys Claude understands but MA doesn't, kept under `claude:` in
 * MA's file so a pull followed by a push loses nothing.
 */
export const CLAUDE_EXTRAS_KEY = 'claude';

export function claudeExtrasOf(frontmatter: Record<string, unknown>): Record<string, unknown> {
  const extras = frontmatter[CLAUDE_EXTRAS_KEY];
  return extras && typeof extras === 'object' && !Array.isArray(extras)
    ? (extras as Record<string, unknown>)
    : {};
}

function withExtras(
  data: Record<string, unknown>,
  extras: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...data };
  for (const [k, v] of Object.entries(extras)) if (!(k in out)) out[k] = v;
  return out;
}

const MA_ONLY_PATTERNS: Array<[RegExp, string]> = [
  [/\bbrowser_tool\b/, 'browser_tool'],
  [/\bweb_fetch\b/, 'web_fetch (Claude: WebFetch)'],
  [/\bweb_search\b/, 'web_search (Claude: WebSearch)'],
  [/\bRequest(Approval|Decision|Feedback|Guidance|Preference)\b/, 'collaboration tools'],
  [/\b(CreatePlan|UpdatePlan|CompletePhase)\b/, 'planning tools'],
  [/(^|\s)@[a-z0-9][a-z0-9-]*\b/m, '@-mentions'],
];

export function maOnlyReferences(text: string): string[] {
  return MA_ONLY_PATTERNS.filter(([re]) => re.test(text)).map(([, label]) => label);
}

export interface Converted {
  name: string;
  /** For MCP servers, the JSON passed to `claude mcp add-json`. */
  content: string;
  warnings: string[];
}

export function convertSkill(skill: LoadedSkill, extras: Record<string, unknown> = {}): Converted {
  const { mapped, dropped } = mapTools(skill.metadata.alwaysAllow);
  let data: Record<string, unknown> = {
    name: toClaudeName(skill.slug),
    description: skill.metadata.description,
  };
  if (mapped.length > 0) data['allowed-tools'] = mapped.join(', ');
  data = withExtras(data, extras);
  const warnings = maOnlyReferences(skill.content).map((r) => `uses ${r}`);
  if (dropped.length > 0)
    warnings.push(`no Claude equivalent for allowed tool(s): ${dropped.join(', ')}`);
  return { name: data.name as string, content: matter.stringify(skill.content, data), warnings };
}

export function convertAgent(agent: LoadedAgent, extras: Record<string, unknown> = {}): Converted {
  const { mapped, dropped } = mapTools(agent.metadata.tools);
  let data: Record<string, unknown> = {
    name: toClaudeName(agent.slug),
    description: agent.metadata.description,
  };
  if (mapped.length > 0) data.tools = mapped.join(', ');
  if (agent.metadata.model) data.model = agent.metadata.model;
  data = withExtras(data, extras);
  const warnings = maOnlyReferences(agent.content).map((r) => `uses ${r}`);
  if (dropped.length > 0) warnings.push(`no Claude equivalent for tool(s): ${dropped.join(', ')}`);
  return { name: data.name as string, content: matter.stringify(agent.content, data), warnings };
}

/** Appended to a CLI-bound extension's guide; stripped again on a pull. */
export function guideEnvSection(envNames: string[]): string {
  return envNames.length > 0
    ? `\n## Environment\n\nThis integration reads these environment variables: ${envNames
        .map((n) => `\`${n}\``)
        .join(', ')}.`
    : '';
}

export function convertGuide(ext: LoadedExtension, envNames: string[]): Converted {
  const body = [ext.guideBody.trim(), guideEnvSection(envNames)].join('\n').trim();
  const data = {
    name: toClaudeName(ext.slug),
    description: ext.guideFrontmatter.description || ext.config.description,
  };
  return {
    name: data.name,
    content: matter.stringify(`${body}\n`, data),
    warnings: maOnlyReferences(body).map((r) => `uses ${r}`),
  };
}

export type EnvResolution = { kind: 'value'; value: string; secret: boolean } | { kind: 'missing' };

export function resolveForClaude(
  value: EnvValue,
  lookup: {
    secret: (k: string) => string | null | undefined;
    input: (k: string) => string | null | undefined;
  },
): EnvResolution {
  if (isSecretRef(value)) {
    const v = lookup.secret(value.secret);
    return v ? { kind: 'value', value: v, secret: true } : { kind: 'missing' };
  }
  if (isInputRef(value)) {
    const v = lookup.input(value.input);
    return v ? { kind: 'value', value: v, secret: false } : { kind: 'missing' };
  }
  if (isPlaceholderValue(value)) return { kind: 'missing' };
  // `${VAR}` passes through: Claude Code expands it from its own environment.
  return { kind: 'value', value, secret: false };
}

export type McpConversion =
  | { ok: true; converted: Converted; usesSecrets: boolean }
  | { ok: false; reason: string; usesSecrets: boolean };

export function convertMcp(
  ext: LoadedExtension,
  env: Record<string, EnvResolution>,
  includeSecrets: boolean,
): McpConversion {
  const mcp = ext.config.mcp;
  const name = toClaudeName(ext.slug);
  const usesSecrets = Object.values(env).some((e) => e.kind === 'value' && e.secret);
  if (!mcp) return { ok: false, reason: 'not an MCP extension', usesSecrets };
  if (mcp.transport !== 'stdio') {
    if (mcp.auth) {
      return {
        ok: false,
        reason: "signs in through MA's connection; Claude can't reuse it",
        usesSecrets,
      };
    }
    return {
      ok: true,
      usesSecrets: false,
      converted: {
        name,
        content: canonicalMcp({ type: mcp.transport, url: mcp.url, headers: mcp.headers }),
        warnings: [],
      },
    };
  }
  const out: Record<string, string> = {};
  if (mcp.envFromBinding) {
    for (const [key, res] of Object.entries(env)) {
      if (res.kind === 'missing') {
        return { ok: false, reason: `setup value ${key} isn't filled in yet in MA`, usesSecrets };
      }
      if (res.secret && !includeSecrets) {
        return {
          ok: false,
          reason: 'needs a secret (turn on "Include secrets" to sync it)',
          usesSecrets,
        };
      }
      out[key] = res.value;
    }
  }
  return {
    ok: true,
    usesSecrets,
    converted: {
      name,
      content: canonicalMcp({ type: 'stdio', command: mcp.command, args: mcp.args, env: out }),
      warnings: [],
    },
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The JSON MA passes to `claude mcp add-json`, rebuilt from either side with
 * the same key order and omissions so equal configs hash equally.
 */
export function canonicalMcp(config: Record<string, unknown>): string {
  const type = typeof config.type === 'string' ? config.type : 'stdio';
  if (type !== 'stdio') {
    const headers = isRecord(config.headers) ? config.headers : undefined;
    return JSON.stringify({
      type,
      url: config.url,
      ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    });
  }
  const env = isRecord(config.env) ? config.env : undefined;
  return JSON.stringify({
    type: 'stdio',
    command: config.command,
    args: Array.isArray(config.args) ? config.args : [],
    ...(env && Object.keys(env).length > 0 ? { env } : {}),
  });
}
