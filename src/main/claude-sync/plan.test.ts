import { describe, expect, it } from 'vitest';
import { buildPlan, nextExcluded, type Desired, type Manifest, type PlanInput } from './plan';

const want = (name: string, hash: string | undefined = 'h1', over: Partial<Desired> = {}) =>
  ({
    kind: 'skill',
    name,
    source: `Skill · ${name}`,
    hash,
    warnings: [],
    pull: { ok: true },
    diffable: true,
    ...over,
  }) as Desired;

const claude =
  (map: Record<string, string>) =>
  (_k: string, name: string): string | undefined =>
    map[name];

const plan = (over: Partial<PlanInput> & Pick<PlanInput, 'desired'>) =>
  buildPlan({ manifest: {}, existing: () => undefined, ...over });

const states = (items: ReturnType<typeof buildPlan>) =>
  Object.fromEntries(items.map((i) => [i.name, `${i.state}/${i.choice}`]));

const owned = (hash: string, maHash?: string) => ({ hash, maHash, source: 's' });

describe('buildPlan: three-way states', () => {
  it('classifies each side of the change', () => {
    const manifest: Manifest = {
      'skill:same': owned('h1'),
      'skill:ma': owned('old'),
      'skill:cl': owned('h1'),
      'skill:both': owned('old'),
    };
    const items = plan({
      desired: [want('new'), want('same'), want('ma'), want('cl'), want('both')],
      manifest,
      existing: claude({ same: 'h1', ma: 'old', cl: 'edited', both: 'edited' }),
    });
    expect(states(items)).toEqual({
      new: 'new/push',
      same: 'in-sync/skip',
      ma: 'ma-ahead/push',
      cl: 'claude-ahead/pull',
      both: 'conflict/skip',
    });
  });

  it('uses maHash as MA base after a pull, so differing renderings stay in sync', () => {
    const [item] = plan({
      desired: [want('x', 'ma-render')],
      manifest: { 'skill:x': owned('claude-text', 'ma-render') },
      existing: () => 'claude-text',
    });
    expect(item.state).toBe('in-sync');
  });

  it('treats converged edits as in sync', () => {
    const [item] = plan({
      desired: [want('x', 'same')],
      manifest: { 'skill:x': owned('old') },
      existing: () => 'same',
    });
    expect(item.state).toBe('in-sync');
  });

  it("asks before touching a Claude item MA didn't create", () => {
    const [item] = plan({ desired: [want('mine')], existing: () => 'theirs' });
    expect(item).toMatchObject({ state: 'name-taken', choice: 'skip' });
    expect(item.options).toEqual(['skip', 'push', 'pull', 'exclude']);
  });

  it('adopts an identical unowned item as in sync', () => {
    const [item] = plan({ desired: [want('x')], existing: () => 'h1' });
    expect(item.state).toBe('in-sync');
  });

  it('does not re-add something deleted in Claude without asking', () => {
    const [item] = plan({ desired: [want('x')], manifest: { 'skill:x': owned('h1') } });
    expect(item).toMatchObject({ state: 'deleted-in-claude', choice: 'skip' });
    expect(item.options).toContain('push');
  });

  it('removes items gone from MA unless Claude edited them', () => {
    const items = plan({
      desired: [],
      manifest: { 'skill:a': owned('h'), 'skill:b': owned('h'), 'skill:gone': owned('h') },
      existing: claude({ a: 'h', b: 'edited' }),
      claudeOnly: [{ kind: 'skill', name: 'b' }],
    });
    expect(states(items)).toEqual({ a: 'deleted-in-ma/remove', b: 'deleted-in-ma/skip' });
    expect(items[1].options).toContain('import');
  });

  it('offers Claude-only items for import, off by default', () => {
    const [item] = plan({ desired: [], claudeOnly: [{ kind: 'agent', name: 'mine' }] });
    expect(item).toMatchObject({ state: 'claude-only', choice: 'skip' });
    expect(item.options).toEqual(['skip', 'import', 'exclude']);
  });
});

describe('buildPlan: blocks and secrets', () => {
  it('keeps a previously synced item in place when it is hard-skipped', () => {
    const [item] = plan({
      desired: [want('pm', undefined, { kind: 'mcp', skip: 'disabled in MA' })],
      manifest: { 'mcp:pm': owned('h') },
      existing: () => 'h',
    });
    expect(item).toMatchObject({ state: 'blocked', options: [] });
  });

  it('blocks a push behind secrets but still lets Claude edits come back', () => {
    const gated = { pushBlock: 'needs a secret' };
    const items = plan({
      desired: [want('new', 'h1', gated), want('cl', 'h1', gated)],
      manifest: { 'skill:cl': owned('h1') },
      existing: claude({ cl: 'edited' }),
    });
    expect(states(items)).toEqual({ new: 'blocked/skip', cl: 'claude-ahead/pull' });
    expect(items[1].options).not.toContain('push');
  });

  it('fills a missing MA value from Claude', () => {
    const [item] = plan({
      desired: [
        want('TOKEN', 'h1', { kind: 'env', hash: undefined, unavailable: 'not filled in' }),
      ],
      manifest: { 'env:TOKEN': owned('h') },
      existing: () => 'h',
    });
    expect(item).toMatchObject({ state: 'claude-ahead', choice: 'pull' });
  });

  it('defaults to skip when Claude edits cannot be pulled', () => {
    const [item] = plan({
      desired: [want('x', 'h1', { pull: { ok: false, reason: 'fixed in extension.json' } })],
      manifest: { 'skill:x': owned('h1') },
      existing: () => 'edited',
    });
    expect(item).toMatchObject({ state: 'claude-ahead', choice: 'skip' });
    expect(item.reason).toContain('fixed in extension.json');
  });

  it('blocks a second MA item that would land on the same name', () => {
    expect(plan({ desired: [want('dup'), want('dup', 'h2')] }).map((i) => i.state)).toEqual([
      'new',
      'blocked',
    ]);
  });
});

describe('choices and exclusions', () => {
  it('applies a valid choice and ignores one not offered', () => {
    const manifest = { 'skill:x': owned('old') };
    const existing = () => 'edited';
    const pick = (choice: 'push' | 'import') =>
      plan({ desired: [want('x')], manifest, existing, choices: { 'skill:x': choice } })[0].choice;
    expect(pick('push')).toBe('push');
    expect(pick('import')).toBe('skip');
  });

  it('shows remembered exclusions and lets the user sync them again', () => {
    const [item] = plan({ desired: [want('x')], excluded: new Set(['skill:x']) });
    expect(item).toMatchObject({ state: 'excluded', choice: 'skip', options: ['skip', 'push'] });
  });

  it('remembers exclude/remove, forgets push/import, drops vanished keys', () => {
    const items = plan({
      desired: [want('a'), want('b'), want('c')],
      choices: { 'skill:a': 'exclude', 'skill:b': 'push' },
      excluded: new Set(['skill:b']),
    });
    expect(nextExcluded(['skill:b', 'skill:gone'], items)).toEqual(['skill:a']);
  });
});
