// Notices edits on Claude's side so Settings can say "N changes in Claude"
// before the user opens the sync dialog. Detection only; nothing is applied.

import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { createLogger } from '../logger';
import { manifestPath, userClaudeDir } from './claude-state';
import { pendingCount } from './index';
import { setOnSynced } from './lock';

const log = createLogger('claude-sync');
const DEBOUNCE_MS = 2_000;
const STARTUP_DELAY_MS = 10_000;

let watchers: FSWatcher[] = [];
let timer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let last = -1;

function broadcast(pending: number): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('claudeSync:pendingChanged', pending);
  }
}

async function recount(): Promise<void> {
  try {
    const pending = await pendingCount();
    if (pending === last) return;
    last = pending;
    broadcast(pending);
  } catch (err) {
    log.warn('counting Claude-side changes failed:', err);
  }
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void recount(), DEBOUNCE_MS);
}

function watchPath(path: string, recursive: boolean, filter?: (file: string) => boolean): void {
  if (!existsSync(path)) return;
  try {
    const w = watch(path, { recursive, persistent: false }, (_event, file) => {
      if (!filter || (file && filter(String(file)))) schedule();
    });
    w.on('error', () => w.close());
    watchers.push(w);
  } catch (err) {
    log.debug(`can't watch ${path}:`, err);
  }
}

/** Watches your own Claude setup, once MA has synced to it. */
export function startClaudeSyncWatcher(): void {
  stopClaudeSyncWatcher();
  setOnSynced(() => {
    if (watchers.length === 0) startClaudeSyncWatcher();
    else schedule();
  });
  if (!existsSync(manifestPath({ kind: 'user' }))) return;
  const dir = userClaudeDir();
  watchPath(join(dir, 'skills'), true);
  watchPath(join(dir, 'agents'), true);
  // ~/.claude.json is rewritten constantly by Claude Code, so MCP edits are
  // only picked up when the dialog opens.
  watchPath(dir, false, (file) => file === 'settings.json');
  startupTimer = setTimeout(() => void recount(), STARTUP_DELAY_MS);
  startupTimer.unref();
}

export function stopClaudeSyncWatcher(): void {
  for (const w of watchers) w.close();
  watchers = [];
  if (timer) clearTimeout(timer);
  if (startupTimer) clearTimeout(startupTimer);
  timer = null;
  startupTimer = null;
}

export const lastPendingCount = (): number => Math.max(last, 0);
