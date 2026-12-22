// Undo for the last sync: what every touched path, value, and server was
// before. Encrypted like extension secrets, since it can hold tokens from
// either side; when OS encryption is unavailable, values that may hold
// secrets aren't recorded (see `secretsNotRestorable`). Only the latest sync
// is kept.

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Paths } from '../storage/paths';
import { createSecureJsonStore } from '../storage/secure-json-store';
import type { ClaudeSyncUndoInfo } from '../../shared/electron-api';
import type { Target } from './claude-state';
import { readEntry, readTree, writeEntry } from './claude-state';

export type JournalOp =
  /** A file, or a folder of text files (icons are left alone). */
  | { type: 'path'; path: string; dir: boolean; before: Record<string, string> | string | null }
  | { type: 'settings-env'; target: Target; name: string; before: string | null }
  | { type: 'mcp'; target: Target; name: string; before: string | null }
  | { type: 'secret'; slug: string; key: string; before: string | null }
  | { type: 'input'; slug: string; key: string; before: string | null };

interface JournalFile {
  version: 1;
  at: number;
  ops: JournalOp[];
  secretsNotRestorable: number;
}

const store = createSecureJsonStore<JournalFile>({
  name: 'Claude sync undo',
  path: () => join(Paths.root(), 'claude-sync-undo.enc'),
  empty: () => ({ version: 1, at: 0, ops: [], secretsNotRestorable: 0 }),
  isValid: (v): v is JournalFile =>
    !!v &&
    typeof v === 'object' &&
    (v as JournalFile).version === 1 &&
    Array.isArray((v as JournalFile).ops),
  isEmpty: (f) => f.ops.length === 0,
});

const isIcon = (rel: string): boolean => /^icon\.[a-z0-9]+$/i.test(rel);

export function snapshotPath(path: string, dir: boolean): JournalOp {
  if (!existsSync(path)) return { type: 'path', path, dir, before: null };
  if (!dir) return { type: 'path', path, dir, before: readEntry(path) };
  return { type: 'path', path, dir, before: Object.fromEntries(readTree(path, isIcon)) };
}

export function restorePath(op: Extract<JournalOp, { type: 'path' }>): void {
  if (op.before === null) {
    rmSync(op.path, { recursive: true, force: true });
    return;
  }
  if (typeof op.before === 'string') {
    mkdirSync(dirname(op.path), { recursive: true });
    writeEntry(op.path, op.before);
    return;
  }
  if (existsSync(op.path)) {
    for (const entry of readdirSync(op.path)) {
      if (!isIcon(entry)) rmSync(join(op.path, entry), { recursive: true, force: true });
    }
  }
  for (const [rel, text] of Object.entries(op.before)) {
    const file = join(op.path, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeEntry(file, text);
  }
}

/** Collects one sync's undo record; `save` replaces the previous one. */
export class Journal {
  readonly ops: JournalOp[] = [];
  secretsNotRestorable = 0;

  constructor(readonly canHoldSecrets: boolean) {}

  record(op: JournalOp): void {
    this.ops.push(op);
  }

  async save(): Promise<void> {
    if (this.ops.length === 0) return;
    await store.load().catch(() => undefined);
    await store.update((f) => {
      f.at = Date.now();
      f.ops = this.ops;
      f.secretsNotRestorable = this.secretsNotRestorable;
    });
  }
}

export async function lastJournal(): Promise<JournalFile | null> {
  try {
    const file = await store.load();
    return file.ops.length > 0 ? file : null;
  } catch {
    return null;
  }
}

export async function undoInfo(): Promise<ClaudeSyncUndoInfo | null> {
  const file = await lastJournal();
  return file
    ? { at: file.at, operations: file.ops.length, secretsNotRestorable: file.secretsNotRestorable }
    : null;
}

/** Keeps only `ops` (e.g. the undo steps that failed, so they can be retried). */
export async function replaceJournalOps(ops: JournalOp[]): Promise<void> {
  await store.update((f) => {
    f.ops = ops;
    if (ops.length === 0) {
      f.at = 0;
      f.secretsNotRestorable = 0;
    }
  });
}

export function journalCanHoldSecrets(): Promise<boolean> {
  return store.encryptionAvailable();
}
