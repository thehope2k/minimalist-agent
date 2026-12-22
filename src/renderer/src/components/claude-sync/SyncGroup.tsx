import { useState } from 'react';
import { ChevronRight, FolderGit2, User } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ClaudeSyncChoice, ClaudeSyncGroup, ClaudeSyncItem } from '@/lib/electron';
import { SyncItemRow } from './SyncItemRow';
import { sectionOf, type Section } from './labels';

type Props = {
  group: ClaudeSyncGroup;
  onChoose: (groupId: string, choices: Record<string, ClaudeSyncChoice | null>) => void;
  onDiff: (groupId: string, item: ClaudeSyncItem) => void;
  disabled: boolean;
};

const COLLAPSED: Array<[Section, string]> = [
  ['claude-only', 'Only in Claude'],
  ['in-sync', 'Up to date'],
  ['excluded', 'Not syncing'],
  ['blocked', 'Skipped'],
];

export function SyncGroup({ group, onChoose, onDiff, disabled }: Props) {
  const bySection = (s: Section) => group.items.filter((i) => sectionOf(i) === s);
  const decide = bySection('decide');
  const changes = bySection('changes');
  const pending = group.items.filter((i) => i.choice !== 'skip').length;
  const actionable = group.items.filter((i) => i.options.includes('skip') && i.choice !== 'skip');
  const overridden = group.items.filter((i) => i.choice !== i.defaultChoice);
  const Icon = group.kind === 'user' ? User : FolderGit2;

  const choose = (key: string, choice: ClaudeSyncChoice) => onChoose(group.id, { [key]: choice });
  const row = (item: ClaudeSyncItem) => (
    <SyncItemRow
      key={item.key}
      item={item}
      onChoose={choose}
      onDiff={(i) => onDiff(group.id, i)}
      disabled={disabled}
    />
  );

  return (
    <section className="border-b border-border/60 py-2 last:border-b-0">
      <div className="flex items-center gap-2 px-5 py-1">
        <Icon className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.75} />
        <span className="text-sm font-medium text-fg">{group.label}</span>
        <code
          className="min-w-0 truncate font-mono text-[11px] text-fg-subtle"
          title={group.claudeDir}
        >
          {group.claudeDir}
        </code>
        <span className="ml-auto shrink-0 text-xs text-fg-subtle">
          {pending > 0 ? `${pending} change(s)` : 'nothing to do'}
        </span>
        {actionable.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onChoose(group.id, Object.fromEntries(actionable.map((i) => [i.key, 'skip'])))
            }
          >
            Skip all
          </Button>
        )}
        {overridden.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onChoose(group.id, Object.fromEntries(overridden.map((i) => [i.key, null])))
            }
          >
            Reset
          </Button>
        )}
      </div>

      {decide.length > 0 && (
        <>
          <p className="px-5 pt-1 text-[11px] font-medium uppercase tracking-wide text-amber-300">
            Needs your decision
          </p>
          <ul className="px-2">{decide.map(row)}</ul>
        </>
      )}
      {changes.length > 0 && <ul className="px-2">{changes.map(row)}</ul>}
      {COLLAPSED.map(([section, label]) => (
        <Collapsible key={section} label={label} items={bySection(section)} row={row} />
      ))}
    </section>
  );
}

function Collapsible({
  label,
  items,
  row,
}: {
  label: string;
  items: ClaudeSyncItem[];
  row: (item: ClaudeSyncItem) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 px-5 py-1 text-[11px] text-fg-subtle hover:text-fg-muted"
      >
        <ChevronRight
          className={cn('h-3 w-3 transition-transform', open && 'rotate-90')}
          strokeWidth={2}
        />
        {label} ({items.length})
      </button>
      {open && <ul className="px-2">{items.map(row)}</ul>}
    </>
  );
}
