import { AlertTriangle, FileDiff } from 'lucide-react';
import { IconButton, Select } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ClaudeSyncChoice, ClaudeSyncItem } from '@/lib/electron';
import { KIND_LABEL, STATE_LABEL, STATE_STYLE, choiceCopy } from './labels';

type Props = {
  item: ClaudeSyncItem;
  onChoose: (key: string, choice: ClaudeSyncChoice) => void;
  onDiff: (item: ClaudeSyncItem) => void;
  disabled: boolean;
};

export function SyncItemRow({ item, onChoose, onDiff, disabled }: Props) {
  const changed = item.choice !== item.defaultChoice;
  return (
    <li className="flex items-start gap-2 rounded-md px-3 py-1.5 text-xs hover:bg-elevated/40">
      <span className={cn('w-24 shrink-0 pt-1 font-medium', STATE_STYLE[item.state])}>
        {STATE_LABEL[item.state]}
      </span>
      <span className="mt-0.5 w-11 shrink-0 rounded bg-elevated px-1.5 py-0.5 text-center text-[10px] text-fg-muted">
        {KIND_LABEL[item.kind]}
      </span>
      <span className="min-w-0 flex-1 pt-0.5">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-mono text-fg">{item.name}</span>
          <span className="truncate text-fg-subtle">{item.source}</span>
        </span>
        {item.reason && <span className="block text-fg-subtle">{item.reason}</span>}
        {item.warnings.map((w) => (
          <span key={w} className="flex items-center gap-1 text-amber-300">
            <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={2} />
            {w}
          </span>
        ))}
      </span>
      {item.diffable && (
        <IconButton
          icon={FileDiff}
          label="Compare MA and Claude"
          onClick={() => onDiff(item)}
          disabled={disabled}
        />
      )}
      {item.options.length > 1 && (
        <Select<ClaudeSyncChoice>
          variant="compact"
          className={cn('w-44 shrink-0 text-xs', changed && 'border-accent/60')}
          menuWidth={280}
          value={item.choice}
          disabled={disabled}
          onChange={(choice) => onChoose(item.key, choice)}
          options={item.options.map((choice) => ({
            value: choice,
            ...choiceCopy(choice, item.state),
          }))}
        />
      )}
    </li>
  );
}
