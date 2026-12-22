// Pure three-way reconciliation: MA now × Claude now × the last sync (manifest).
// See docs/CLAUDE-SYNC.md, "States and choices".

import type {
  ClaudeSyncChoice,
  ClaudeSyncItem,
  ClaudeSyncKind,
  ClaudeSyncState,
} from '../../shared/electron-api';

export type PullAbility = { ok: true } | { ok: false; reason: string };

/** One thing MA wants in Claude. */
export interface Desired {
  kind: ClaudeSyncKind;
  name: string;
  source: string;
  warnings: string[];
  /** Hash of what MA would write to Claude; undefined when MA has no value. */
  hash?: string;
  /** Why MA has no value (setup not filled in). */
  unavailable?: string;
  /** Hard block: nothing can happen to this item this run. */
  skip?: string;
  /** Why it can't be written to Claude this run (e.g. secrets off). Pulling still works. */
  pushBlock?: string;
  /** Whether Claude's version can be written back into MA. */
  pull: PullAbility;
  diffable?: boolean;
}

/** A Claude item with no MA counterpart that MA could import. */
export interface ClaudeOnly {
  kind: ClaudeSyncKind;
  name: string;
}

export interface ManifestEntry {
  /** Claude's side at the last sync. */
  hash: string;
  /** MA's rendering at the last sync; equal to `hash` after a push, absent in v1 manifests. */
  maHash?: string;
  source: string;
}

export type Manifest = Record<string, ManifestEntry>;

/** Hash of the Claude item, or undefined when Claude doesn't have it. */
export type ExistingHash = (kind: ClaudeSyncKind, name: string) => string | undefined;

export const manifestKey = (kind: ClaudeSyncKind, name: string): string => `${kind}:${name}`;

export function splitKey(key: string): { kind: ClaudeSyncKind; name: string } {
  const [kind, ...rest] = key.split(':');
  return { kind: kind as ClaudeSyncKind, name: rest.join(':') };
}

const KIND_LABEL: Record<ClaudeSyncKind, string> = {
  skill: 'skill',
  agent: 'agent',
  mcp: 'MCP server',
  env: 'environment variable',
};

export interface PlanInput {
  desired: Desired[];
  manifest: Manifest;
  existing: ExistingHash;
  excluded?: ReadonlySet<string>;
  choices?: Readonly<Record<string, ClaudeSyncChoice>>;
  claudeOnly?: ClaudeOnly[];
}

export function buildPlan({
  desired,
  manifest,
  existing,
  excluded = new Set(),
  choices = {},
  claudeOnly = [],
}: PlanInput): ClaudeSyncItem[] {
  const items: ClaudeSyncItem[] = [];
  const claimed = new Set<string>();
  const importable = new Set(claudeOnly.map((c) => manifestKey(c.kind, c.name)));

  const make = (
    base: { key: string; kind: ClaudeSyncKind; name: string; source: string; warnings: string[] },
    diffable: boolean,
    state: ClaudeSyncState,
    options: ClaudeSyncChoice[],
    defaultChoice: ClaudeSyncChoice,
    reason?: string,
    extraWarnings: string[] = [],
  ): ClaudeSyncItem => {
    const asked = choices[base.key];
    return {
      ...base,
      warnings: [...base.warnings, ...extraWarnings],
      state,
      reason,
      options,
      defaultChoice,
      choice: asked && options.includes(asked) ? asked : defaultChoice,
      diffable,
    };
  };
  const opts = (...list: Array<ClaudeSyncChoice | false>): ClaudeSyncChoice[] =>
    list.filter((c): c is ClaudeSyncChoice => c !== false);

  for (const d of desired) {
    const key = manifestKey(d.kind, d.name);
    const base = { key, kind: d.kind, name: d.name, source: d.source, warnings: d.warnings };
    const owned = manifest[key];
    const current = existing(d.kind, d.name);
    const diffable = !!d.diffable && current !== undefined && d.hash !== undefined;
    const blocked = (reason: string) => make(base, false, 'blocked', [], 'skip', reason);

    if (claimed.has(key)) {
      items.push(blocked(`another MA item already syncs as "${d.name}"`));
      continue;
    }
    claimed.add(key);
    // Left in place even when MA synced it before: e.g. a disabled extension
    // shouldn't tear down what's in Claude.
    if (d.skip) {
      items.push(blocked(d.skip));
      continue;
    }

    // Never overwrite a Claude item MA doesn't own, except on the user's explicit pick.
    const canPush = d.hash !== undefined && !d.pushBlock;
    const canPull = d.pull.ok && current !== undefined;
    const removable = !!owned && current !== undefined;
    const pullNote = !d.pull.ok ? d.pull.reason : undefined;

    if (excluded.has(key)) {
      items.push(
        make(
          base,
          diffable,
          'excluded',
          opts('skip', canPush && 'push', removable && 'remove'),
          'skip',
          'you chose not to sync this',
        ),
      );
      continue;
    }

    if (!owned) {
      if (current === undefined) {
        if (d.hash === undefined) items.push(blocked(d.unavailable ?? 'nothing to sync'));
        else if (d.pushBlock) items.push(blocked(d.pushBlock));
        else items.push(make(base, false, 'new', ['push', 'skip', 'exclude'], 'push'));
        continue;
      }
      if (d.hash !== undefined && d.hash === current) {
        items.push(
          make(base, false, 'in-sync', ['skip', 'exclude'], 'skip', 'already identical in Claude'),
        );
        continue;
      }
      items.push(
        make(
          base,
          diffable,
          'name-taken',
          opts('skip', canPush && 'push', canPull && 'pull', 'exclude'),
          'skip',
          `a Claude ${KIND_LABEL[d.kind]} named "${d.name}" already exists and wasn't created by MA`,
          canPush ? ['syncing from MA replaces it'] : [],
        ),
      );
      continue;
    }

    if (current === undefined) {
      items.push(
        make(
          base,
          false,
          'deleted-in-claude',
          opts('skip', canPush && 'push', 'exclude'),
          'skip',
          'deleted in Claude since the last sync',
        ),
      );
      continue;
    }

    const all = (...first: Array<ClaudeSyncChoice | false>) =>
      opts(...first, 'exclude', removable && 'remove');

    if (d.hash !== undefined && d.hash === current) {
      items.push(make(base, false, 'in-sync', all('skip'), 'skip'));
      continue;
    }
    if (d.hash === undefined) {
      items.push(
        make(
          base,
          false,
          'claude-ahead',
          all('skip', canPull && 'pull'),
          canPull ? 'pull' : 'skip',
          `${d.unavailable ?? 'MA has no value'}; Claude still has one`,
        ),
      );
      continue;
    }

    const maChanged = d.hash !== (owned.maHash ?? owned.hash);
    const claudeChanged = current !== owned.hash;

    if (!maChanged && !claudeChanged) {
      // Both unchanged but renderings differ: the last sync pulled or imported,
      // and MA's rendering isn't byte-identical to Claude's file.
      items.push(make(base, false, 'in-sync', all('skip'), 'skip'));
    } else if (!claudeChanged) {
      items.push(
        d.pushBlock
          ? blocked(d.pushBlock)
          : make(base, diffable, 'ma-ahead', all('push', 'skip'), 'push', 'changed in MA'),
      );
    } else if (!maChanged) {
      items.push(
        make(
          base,
          diffable,
          'claude-ahead',
          all('skip', canPull && 'pull', canPush && 'push'),
          canPull ? 'pull' : 'skip',
          pullNote ? `edited in Claude; ${pullNote}` : 'edited in Claude since the last sync',
        ),
      );
    } else {
      items.push(
        make(
          base,
          diffable,
          'conflict',
          all('skip', canPush && 'push', canPull && 'pull'),
          'skip',
          'changed in both MA and Claude since the last sync',
          pullNote ? [`can't take Claude's version: ${pullNote}`] : [],
        ),
      );
    }
  }

  for (const [key, entry] of Object.entries(manifest)) {
    if (claimed.has(key)) continue;
    claimed.add(key);
    const { kind, name } = splitKey(key);
    const current = existing(kind, name);
    if (current === undefined) continue; // gone on both sides: forgotten on the next run
    const editedInClaude = current !== entry.hash;
    const base = { key, kind, name, source: entry.source, warnings: [] };
    items.push(
      make(
        base,
        false,
        'deleted-in-ma',
        opts('remove', 'skip', importable.has(key) && 'import', 'exclude'),
        editedInClaude ? 'skip' : 'remove',
        'no longer in MA',
        editedInClaude ? ['edited in Claude since the last sync'] : [],
      ),
    );
  }

  for (const c of claudeOnly) {
    const key = manifestKey(c.kind, c.name);
    if (claimed.has(key)) continue;
    claimed.add(key);
    const base = { key, kind: c.kind, name: c.name, source: 'Claude', warnings: [] };
    items.push(
      excluded.has(key)
        ? make(base, false, 'excluded', ['skip', 'import'], 'skip', 'only in Claude; ignored')
        : make(base, false, 'claude-only', ['skip', 'import', 'exclude'], 'skip', 'only in Claude'),
    );
  }

  return items;
}

/** Choices that change something on either side, or MA's memory of what to sync. */
export const isChange = (item: ClaudeSyncItem): boolean => item.choice !== 'skip';

/** The exclusions to remember after applying `items`. */
export function nextExcluded(saved: readonly string[], items: ClaudeSyncItem[]): string[] {
  const next = new Set(saved);
  for (const item of items) {
    if (item.choice === 'exclude' || item.choice === 'remove') next.add(item.key);
    else if (item.choice === 'push' || item.choice === 'pull' || item.choice === 'import') {
      next.delete(item.key);
    }
  }
  // Forget exclusions for things that exist on neither side any more.
  const known = new Set(
    items.filter((i) => i.state !== 'deleted-in-ma' || i.choice === 'exclude').map((i) => i.key),
  );
  return [...next].filter((key) => known.has(key)).sort();
}
