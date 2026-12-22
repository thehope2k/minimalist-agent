// MA's side of the sync: what each asset would look like in Claude, and
// whether Claude's copy could come back.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import matter from 'gray-matter';
import { loadAllSkills, type LoadedSkill } from '../skills/storage';
import { loadAllAgents, type LoadedAgent } from '../agents/storage';
import { loadAllExtensions } from '../extensions/storage';
import { envLookupFor } from '../extensions/setup';
import { isSecretRef, type LoadedExtension } from '../extensions/types';
import type { Desired } from './plan';
import { hashOf, hashTree, readTree, type ClaudeSnapshot, type Target } from './claude-state';
import {
  claudeExtrasOf,
  convertAgent,
  convertGuide,
  convertMcp,
  convertSkill,
  resolveForClaude,
  toClaudeName,
  type EnvResolution,
} from './transform';
import { envPull, mcpPull } from './lens';

export const SECRET_SKIP = 'needs a secret (turn on "Include secrets" to sync it)';
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const isIconFile = (rel: string): boolean => /^icon\.[a-z0-9]+$/i.test(rel);

export type Origin =
  | { type: 'skill'; skill: LoadedSkill }
  | { type: 'agent'; agent: LoadedAgent }
  | { type: 'guide'; ext: LoadedExtension; envNames: string[] }
  | { type: 'env'; ext: LoadedExtension; key: string }
  | { type: 'mcp'; ext: LoadedExtension };

export type Payload = { files: Map<string, string> } | { text: string };

export interface Entry extends Desired {
  origin: Origin;
  payload?: Payload;
  /** Secret values to mask when showing this item. */
  secrets: string[];
}

function frontmatterExtras(file: string): Record<string, unknown> {
  try {
    return claudeExtrasOf(matter(readFileSync(file, 'utf8')).data as Record<string, unknown>);
  } catch {
    return {};
  }
}

function extensionEnv(ext: LoadedExtension): Record<string, EnvResolution> {
  const lookup = envLookupFor(ext.slug);
  return Object.fromEntries(
    Object.entries(ext.config.env ?? {}).map(([key, value]) => [
      key,
      resolveForClaude(value, lookup),
    ]),
  );
}

const secretValues = (env: Record<string, EnvResolution>): string[] =>
  Object.values(env).flatMap((e) => (e.kind === 'value' && e.secret ? [e.value] : []));

export function collect(
  target: Target,
  snapshot: ClaudeSnapshot,
  includeSecrets: boolean,
  cliFound: boolean,
): Entry[] {
  const entries: Entry[] = [];
  const cwd = target.kind === 'project' ? target.root : undefined;
  const tier = target.kind === 'project' ? 'project' : 'user';
  const pullable = { ok: true } as const;

  for (const skill of loadAllSkills(cwd).filter((s) => s.source === tier)) {
    const converted = convertSkill(skill, frontmatterExtras(join(skill.path, 'SKILL.md')));
    const files = readTree(skill.path, (rel) => rel === 'SKILL.md' || isIconFile(rel));
    files.set('SKILL.md', converted.content);
    entries.push({
      kind: 'skill',
      name: converted.name,
      source: `Skill · ${skill.metadata.name}`,
      hash: hashTree(files),
      warnings: converted.warnings,
      pull: pullable,
      diffable: true,
      payload: { files },
      origin: { type: 'skill', skill },
      secrets: [],
    });
  }

  for (const agent of loadAllAgents(cwd).filter((a) => a.source === tier)) {
    const converted = convertAgent(agent, frontmatterExtras(join(agent.path, 'AGENT.md')));
    entries.push({
      kind: 'agent',
      name: converted.name,
      source: `Agent · ${agent.metadata.name}`,
      hash: hashOf(converted.content),
      warnings: converted.warnings,
      pull: pullable,
      diffable: true,
      payload: { text: converted.content },
      origin: { type: 'agent', agent },
      secrets: [],
    });
  }

  for (const ext of loadAllExtensions(cwd).filter((e) => e.scope === tier)) {
    entries.push(...collectExtension(ext, snapshot, includeSecrets, cliFound));
  }
  return entries;
}

function collectExtension(
  ext: LoadedExtension,
  snapshot: ClaudeSnapshot,
  includeSecrets: boolean,
  cliFound: boolean,
): Entry[] {
  const entries: Entry[] = [];
  const source = `Extension · ${ext.guideFrontmatter.name || ext.config.name}`;
  const disabled = (ext.config as { enabled?: boolean }).enabled === false;
  const env = extensionEnv(ext);
  const secrets = secretValues(env);

  if (ext.config.mcp) {
    const name = toClaudeName(ext.slug);
    const claude = snapshot.mcpServers.get(name);
    const pullResult = claude ? mcpPull(ext.config, claude) : { ok: true as const };
    const base = {
      kind: 'mcp' as const,
      name,
      source,
      warnings: [],
      origin: { type: 'mcp' as const, ext },
      secrets,
      diffable: true,
      pull: pullResult.ok ? ({ ok: true } as const) : pullResult,
    };
    // Hash with secrets even when they won't be written, so Claude-side edits still show.
    const result = convertMcp(ext, env, true);
    if (disabled) entries.push({ ...base, skip: 'disabled in MA' });
    else if (!cliFound) entries.push({ ...base, skip: 'Claude Code CLI (`claude`) not found' });
    else if (!result.ok) {
      const missing = Object.values(env).some((e) => e.kind === 'missing');
      entries.push(
        missing ? { ...base, unavailable: result.reason } : { ...base, skip: result.reason },
      );
    } else {
      entries.push({
        ...base,
        hash: hashOf(result.converted.content),
        pushBlock: result.usesSecrets && !includeSecrets ? SECRET_SKIP : undefined,
        payload: { text: result.converted.content },
      });
    }
  } else {
    for (const [key, res] of Object.entries(env)) {
      const ref = ext.config.env?.[key];
      const base = {
        kind: 'env' as const,
        name: key,
        source,
        warnings: [],
        origin: { type: 'env' as const, ext, key },
        secrets: res.kind === 'value' && res.secret ? [res.value] : [],
        diffable: true,
        pull: envPull(key, ref),
      };
      if (disabled) entries.push({ ...base, skip: 'disabled in MA' });
      else if (!ENV_KEY.test(key)) entries.push({ ...base, skip: 'not a valid variable name' });
      else if (res.kind === 'missing') {
        entries.push({ ...base, unavailable: "setup value isn't filled in yet in MA" });
      } else {
        entries.push({
          ...base,
          hash: hashOf(res.value),
          pushBlock: res.secret && !includeSecrets ? SECRET_SKIP : undefined,
          payload: { text: res.value },
        });
      }
    }
  }

  if (ext.guideBody.trim()) {
    const envNames = ext.config.mcp ? [] : Object.keys(env);
    const guide = convertGuide(ext, envNames);
    const files = new Map([['SKILL.md', guide.content]]);
    entries.push({
      kind: 'skill',
      name: guide.name,
      source: `${source} (guide)`,
      warnings: guide.warnings,
      pull: { ok: true },
      diffable: true,
      origin: { type: 'guide', ext, envNames },
      secrets: [],
      ...(disabled ? { skip: 'disabled in MA' } : { hash: hashTree(files), payload: { files } }),
    });
  }
  return entries;
}

/** True when env value `ref` of `ext` is a secret (for masking diffs). */
export const isSecretEnv = (ext: LoadedExtension, key: string): boolean => {
  const ref = ext.config.env?.[key];
  return ref !== undefined && isSecretRef(ref);
};
