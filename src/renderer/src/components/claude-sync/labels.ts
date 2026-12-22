import type {
  ClaudeSyncChoice,
  ClaudeSyncItem,
  ClaudeSyncKind,
  ClaudeSyncState,
} from '@/lib/electron';

export const KIND_LABEL: Record<ClaudeSyncKind, string> = {
  skill: 'Skill',
  agent: 'Agent',
  mcp: 'MCP',
  env: 'Env',
};

export const STATE_LABEL: Record<ClaudeSyncState, string> = {
  new: 'New',
  'ma-ahead': 'MA changed',
  'claude-ahead': 'Claude changed',
  conflict: 'Both changed',
  'in-sync': 'Up to date',
  'deleted-in-claude': 'Deleted in Claude',
  'deleted-in-ma': 'Deleted in MA',
  'name-taken': 'Name taken',
  'claude-only': 'Only in Claude',
  excluded: 'Not syncing',
  blocked: 'Skipped',
};

export const STATE_STYLE: Record<ClaudeSyncState, string> = {
  new: 'text-emerald-400',
  'ma-ahead': 'text-accent',
  'claude-ahead': 'text-sky-400',
  conflict: 'text-amber-300',
  'in-sync': 'text-fg-subtle',
  'deleted-in-claude': 'text-amber-300',
  'deleted-in-ma': 'text-red-400',
  'name-taken': 'text-amber-300',
  'claude-only': 'text-sky-400',
  excluded: 'text-fg-subtle',
  blocked: 'text-fg-subtle',
};

type Copy = { label: string; description: string };

/** What a choice means for an item in this state, in the user's words. */
export function choiceCopy(choice: ClaudeSyncChoice, state: ClaudeSyncState): Copy {
  switch (choice) {
    case 'push':
      if (state === 'new') return { label: 'Add to Claude', description: 'Copy from MA' };
      if (state === 'ma-ahead') return { label: 'Update Claude', description: "Copy MA's changes" };
      if (state === 'deleted-in-claude')
        return { label: 'Restore in Claude', description: 'Copy from MA again' };
      if (state === 'excluded') return { label: 'Sync again', description: 'Copy from MA' };
      return { label: "Use MA's version", description: "Replaces Claude's copy" };
    case 'pull':
      return state === 'claude-ahead'
        ? { label: 'Update MA', description: "Bring Claude's changes into MA" }
        : { label: "Use Claude's version", description: "Replaces MA's copy" };
    case 'import':
      return { label: 'Import into MA', description: 'Create it as an MA asset' };
    case 'remove':
      return state === 'deleted-in-ma'
        ? { label: 'Remove from Claude', description: 'It was deleted in MA' }
        : { label: 'Remove from Claude', description: 'And stop syncing it' };
    case 'exclude':
      return state === 'claude-only'
        ? { label: 'Ignore', description: "Don't offer it again" }
        : { label: 'Stop syncing', description: "Claude's copy stays as it is" };
    case 'skip':
      if (state === 'in-sync') return { label: 'Up to date', description: 'Nothing to do' };
      if (state === 'excluded') return { label: 'Not syncing', description: 'Leave it out' };
      if (state === 'claude-only') return { label: 'Leave in Claude', description: 'Not now' };
      return { label: 'Skip this time', description: 'Change nothing; ask again next sync' };
  }
}

const NEEDS_DECISION = new Set<ClaudeSyncState>(['conflict', 'name-taken', 'deleted-in-claude']);
const CHANGE = new Set<ClaudeSyncState>(['new', 'ma-ahead', 'claude-ahead', 'deleted-in-ma']);

export type Section = 'decide' | 'changes' | 'claude-only' | 'in-sync' | 'excluded' | 'blocked';

/** Based on state and default only, so a row doesn't jump while the user picks. */
export function sectionOf(item: ClaudeSyncItem): Section {
  if (NEEDS_DECISION.has(item.state)) return 'decide';
  if (CHANGE.has(item.state)) return item.defaultChoice === 'skip' ? 'decide' : 'changes';
  if (item.state === 'claude-only') return 'claude-only';
  if (item.state === 'in-sync') return 'in-sync';
  if (item.state === 'excluded') return 'excluded';
  return 'blocked';
}
