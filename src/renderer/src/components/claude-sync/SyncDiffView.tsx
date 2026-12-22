import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ClaudeSyncDiff } from '@/lib/electron';

type Props = { groupId: string; itemKey: string; name: string; onClose: () => void };

const LINE_STYLE = {
  ' ': 'text-fg-muted',
  '-': 'bg-red-500/10 text-red-300',
  '+': 'bg-emerald-500/10 text-emerald-300',
} as const;

export function SyncDiffView({ groupId, itemKey, name, onClose }: Props) {
  const [diff, setDiff] = useState<ClaudeSyncDiff | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    window.api.claudeSync
      .diff(groupId, itemKey)
      .then((d) => alive && setDiff(d))
      .catch(() => alive && setDiff(null));
    return () => {
      alive = false;
    };
  }, [groupId, itemKey]);

  const changed = diff?.lines.some((l) => l.op !== ' ');

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={`Compare ${name}`}
        className="flex max-h-[80vh] w-200 max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-mono text-sm text-fg">{name}</h3>
            <p className="text-[11px] text-fg-subtle">
              <span className="text-red-300">− MA</span>
              {'  '}
              <span className="text-emerald-300">+ Claude</span>
              {diff?.masked && ' · secret values hidden'}
            </p>
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-auto py-2">
          {diff === undefined && <p className="px-5 text-sm text-fg-subtle">Loading…</p>}
          {diff === null && <p className="px-5 text-sm text-fg-subtle">Nothing to compare.</p>}
          {diff && !changed && <p className="px-5 text-sm text-fg-subtle">Both sides match.</p>}
          {diff && changed && (
            <pre className="font-mono text-[11px] leading-5">
              {diff.lines.map((line, i) => (
                <div key={i} className={cn('whitespace-pre-wrap px-5', LINE_STYLE[line.op])}>
                  {line.op} {line.text}
                </div>
              ))}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
