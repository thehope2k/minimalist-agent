import { deleteSecret, loadExtensionSecrets, setSecret } from '../extensions/secrets';
import { deleteInput, setInput } from '../extensions/inputs';
import { invalidateSkillsCache } from '../skills/storage';
import { invalidateAgentsCache } from '../agents/storage';
import { invalidateExtensionsCache } from '../extensions/storage';
import { createLogger } from '../logger';
import { findClaudeCli, setSettingsEnv } from './claude-state';
import { addMcp, removeMcp } from './apply';
import { notifySynced, withSyncLock } from './lock';
import { lastJournal, replaceJournalOps, restorePath, type JournalOp } from './journal';

const log = createLogger('claude-sync');

async function revert(op: JournalOp, cliPath: string | null): Promise<void> {
  switch (op.type) {
    case 'path':
      restorePath(op);
      return;
    case 'settings-env':
      setSettingsEnv(op.target, { [op.name]: op.before });
      return;
    case 'mcp':
      if (!cliPath) throw new Error('Claude Code CLI (`claude`) not found');
      if (op.before === null) await removeMcp(cliPath, op.target, op.name).catch(() => undefined);
      else {
        await removeMcp(cliPath, op.target, op.name).catch(() => undefined);
        await addMcp(cliPath, op.target, op.name, op.before, false);
      }
      return;
    case 'secret':
      if (op.before === null) await deleteSecret(op.slug, op.key);
      else await setSecret(op.slug, op.key, op.before);
      return;
    case 'input':
      if (op.before === null) deleteInput(op.slug, op.key);
      else setInput(op.slug, op.key, op.before);
  }
}

/** Puts both sides back the way they were before the last sync. */
export function undoLastSync(): Promise<{
  applied: number;
  failed: Array<{ name: string; error: string }>;
}> {
  return withSyncLock(async () => {
    try {
      return await undo();
    } finally {
      notifySynced();
    }
  });
}

async function undo(): Promise<{
  applied: number;
  failed: Array<{ name: string; error: string }>;
}> {
  const journal = await lastJournal();
  if (!journal) return { applied: 0, failed: [] };
  await loadExtensionSecrets();
  const cliPath = findClaudeCli();
  const failed: Array<{ name: string; error: string }> = [];
  const failedOps: JournalOp[] = [];
  let applied = 0;
  // Reverse order: a path recorded twice must end at its earliest state.
  for (const op of [...journal.ops].reverse()) {
    try {
      await revert(op, cliPath);
      applied++;
    } catch (err) {
      const what = op.type === 'path' ? op.path : `${op.type} ${'name' in op ? op.name : op.key}`;
      log.warn(`undo failed for ${what}`);
      failedOps.unshift(op);
      failed.push({ name: what, error: err instanceof Error ? err.message : String(err) });
    }
  }
  // Failed steps stay, so Undo can be retried (e.g. once the `claude` CLI is back).
  await replaceJournalOps(failedOps);
  invalidateSkillsCache();
  invalidateAgentsCache();
  invalidateExtensionsCache();
  log.info(`undid last Claude sync: ${applied} step(s), ${failed.length} failed`);
  return { applied, failed };
}
