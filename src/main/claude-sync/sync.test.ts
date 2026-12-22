// End-to-end over real files: MA tier dirs and a Claude config dir in a temp folder.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import matter from 'gray-matter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ root: '' }));

vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => Buffer.from(`v10${Buffer.from(s).toString('base64')}`),
    decryptStringAsync: async (b: Buffer) => ({
      result: Buffer.from(b.toString().slice(3), 'base64').toString(),
      shouldReEncrypt: false,
    }),
  },
}));
vi.mock('../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock('../agent-runtime/system-prompt', () => ({ invalidateAgentsPromptCache: vi.fn() }));
vi.mock('./targets', () => ({ projectTargets: () => [] }));
vi.mock('./claude-state', async (orig) => ({
  ...(await orig<typeof import('./claude-state')>()),
  findClaudeCli: () => null,
}));
vi.mock('../storage/paths', () => {
  const sub = (name: string) => () => {
    const dir = join(fake.root, 'ma', name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  return {
    Paths: {
      root: () => join(fake.root, 'userData'),
      skillsDir: sub('skills'),
      agentsDir: sub('agents'),
      extensionsDir: sub('extensions'),
      extensionSecrets: () => join(fake.root, 'userData', 'secrets.enc'),
      extensionInputs: () => join(fake.root, 'userData', 'inputs.json'),
    },
    projectConfigRoot: (cwd: string) => join(cwd, '.minimalist-agent'),
  };
});

const write = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
const ma = (...p: string[]) => join(fake.root, 'ma', ...p);
const cl = (...p: string[]) => join(fake.root, 'claude', ...p);
const claudeEnv = () =>
  (JSON.parse(readFileSync(cl('settings.json'), 'utf8')) as { env: Record<string, string> }).env;

type Sync = typeof import('./index');
let sync: Sync;
let secrets: typeof import('../extensions/secrets');

const states = async (choices = {}) =>
  Object.fromEntries(
    (await sync.previewSync(true, { user: choices })).groups[0].items.map((i) => [
      i.key,
      `${i.state}/${i.choice}`,
    ]),
  );

beforeEach(async () => {
  vi.resetModules();
  fake.root = mkdtempSync(join(tmpdir(), 'ma-claude-sync-'));
  process.env.CLAUDE_CONFIG_DIR = cl();
  mkdirSync(cl(), { recursive: true });
  mkdirSync(join(fake.root, 'userData'), { recursive: true });

  write(
    ma('skills', 'alpha', 'SKILL.md'),
    matter.stringify('Alpha body\n', { name: 'Alpha', description: 'A', icon: '🅰️' }),
  );
  write(
    ma('extensions', 'kb', 'extension.json'),
    JSON.stringify({
      schemaVersion: 1,
      slug: 'kb',
      name: 'KB',
      description: 'Knowledge base',
      env: { KB_TOKEN: { secret: 'kb.pat' }, KB_URL: 'https://kb' },
    }),
  );
  write(ma('extensions', 'kb', 'guide.md'), matter.stringify('Use curl.\n', { name: 'KB' }));

  secrets = await import('../extensions/secrets');
  await secrets.loadExtensionSecrets();
  await secrets.setSecret('kb', 'kb.pat', 'old-token');
  sync = await import('./index');
});

afterEach(() => {
  delete process.env.CLAUDE_CONFIG_DIR;
  rmSync(fake.root, { recursive: true, force: true });
});

describe('two-way sync', () => {
  it('pushes, pulls Claude edits back, and settles in sync', async () => {
    expect(await states()).toMatchObject({
      'skill:alpha': 'new/push',
      'env:KB_TOKEN': 'new/push',
      'env:KB_URL': 'new/push',
      'skill:kb': 'new/push',
    });
    await sync.runSync(true, {});
    expect(claudeEnv().KB_TOKEN).toBe('old-token');

    // Edited in Claude: a rotated token and a skill body.
    write(
      cl('settings.json'),
      JSON.stringify({ env: { ...claudeEnv(), KB_TOKEN: 'new-token' }, other: 1 }),
    );
    write(
      cl('skills', 'alpha', 'SKILL.md'),
      matter.stringify('Edited in Claude\n', { name: 'alpha', description: 'A2' }),
    );
    expect(await states()).toMatchObject({
      'skill:alpha': 'claude-ahead/pull',
      'env:KB_TOKEN': 'claude-ahead/pull',
      'env:KB_URL': 'in-sync/skip',
    });

    const result = await sync.runSync(true, {});
    expect(result.failed).toEqual([]);
    expect(secrets.getSecret('kb', 'kb.pat')).toBe('new-token');
    const alpha = matter(readFileSync(ma('skills', 'alpha', 'SKILL.md'), 'utf8'));
    expect(alpha.content.trim()).toBe('Edited in Claude');
    expect(alpha.data).toMatchObject({ name: 'Alpha', description: 'A2', icon: '🅰️' });

    expect(Object.values(await states()).every((s) => s === 'in-sync/skip')).toBe(true);
  });

  it('flags edits on both sides as a conflict and honours the pick', async () => {
    await sync.runSync(true, {});
    write(
      cl('skills', 'alpha', 'SKILL.md'),
      matter.stringify('Claude\n', { name: 'alpha', description: 'A' }),
    );
    write(
      ma('skills', 'alpha', 'SKILL.md'),
      matter.stringify('MA\n', { name: 'Alpha', description: 'A' }),
    );
    expect((await states())['skill:alpha']).toBe('conflict/skip');

    await sync.runSync(true, { user: { 'skill:alpha': 'push' } });
    expect(readFileSync(cl('skills', 'alpha', 'SKILL.md'), 'utf8')).toContain('MA');
    expect((await states())['skill:alpha']).toBe('in-sync/skip');
  });

  it('skip leaves Claude alone; exclude keeps the copy but stops syncing', async () => {
    await sync.runSync(true, {});
    write(
      ma('skills', 'alpha', 'SKILL.md'),
      matter.stringify('MA v2\n', { name: 'Alpha', description: 'A' }),
    );

    await sync.runSync(true, { user: { 'skill:alpha': 'skip' } });
    expect(readFileSync(cl('skills', 'alpha', 'SKILL.md'), 'utf8')).not.toContain('v2');
    expect((await states())['skill:alpha']).toBe('ma-ahead/push');

    await sync.runSync(true, { user: { 'skill:alpha': 'exclude' } });
    expect(existsSync(cl('skills', 'alpha', 'SKILL.md'))).toBe(true);
    expect((await states())['skill:alpha']).toBe('excluded/skip');
  });

  it('imports a Claude-only skill and undoes the last sync', async () => {
    write(
      cl('skills', 'native', 'SKILL.md'),
      matter.stringify('Native\n', { name: 'native', description: 'N', 'allowed-tools': 'Read' }),
    );
    expect((await states())['skill:native']).toBe('claude-only/skip');

    await sync.runSync(true, { user: { 'skill:native': 'import' } });
    const imported = matter(readFileSync(ma('skills', 'native', 'SKILL.md'), 'utf8'));
    expect(imported.data).toMatchObject({
      name: 'native',
      description: 'N',
      alwaysAllow: ['read'],
    });
    expect((await states())['skill:native']).toBe('in-sync/skip');

    const undo = await import('./undo');
    await undo.undoLastSync();
    expect(existsSync(ma('skills', 'native'))).toBe(false);
    expect(existsSync(cl('skills', 'alpha'))).toBe(false);
    expect((await states())['skill:native']).toBe('claude-only/skip');
  });

  it('lets a secret come back from Claude even with secrets off', async () => {
    await sync.runSync(true, {});
    write(cl('settings.json'), JSON.stringify({ env: { ...claudeEnv(), KB_TOKEN: 'rotated' } }));
    const plan = await sync.previewSync(false);
    const token = plan.groups[0].items.find((i) => i.key === 'env:KB_TOKEN');
    expect(token).toMatchObject({ state: 'claude-ahead', choice: 'pull' });
    expect(token?.options).not.toContain('push');
    await sync.runSync(false, {});
    expect(secrets.getSecret('kb', 'kb.pat')).toBe('rotated');
  });

  it('masks secrets in diffs', async () => {
    await sync.runSync(true, {});
    write(cl('settings.json'), JSON.stringify({ env: { ...claudeEnv(), KB_TOKEN: 'rotated' } }));
    const diff = await sync.diffItem('user', 'env:KB_TOKEN');
    expect(diff?.masked).toBe(true);
    expect(JSON.stringify(diff)).not.toMatch(/rotated|old-token/);
  });

  it('keeps binary files in skill folders intact through push and undo', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x01]);
    writeFileSync(ma('skills', 'alpha', 'diagram.png'), png);
    await sync.runSync(true, {});
    expect(readFileSync(cl('skills', 'alpha', 'diagram.png')).equals(png)).toBe(true);

    write(cl('skills', 'alpha', 'diagram.png'), 'overwritten');
    await sync.runSync(true, { user: { 'skill:alpha': 'push' } });
    await (await import('./undo')).undoLastSync();
    expect(readFileSync(cl('skills', 'alpha', 'diagram.png'), 'utf8')).toBe('overwritten');
  });

  it("doesn't remember a failed remove as excluded, and keeps the undo record", async () => {
    await sync.runSync(true, {});
    chmodSync(cl(), 0o555); // settings.json can't be rewritten
    const result = await sync
      .runSync(true, { user: { 'env:KB_URL': 'remove' } })
      .finally(() => chmodSync(cl(), 0o755));
    expect(result.failed.map((f) => f.name)).toEqual(['KB_URL']);
    const plan = await sync.previewSync(true);
    expect(plan.groups[0].items.find((i) => i.key === 'env:KB_URL')?.state).not.toBe('excluded');
    expect(plan.undo).not.toBeNull();
  });

  it('runs overlapping syncs one after the other', async () => {
    const [a, b] = await Promise.all([sync.runSync(true, {}), sync.runSync(true, {})]);
    expect([...a.failed, ...b.failed]).toEqual([]);
    expect(a.applied + b.applied).toBe(4);
  });

  it('masks credentials in args and URLs', () => {
    expect(
      sync.maskArgs(['--token', 'abc', '--api-key=xyz', 'https://h/p?key=k&x=1', '-y', 'pkg']),
    ).toEqual([
      '--token',
      expect.stringMatching(/^•+ \w{6}$/),
      expect.stringMatching(/^--api-key=•+ \w{6}$/),
      expect.not.stringContaining('key=k'),
      '-y',
      'pkg',
    ]);
  });
});
