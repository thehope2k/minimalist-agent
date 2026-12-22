// Writes for one sync item, each recorded in the journal first.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import matter from 'gray-matter';
import { Paths, projectConfigRoot } from '../storage/paths';
import { getSecret, setSecret } from '../extensions/secrets';
import { getInput, setInput } from '../extensions/inputs';
import { isValidModelId } from '../../shared/agent-models';
import type { ClaudeSyncItem, ClaudeSyncKind } from '../../shared/electron-api';
import {
  agentFile,
  readClaudeItem,
  readTree,
  runClaude,
  setSettingsEnv,
  skillDir,
  writeAtomic,
  writeEntry,
  type ClaudeSnapshot,
  type Target,
} from './claude-state';
import { isIconFile, type Entry } from './collect';
import {
  envWrite,
  importAgent,
  importMcp,
  importSkill,
  mcpPull,
  pullAgent,
  pullGuide,
  pullSkill,
  type ValueWrite,
} from './lens';
import { snapshotPath, type Journal } from './journal';

const mcpScope = (t: Target) => (t.kind === 'user' ? 'user' : 'local');
const cwdOf = (t: Target) => (t.kind === 'project' ? t.root : undefined);

function writeTree(dir: string, files: Map<string, string>): void {
  for (const [rel, text] of files) {
    const file = join(dir, rel);
    mkdirSync(join(file, '..'), { recursive: true });
    writeEntry(file, text);
  }
}

/**
 * Swaps the folder in only once every file is written, so a failure leaves
 * the old skill in place rather than a half-written one. Dot-prefixed temp
 * names aren't valid skill names, so neither Claude nor MA picks them up.
 */
function replaceDir(dir: string, files: Map<string, string>): void {
  const tmp = join(dirname(dir), `.${basename(dir)}.ma-tmp`);
  const old = join(dirname(dir), `.${basename(dir)}.ma-old`);
  rmSync(tmp, { recursive: true, force: true });
  rmSync(old, { recursive: true, force: true });
  writeTree(tmp, files);
  const hadOld = existsSync(dir);
  if (hadOld) renameSync(dir, old);
  try {
    renameSync(tmp, dir);
  } catch (err) {
    if (hadOld) renameSync(old, dir);
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  rmSync(old, { recursive: true, force: true });
}

/* ------------------------------ Claude side ------------------------------ */

function journalClaude(
  journal: Journal,
  target: Target,
  snapshot: ClaudeSnapshot,
  kind: ClaudeSyncKind,
  name: string,
): void {
  switch (kind) {
    case 'skill':
      journal.record(snapshotPath(skillDir(target, name), true));
      return;
    case 'agent':
      journal.record(snapshotPath(agentFile(target, name), false));
      return;
    case 'mcp': {
      const config = snapshot.mcpServers.get(name);
      // Tokens can sit in env, headers, args, or the url, so without OS
      // encryption (a plain-text journal) no existing config is recorded.
      if (config && !journal.canHoldSecrets) {
        journal.secretsNotRestorable++;
        return;
      }
      journal.record({
        type: 'mcp',
        target,
        name,
        // Raw, not canonical: undo should restore fields MA doesn't model.
        before: config ? JSON.stringify(config) : null,
      });
      return;
    }
    case 'env': {
      const before = snapshot.env[name] ?? null;
      if (before !== null && !journal.canHoldSecrets) {
        journal.secretsNotRestorable++;
        return;
      }
      journal.record({ type: 'settings-env', target, name, before });
    }
  }
}

export async function addMcp(
  cliPath: string,
  target: Target,
  name: string,
  json: string,
  replacing: boolean,
): Promise<void> {
  // Local scope keeps a project's servers out of its repo (unlike `.mcp.json`).
  if (replacing) {
    await runClaude(cliPath, ['mcp', 'remove', name, '--scope', mcpScope(target)], cwdOf(target));
  }
  await runClaude(
    cliPath,
    ['mcp', 'add-json', name, json, '--scope', mcpScope(target)],
    cwdOf(target),
  );
}

export function removeMcp(cliPath: string, target: Target, name: string): Promise<void> {
  return runClaude(cliPath, ['mcp', 'remove', name, '--scope', mcpScope(target)], cwdOf(target));
}

export async function push(
  target: Target,
  snapshot: ClaudeSnapshot,
  item: ClaudeSyncItem,
  entry: Entry,
  cliPath: string | null,
  journal: Journal,
): Promise<void> {
  const payload = entry.payload;
  if (!payload) throw new Error('nothing to sync');
  journalClaude(journal, target, snapshot, item.kind, item.name);
  switch (item.kind) {
    case 'skill': {
      if (!('files' in payload)) return;
      replaceDir(skillDir(target, item.name), payload.files);
      return;
    }
    case 'agent': {
      if (!('text' in payload)) return;
      const file = agentFile(target, item.name);
      mkdirSync(join(file, '..'), { recursive: true });
      writeAtomic(file, payload.text);
      return;
    }
    case 'mcp':
      if (!cliPath) throw new Error('Claude Code CLI (`claude`) not found');
      if (!('text' in payload)) return;
      await addMcp(cliPath, target, item.name, payload.text, snapshot.mcpServers.has(item.name));
      return;
    case 'env':
      if ('text' in payload) setSettingsEnv(target, { [item.name]: payload.text });
  }
}

export async function remove(
  target: Target,
  snapshot: ClaudeSnapshot,
  item: ClaudeSyncItem,
  cliPath: string | null,
  journal: Journal,
): Promise<void> {
  journalClaude(journal, target, snapshot, item.kind, item.name);
  switch (item.kind) {
    case 'skill':
      rmSync(skillDir(target, item.name), { recursive: true, force: true });
      return;
    case 'agent':
      rmSync(agentFile(target, item.name), { force: true });
      return;
    case 'mcp':
      if (!cliPath) throw new Error('Claude Code CLI (`claude`) not found');
      await removeMcp(cliPath, target, item.name);
      return;
    case 'env':
      setSettingsEnv(target, { [item.name]: null });
  }
}

/* -------------------------------- MA side -------------------------------- */

async function writeValues(slug: string, writes: ValueWrite[], journal: Journal): Promise<void> {
  for (const w of writes) {
    if (w.store === 'secret') {
      if (journal.canHoldSecrets) {
        journal.record({ type: 'secret', slug, key: w.key, before: getSecret(slug, w.key) });
      } else journal.secretsNotRestorable++;
      await setSecret(slug, w.key, w.value);
    } else {
      journal.record({ type: 'input', slug, key: w.key, before: getInput(slug, w.key) });
      setInput(slug, w.key, w.value);
    }
  }
}

const acceptModelFor = async (text: string): Promise<(m: string) => boolean> => {
  const model = (matter(text).data as { model?: unknown }).model;
  const ok = typeof model === 'string' ? await isValidModelId(model) : true;
  return () => ok;
};

/** Claude's copy back into MA. Returns warnings to show. */
export async function pull(
  target: Target,
  snapshot: ClaudeSnapshot,
  item: ClaudeSyncItem,
  entry: Entry,
  journal: Journal,
): Promise<string[]> {
  const claude = readClaudeItem(target, snapshot, item.kind, item.name);
  if (!claude) throw new Error('no longer in Claude');
  const origin = entry.origin;

  if (origin.type === 'skill' && claude.kind === 'skill') {
    const dir = origin.skill.path;
    journal.record(snapshotPath(dir, true));
    const result = pullSkill(claude.files, readTree(dir, isIconFile));
    for (const rel of result.deletes) rmSync(join(dir, rel), { force: true });
    writeTree(dir, result.files);
    return [];
  }
  if (origin.type === 'agent' && claude.kind === 'agent') {
    const file = join(origin.agent.path, 'AGENT.md');
    journal.record(snapshotPath(file, false));
    const result = pullAgent(
      claude.text,
      readFileSync(file, 'utf8'),
      await acceptModelFor(claude.text),
    );
    writeAtomic(file, result.text);
    return result.warnings;
  }
  if (origin.type === 'guide' && claude.kind === 'skill') {
    const file = origin.ext.guidePath;
    journal.record(snapshotPath(file, false));
    writeAtomic(
      file,
      pullGuide(
        claude.files.get('SKILL.md') ?? '',
        readFileSync(file, 'utf8'),
        origin.envNames,
        origin.ext.config.description,
      ),
    );
    const extra = [...claude.files.keys()].filter((rel) => rel !== 'SKILL.md');
    return extra.length > 0 ? [`extra files in Claude weren't copied: ${extra.join(', ')}`] : [];
  }
  if (origin.type === 'env' && claude.kind === 'env') {
    const ref = origin.ext.config.env?.[origin.key];
    if (ref === undefined) throw new Error('not in extension.json');
    const write = envWrite(origin.key, ref, claude.value);
    if (typeof write === 'string') throw new Error(write);
    if (write) await writeValues(origin.ext.slug, [write], journal);
    return [];
  }
  if (origin.type === 'mcp' && claude.kind === 'mcp') {
    const result = mcpPull(origin.ext.config, claude.config);
    if (!result.ok) throw new Error(result.reason);
    await writeValues(origin.ext.slug, result.writes, journal);
    return [];
  }
  throw new Error("can't take Claude's version of this item");
}

function tierDir(target: Target, kind: 'skills' | 'agents' | 'extensions'): string {
  if (target.kind === 'project') return join(projectConfigRoot(target.root), kind);
  return kind === 'skills'
    ? Paths.skillsDir()
    : kind === 'agents'
      ? Paths.agentsDir()
      : Paths.extensionsDir();
}

/** A Claude-native item as a new MA asset. */
export async function importItem(
  target: Target,
  snapshot: ClaudeSnapshot,
  item: ClaudeSyncItem,
  journal: Journal,
): Promise<void> {
  const claude = readClaudeItem(target, snapshot, item.kind, item.name);
  if (!claude) throw new Error('no longer in Claude');
  const folder = item.kind === 'skill' ? 'skills' : item.kind === 'agent' ? 'agents' : 'extensions';
  const dir = join(tierDir(target, folder), item.name);
  if (existsSync(dir)) throw new Error(`MA already has a folder named "${item.name}"`);
  journal.record({ type: 'path', path: dir, dir: true, before: null });

  if (claude.kind === 'skill') {
    writeTree(dir, importSkill(claude.files, item.name));
  } else if (claude.kind === 'agent') {
    const text = importAgent(claude.text, item.name, await acceptModelFor(claude.text));
    writeTree(dir, new Map([['AGENT.md', text]]));
  } else if (claude.kind === 'mcp') {
    const imported = importMcp(item.name, claude.config);
    if (typeof imported === 'string') throw new Error(imported);
    writeTree(
      dir,
      new Map([
        ['extension.json', `${JSON.stringify(imported.config, null, 2)}\n`],
        ['guide.md', imported.guide],
      ]),
    );
    await writeValues(
      item.name,
      Object.entries(imported.secrets).map(([key, value]) => ({ store: 'secret', key, value })),
      journal,
    );
  } else {
    throw new Error("environment variables can't be imported on their own");
  }
}
