// One sync or undo at a time across all windows: both rewrite Claude's config
// (through the `claude` CLI) and replace the undo record wholesale.

let queue: Promise<unknown> = Promise.resolve();

export function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

let onSynced: (() => void) | null = null;

export function setOnSynced(cb: () => void): void {
  onSynced = cb;
}

/** After a sync or undo, so the "N in Claude" badge recounts. */
export function notifySynced(): void {
  onSynced?.();
}
