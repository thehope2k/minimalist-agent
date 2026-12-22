import { BrowserWindow, dialog, ipcMain } from 'electron';
import type {
  ClaudeSyncChoice,
  ClaudeSyncChoices,
  ClaudeSyncResult,
} from '../../shared/electron-api';
import { diffItem, pendingCount, previewSync, runSync } from '../claude-sync';
import { undoLastSync } from '../claude-sync/undo';
import { addSyncFolders, scanForProjects } from '../claude-sync/targets';

const CHOICES = new Set<ClaudeSyncChoice>(['push', 'pull', 'import', 'remove', 'exclude', 'skip']);

function asChoices(value: unknown): ClaudeSyncChoices {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([group, byKey]) => [
      group,
      byKey && typeof byKey === 'object'
        ? Object.fromEntries(
            Object.entries(byKey as Record<string, unknown>).filter(
              (e): e is [string, ClaudeSyncChoice] => CHOICES.has(e[1] as ClaudeSyncChoice),
            ),
          )
        : {},
    ]),
  );
}

export function registerClaudeSyncIpc(): void {
  ipcMain.handle('claudeSync:preview', (_e, includeSecrets: unknown, choices?: unknown) =>
    previewSync(includeSecrets === true, asChoices(choices)),
  );
  ipcMain.handle('claudeSync:run', (_e, includeSecrets: unknown, choices?: unknown) =>
    runSync(includeSecrets === true, asChoices(choices)),
  );
  ipcMain.handle('claudeSync:diff', (_e, groupId: unknown, key: unknown) =>
    typeof groupId === 'string' && typeof key === 'string' ? diffItem(groupId, key) : null,
  );
  ipcMain.handle('claudeSync:undo', async (): Promise<ClaudeSyncResult> => {
    const result = await undoLastSync();
    return {
      plan: await previewSync(false),
      applied: result.applied,
      failed: result.failed.map((f) => ({ group: 'undo', ...f })),
    };
  });
  ipcMain.handle('claudeSync:pending', () => pendingCount());
  ipcMain.handle('claudeSync:addFolder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = {
      title: 'Find projects to sync',
      message:
        'MA looks up to three folders deep for projects with MA skills, agents, or extensions.',
      properties: ['openDirectory' as const],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const added = scanForProjects(picked.filePaths[0]);
    addSyncFolders(added);
    return { added };
  });
}
