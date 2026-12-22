import { useEffect, useState } from 'react';
import { FolderSearch, Undo2, X } from 'lucide-react';
import { Button, IconButton, Toggle } from '@/components/ui';
import type {
  ClaudeSyncChoice,
  ClaudeSyncChoices,
  ClaudeSyncItem,
  ClaudeSyncPlan,
  ClaudeSyncResult,
} from '@/lib/electron';
import { SyncGroup } from './SyncGroup';
import { SyncDiffView } from './SyncDiffView';

type Props = { onClose: () => void };
type DiffTarget = { groupId: string; item: ClaudeSyncItem };

// Each choice re-runs the preview in main, so the list always shows exactly
// what Sync will do.
export function SyncToClaudeDialog({ onClose }: Props) {
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [choices, setChoices] = useState<ClaudeSyncChoices>({});
  const [plan, setPlan] = useState<ClaudeSyncPlan | null>(null);
  const [result, setResult] = useState<(ClaudeSyncResult & { undo?: boolean }) | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [diffFor, setDiffFor] = useState<DiffTarget | null>(null);
  // Undo restores snapshots, so edits made since the sync are lost: confirm first.
  const [confirmUndo, setConfirmUndo] = useState(false);

  useEffect(() => {
    let alive = true;
    window.api.claudeSync
      .preview(includeSecrets, choices)
      .then((p) => alive && setPlan(p))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [includeSecrets, choices, refreshKey]);

  const choose = (groupId: string, picks: Record<string, ClaudeSyncChoice | null>) => {
    setResult(null);
    setChoices((prev) => {
      const group = { ...prev[groupId] };
      for (const [key, choice] of Object.entries(picks)) {
        if (choice === null) delete group[key];
        else group[key] = choice;
      }
      return { ...prev, [groupId]: group };
    });
  };

  const addFolder = async () => {
    const picked = await window.api.claudeSync.addFolder();
    if (!picked) return;
    setNotice(
      picked.added.length > 0
        ? `Found ${picked.added.length} project(s) with MA assets.`
        : 'No projects with MA skills, agents, or extensions were found there.',
    );
    setRefreshKey((k) => k + 1);
  };

  const act = async (run: () => Promise<ClaudeSyncResult>, undo = false) => {
    setBusy(true);
    setError(null);
    try {
      const r = await run();
      setResult({ ...r, undo });
      setChoices({});
      setPlan(r.plan);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const changes = (plan?.groups ?? []).flatMap((g) => g.items).filter((i) => i.choice !== 'skip');
  const toClaude = changes.filter((i) => i.choice === 'push' || i.choice === 'remove').length;
  const toMa = changes.filter((i) => i.choice === 'pull' || i.choice === 'import').length;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Sync with Claude Code"
        className="flex max-h-[85vh] w-200 max-w-[94vw] flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-fg">Sync with Claude Code</h2>
            <p className="mt-1 text-xs text-fg-subtle">
              Compares MA, Claude, and the last sync. Changes made on one side are offered to the
              other; changes on both sides wait for your pick. Your own assets go to your Claude
              setup; each project's to its <code className="font-mono">.claude/</code>, kept out of
              git. <span className="text-fg-muted">Skip this time</span> changes nothing;{' '}
              <span className="text-fg-muted">Stop syncing</span> is remembered.
            </p>
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </header>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          {error && <p className="px-5 py-2 text-xs text-red-300">{error}</p>}
          {notice && <p className="px-5 py-2 text-xs text-fg-muted">{notice}</p>}
          {!plan && !error && <p className="px-5 py-3 text-sm text-fg-subtle">Checking…</p>}
          {result && <ResultNote result={result} />}
          {plan?.groups.map((group) => (
            <SyncGroup
              key={group.id}
              group={group}
              onChoose={choose}
              onDiff={(groupId, item) => setDiffFor({ groupId, item })}
              disabled={busy}
            />
          ))}
        </div>

        <footer className="space-y-3 border-t border-border px-5 py-4">
          <div className="flex items-start gap-3 text-xs">
            <Toggle value={includeSecrets} onChange={setIncludeSecrets} label="Include secrets" />
            <span className="text-fg-muted">
              <span className="font-medium text-fg">Include secrets</span>
              {plan &&
                plan.secretGated > 0 &&
                !includeSecrets &&
                ` (${plan.secretGated} item(s) need one)`}
              <br />
              Copies tokens and API keys from MA's keychain into Claude's config files, which store
              them as plain text. Tokens changed in Claude can always come back into MA.
            </span>
          </div>
          {plan && !plan.cliPath && (
            <p className="text-xs text-amber-300">
              Claude Code's CLI (<code>claude</code>) wasn't found, so MCP servers are skipped.
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              icon={FolderSearch}
              onClick={() => void addFolder()}
              disabled={busy}
            >
              Add folder…
            </Button>
            {plan?.undo && (
              <Button
                variant="ghost"
                icon={Undo2}
                disabled={busy}
                onClick={() => {
                  if (!confirmUndo) {
                    setConfirmUndo(true);
                    return;
                  }
                  setConfirmUndo(false);
                  void act(() => window.api.claudeSync.undo(), true);
                }}
                onBlur={() => setConfirmUndo(false)}
                title={`Restores MA and Claude to before the sync of ${new Date(plan.undo.at).toLocaleString()}. Edits made to those items since then are lost.${
                  plan.undo.secretsNotRestorable > 0
                    ? ` ${plan.undo.secretsNotRestorable} value(s) that may hold secrets weren't recorded and stay as they are.`
                    : ''
                }`}
              >
                {confirmUndo ? 'Undo? Later edits are lost' : 'Undo last sync'}
              </Button>
            )}
            <div className="flex-1" />
            {changes.length > 0 && (
              <span className="text-[11px] text-fg-subtle">
                {toClaude} → Claude · {toMa} → MA
              </span>
            )}
            <Button variant="ghost" onClick={onClose}>
              {result ? 'Done' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              onClick={() => void act(() => window.api.claudeSync.run(includeSecrets, choices))}
              disabled={!plan || changes.length === 0 || busy}
              loading={busy}
            >
              {changes.length > 0 ? `Sync ${changes.length} change(s)` : 'Nothing to sync'}
            </Button>
          </div>
        </footer>
      </div>
      {diffFor && (
        <SyncDiffView
          groupId={diffFor.groupId}
          itemKey={diffFor.item.key}
          name={diffFor.item.name}
          onClose={() => setDiffFor(null)}
        />
      )}
    </div>
  );
}

function ResultNote({ result }: { result: ClaudeSyncResult & { undo?: boolean } }) {
  const what = result.undo ? 'Undid the last sync' : 'Synced';
  return (
    <>
      <p className="px-5 py-2 text-xs text-fg-muted">
        {result.failed.length === 0
          ? `${what}. Claude Code picks up skills, agents, and settings in new sessions.`
          : `${what} with ${result.failed.length} failure(s):`}
      </p>
      {result.failed.map((f, i) => (
        <p key={`${f.group}:${f.kind}:${f.name}:${i}`} className="px-5 text-xs text-red-300">
          {f.kind ?? 'undo'} {f.name}: {f.error}
        </p>
      ))}
    </>
  );
}
