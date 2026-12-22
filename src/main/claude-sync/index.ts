// Two-way sync between MA and Claude Code. See docs/CLAUDE-SYNC.md.

import { relative, join } from 'node:path';
import { invalidateSkillsCache } from '../skills/storage';
import { invalidateAgentsCache } from '../agents/storage';
import { invalidateExtensionsCache } from '../extensions/storage';
import { loadExtensionSecrets } from '../extensions/secrets';
import { createLogger } from '../logger';
import type {
  ClaudeSyncChoices,
  ClaudeSyncDiff,
  ClaudeSyncGroup,
  ClaudeSyncItem,
  ClaudeSyncPlan,
  ClaudeSyncResult,
} from '../../shared/electron-api';
import {
  buildPlan,
  isChange,
  manifestKey,
  nextExcluded,
  splitKey,
  type ClaudeOnly,
  type Manifest,
} from './plan';
import {
  agentFile,
  claudeDirOf,
  existingHash,
  findClaudeCli,
  hashOf,
  isBinaryEntry,
  listClaudeItems,
  manifestPath,
  readClaudeItem,
  readManifest,
  readSnapshot,
  skillDir,
  updateGitExclude,
  writeManifest,
  type ClaudeContent,
  type ClaudeSnapshot,
  type Target,
} from './claude-state';
import { collect, SECRET_SKIP, type Entry } from './collect';
import { importItem, pull, push, remove } from './apply';
import { Journal, journalCanHoldSecrets, snapshotPath, undoInfo } from './journal';
import { toClaudeName } from './transform';
import { importMcp } from './lens';
import { lineDiff } from './diff';
import { notifySynced, withSyncLock } from './lock';
import { projectTargets } from './targets';

const log = createLogger('claude-sync');

interface GroupPlan {
  target: Target;
  group: ClaudeSyncGroup;
  entries: Entry[];
  snapshot: ClaudeSnapshot;
  manifest: Manifest;
  savedExcluded: string[];
}

const groupId = (t: Target): string => (t.kind === 'user' ? 'user' : t.root);

function invalidateAssets(cwd?: string): void {
  invalidateSkillsCache(cwd);
  invalidateAgentsCache(cwd);
  invalidateExtensionsCache(cwd);
}

/** Claude items MA could import: names that are valid MA slugs as they are. */
function claudeOnly(target: Target, snapshot: ClaudeSnapshot): ClaudeOnly[] {
  return listClaudeItems(target, snapshot).filter(
    (c) =>
      toClaudeName(c.name) === c.name &&
      (c.kind !== 'mcp' ||
        typeof importMcp(c.name, snapshot.mcpServers.get(c.name) ?? {}) !== 'string'),
  );
}

function planGroup(
  target: Target,
  label: string,
  includeSecrets: boolean,
  cliFound: boolean,
  choices: ClaudeSyncChoices[string] | undefined,
): GroupPlan {
  const snapshot = readSnapshot(target);
  const entries = collect(target, snapshot, includeSecrets, cliFound);
  const saved = readManifest(target);
  const items = buildPlan({
    desired: entries,
    manifest: saved.entries,
    existing: (kind, name) => existingHash(target, snapshot, kind, name),
    excluded: new Set(saved.excluded),
    choices,
    claudeOnly: claudeOnly(target, snapshot),
  });
  return {
    target,
    entries,
    snapshot,
    manifest: saved.entries,
    savedExcluded: saved.excluded,
    group: { id: groupId(target), kind: target.kind, label, claudeDir: claudeDirOf(target), items },
  };
}

function plan(
  includeSecrets: boolean,
  choices: ClaudeSyncChoices = {},
): { cliPath: string | null; groups: GroupPlan[] } {
  const cliPath = findClaudeCli();
  const targets: Array<[Target, string]> = [
    [{ kind: 'user' }, 'You'],
    ...projectTargets().map((p): [Target, string] => [{ kind: 'project', root: p.root }, p.label]),
  ];
  for (const [t] of targets) invalidateAssets(t.kind === 'project' ? t.root : undefined);
  return {
    cliPath,
    groups: targets.map(([target, label]) =>
      planGroup(target, label, includeSecrets, cliPath !== null, choices[groupId(target)]),
    ),
  };
}

async function toPlan(
  includeSecrets: boolean,
  p: { cliPath: string | null; groups: GroupPlan[] },
): Promise<ClaudeSyncPlan> {
  const items = p.groups.flatMap((g) => g.group.items);
  return {
    cliPath: p.cliPath,
    includeSecrets,
    secretGated: items.filter((i) => i.state === 'blocked' && i.reason === SECRET_SKIP).length,
    groups: p.groups.map((g) => g.group),
    undo: await undoInfo(),
  };
}

export async function previewSync(
  includeSecrets: boolean,
  choices?: ClaudeSyncChoices,
): Promise<ClaudeSyncPlan> {
  await loadExtensionSecrets();
  return toPlan(includeSecrets, plan(includeSecrets, choices));
}

const NEEDS_DECISION = new Set(['claude-ahead', 'conflict', 'deleted-in-claude']);

/** Items changed on Claude's side that the user hasn't dealt with yet. */
export function pendingCount(): Promise<number> {
  // Inside the lock, so it never counts a half-applied sync.
  return withSyncLock(async () => {
    await loadExtensionSecrets();
    return plan(false)
      .groups.flatMap((g) => g.group.items)
      .filter((i) => NEEDS_DECISION.has(i.state)).length;
  });
}

/* --------------------------------- run --------------------------------- */

/** Repo-relative paths of everything MA wrote into a project's `.claude/`. */
function syncedPaths(root: string, target: Target, manifest: Manifest): string[] {
  const rel = (path: string): string => relative(root, path).split('\\').join('/');
  const paths = [rel(manifestPath(target))];
  let env = false;
  for (const key of Object.keys(manifest)) {
    const { kind, name } = splitKey(key);
    if (kind === 'skill') paths.push(`${rel(skillDir(target, name))}/`);
    else if (kind === 'agent') paths.push(rel(agentFile(target, name)));
    else if (kind === 'env') env = true;
  }
  if (env) paths.push(rel(join(claudeDirOf(target), 'settings.local.json')));
  return paths;
}

type Failed = ClaudeSyncResult['failed'];

async function runGroup(
  g: GroupPlan,
  includeSecrets: boolean,
  cliPath: string | null,
  journal: Journal,
  failed: Failed,
): Promise<number> {
  const { target, snapshot } = g;
  const byKey = new Map(g.entries.map((e) => [manifestKey(e.kind, e.name), e]));
  const next: Manifest = { ...g.manifest };
  const changes = g.group.items.filter(isChange);
  const landedInMa: ClaudeSyncItem[] = [];
  const failedKeys = new Set<string>();
  let applied = 0;

  if (changes.length > 0) {
    journal.record(snapshotPath(manifestPath(target), false));
  }

  for (const item of changes) {
    const entry = byKey.get(item.key);
    try {
      switch (item.choice) {
        case 'push':
          if (!entry?.hash) throw new Error('nothing to sync');
          await push(target, snapshot, item, entry, cliPath, journal);
          next[item.key] = { hash: entry.hash, maHash: entry.hash, source: entry.source };
          break;
        case 'pull': {
          if (!entry) throw new Error('not in MA');
          const warnings = await pull(target, snapshot, item, entry, journal);
          for (const w of warnings) log.info(`pull ${item.key}: ${w}`);
          landedInMa.push(item);
          break;
        }
        case 'import':
          await importItem(target, snapshot, item, journal);
          landedInMa.push(item);
          break;
        case 'remove':
          await remove(target, snapshot, item, cliPath, journal);
          delete next[item.key];
          break;
        case 'exclude':
          delete next[item.key];
          break;
      }
      applied++;
    } catch (err) {
      // The message can echo the MCP JSON, which may carry a secret.
      log.warn(`sync ${item.choice} failed for ${item.key} in ${g.group.label}`);
      failedKeys.add(item.key);
      failed.push({
        group: g.group.id,
        kind: item.kind,
        name: item.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Record both sides of what's now identical (adopted, or upgraded from v1).
  for (const item of g.group.items) {
    const entry = byKey.get(item.key);
    if (item.state !== 'in-sync' || item.choice !== 'skip' || !entry?.hash) continue;
    const current = existingHash(target, snapshot, item.kind, item.name);
    if (current !== undefined) {
      next[item.key] = { hash: current, maHash: entry.hash, source: entry.source };
    }
  }

  // After a pull or import, MA's rendering is the new MA base; Claude's file is unchanged.
  if (landedInMa.length > 0) {
    invalidateAssets(target.kind === 'project' ? target.root : undefined);
    const fresh = readSnapshot(target);
    const freshEntries = new Map(
      collect(target, fresh, includeSecrets, cliPath !== null).map((e) => [
        manifestKey(e.kind, e.name),
        e,
      ]),
    );
    for (const item of landedInMa) {
      const current = existingHash(target, fresh, item.kind, item.name);
      const entry = freshEntries.get(item.key);
      if (current === undefined) continue;
      next[item.key] = {
        hash: current,
        maHash: entry?.hash ?? current,
        source: entry?.source ?? item.source,
      };
    }
  }

  // Gone from both sides: forget it.
  for (const key of Object.keys(next)) {
    const { kind, name } = splitKey(key);
    if (!byKey.has(key) && existingHash(target, snapshot, kind, name) === undefined) {
      if (!g.group.items.some((i) => i.key === key && i.choice === 'import')) delete next[key];
    }
  }

  // A failed remove mustn't be remembered as "don't sync": the item is still in Claude.
  const excluded = nextExcluded(
    g.savedExcluded,
    g.group.items.map((i) => (failedKeys.has(i.key) ? { ...i, choice: 'skip' as const } : i)),
  );
  const unchanged =
    JSON.stringify(next) === JSON.stringify(g.manifest) &&
    excluded.join('\n') === [...g.savedExcluded].sort().join('\n');
  // Don't create a project's `.claude/` just to record that nothing happened.
  if (unchanged) return applied;
  writeManifest(target, next, excluded);
  if (target.kind === 'project') {
    updateGitExclude(target.root, syncedPaths(target.root, target, next));
  }
  return applied;
}

export function runSync(
  includeSecrets: boolean,
  choices: ClaudeSyncChoices,
): Promise<ClaudeSyncResult> {
  return withSyncLock(async () => {
    await loadExtensionSecrets();
    const current = plan(includeSecrets, choices);
    const journal = new Journal(await journalCanHoldSecrets());
    const failed: Failed = [];
    let applied = 0;
    try {
      for (const g of current.groups) {
        applied += await runGroup(g, includeSecrets, current.cliPath, journal, failed);
      }
    } finally {
      // Also after a failed or partial step: what it already changed must stay undoable.
      if (journal.ops.length > 0) {
        await journal.save().catch((err) => log.warn('saving the undo record failed:', err));
      }
      notifySynced();
    }
    log.info(`synced with Claude: ${applied} change(s), ${failed.length} failed`);
    return { plan: await previewSync(includeSecrets), applied, failed };
  });
}

/* --------------------------------- diff --------------------------------- */

const MASK = '••••••';

function treeText(files: Map<string, string>): string {
  if (files.size === 1 && files.has('SKILL.md')) return files.get('SKILL.md') ?? '';
  return [...files.entries()]
    .sort(([a], [b]) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)))
    .map(([rel, text]) => `── ${rel} ──\n${isBinaryEntry(text) ? '(binary file)' : text}`)
    .join('\n');
}

/** Env keys MA knows aren't secret; every other env and header value is masked. */
function plainKeys(entry: Entry): Set<string> {
  const ext = entry.origin.type === 'mcp' || entry.origin.type === 'env' ? entry.origin.ext : null;
  if (!ext) return new Set();
  return new Set(
    Object.entries(ext.config.env ?? {})
      .filter(([, ref]) => !(typeof ref === 'object' && 'secret' in ref))
      .map(([key]) => key),
  );
}

// A short fingerprint, so a changed secret still shows as a changed line.
const masked = (value: unknown): string => `${MASK} ${hashOf(String(value)).slice(0, 6)}`;

const SENSITIVE = /token|key|secret|passw|auth|credential|bearer/i;

function maskUrl(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    for (const [k, v] of url.searchParams)
      if (SENSITIVE.test(k)) url.searchParams.set(k, masked(v));
    if (url.password) url.password = 'masked';
    return url.toString();
  } catch {
    return value;
  }
}

/** Values after `--token`, in `--api-key=…`, and in URL query strings. */
export function maskArgs(args: string[]): string[] {
  return args.map((arg, i) => {
    const eq = /^(--?[\w-]+)=(.*)$/.exec(arg);
    if (eq && SENSITIVE.test(eq[1])) return `${eq[1]}=${masked(eq[2])}`;
    const prev = args[i - 1];
    if (prev && /^--?[\w-]+$/.test(prev) && SENSITIVE.test(prev) && !arg.startsWith('-')) {
      return masked(arg);
    }
    return maskUrl(arg);
  });
}

function maskedJson(config: Record<string, unknown>, plain: Set<string>): string {
  const maskAll = (obj: unknown, keep: (k: string) => boolean) =>
    obj && typeof obj === 'object'
      ? Object.fromEntries(
          Object.entries(obj as Record<string, unknown>).map(([k, v]) => [
            k,
            keep(k) ? v : masked(v),
          ]),
        )
      : obj;
  const out = { ...config };
  if (Array.isArray(out.args)) out.args = maskArgs(out.args.map(String));
  if (typeof out.url === 'string') out.url = maskUrl(out.url);
  if (out.env) out.env = maskAll(out.env, (k) => plain.has(k));
  if (out.headers) out.headers = maskAll(out.headers, () => false);
  return JSON.stringify(out, null, 2);
}

function render(
  entry: Entry,
  claude: ClaudeContent,
): { ma: string; claude: string; masked: boolean } {
  const plain = plainKeys(entry);
  const payload = entry.payload;
  switch (claude.kind) {
    case 'skill':
      return {
        ma: payload && 'files' in payload ? treeText(payload.files) : '',
        claude: treeText(claude.files),
        masked: false,
      };
    case 'agent':
      return {
        ma: payload && 'text' in payload ? payload.text : '',
        claude: claude.text,
        masked: false,
      };
    case 'mcp': {
      const ma = payload && 'text' in payload ? JSON.parse(payload.text) : null;
      const shown = [ma, claude.config].map((c) => (c ? maskedJson(c, plain) : ''));
      return {
        ma: shown[0],
        claude: shown[1],
        masked: [ma, claude.config].some((c, i) => c && shown[i] !== JSON.stringify(c, null, 2)),
      };
    }
    case 'env': {
      const secret = entry.origin.type === 'env' && !plain.has(entry.origin.key);
      const show = (v: string) => (secret ? masked(v) : v);
      return {
        ma: payload && 'text' in payload ? show(payload.text) : '',
        claude: show(claude.value),
        masked: secret,
      };
    }
  }
}

export async function diffItem(groupIdArg: string, key: string): Promise<ClaudeSyncDiff | null> {
  await loadExtensionSecrets();
  const g = plan(true).groups.find((x) => x.group.id === groupIdArg);
  const entry = g?.entries.find((e) => manifestKey(e.kind, e.name) === key);
  if (!g || !entry) return null;
  const claude = readClaudeItem(g.target, g.snapshot, entry.kind, entry.name);
  if (!claude) return null;
  const r = render(entry, claude);
  return { lines: lineDiff(r.ma, r.claude), masked: r.masked };
}
