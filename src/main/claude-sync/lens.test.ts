import { describe, expect, it } from 'vitest';
import matter from 'gray-matter';
import {
  envWrite,
  importMcp,
  importSkill,
  mcpPull,
  pullAgent,
  pullGuide,
  pullSkill,
  reverseTools,
  splitTools,
} from './lens';
import { lineDiff } from './diff';
import { convertSkill, guideEnvSection } from './transform';
import type { ExtensionConfig } from '../extensions/types';
import type { LoadedSkill } from '../skills/types';

const fm = (text: string) => matter(text).data as Record<string, unknown>;

describe('tools', () => {
  it('splits on top-level commas only', () => {
    expect(splitTools('Read, Bash(git add:*, git commit:*), Grep')).toEqual([
      'Read',
      'Bash(git add:*, git commit:*)',
      'Grep',
    ]);
  });

  it("keeps MA's spelling and MA-only tools, adds new Claude ones", () => {
    expect(
      reverseTools(['Read', 'Glob', 'WebFetch'], ['read', 'ls', 'browser_tool', 'bash']),
    ).toEqual(['read', 'ls', 'browser_tool', 'web_fetch']);
  });

  it('follows the capitalized style of agent tool lists', () => {
    expect(reverseTools(['Read', 'Glob', 'Task'], ['Read'])).toEqual(['Read', 'Find', 'Agent']);
  });

  it('keeps Claude-native tools verbatim so they round-trip', () => {
    expect(reverseTools(['NotebookEdit', 'mcp__x__y'])).toEqual(['NotebookEdit', 'mcp__x__y']);
  });
});

describe('pullSkill', () => {
  const ma = new Map([
    [
      'SKILL.md',
      matter.stringify('Old body\n', {
        name: 'Code Review',
        description: 'old',
        icon: '🔍',
        globs: ['*.ts'],
        alwaysAllow: ['read', 'browser_tool'],
      }),
    ],
    ['notes.md', 'old notes'],
    ['icon.png', 'binary'],
  ]);
  const claude = new Map([
    [
      'SKILL.md',
      matter.stringify('New body\n', {
        name: 'code-review',
        description: 'new',
        'allowed-tools': 'Read, Grep',
        'disable-model-invocation': true,
      }),
    ],
    ['extra.md', 'added in Claude'],
  ]);

  it('takes Claude edits and keeps MA-only fields', () => {
    const { files, deletes } = pullSkill(claude, ma);
    const data = fm(files.get('SKILL.md')!);
    expect(data).toMatchObject({
      name: 'Code Review',
      description: 'new',
      icon: '🔍',
      globs: ['*.ts'],
      alwaysAllow: ['read', 'browser_tool', 'grep'],
      claude: { 'disable-model-invocation': true },
    });
    expect(matter(files.get('SKILL.md')!).content.trim()).toBe('New body');
    expect(files.get('extra.md')).toBe('added in Claude');
    expect(deletes).toEqual(['notes.md']);
  });

  it("never overwrites MA's icon with a Claude-side one", () => {
    const withIcon = new Map([...claude, ['icon.png', 'claude icon']]);
    expect(pullSkill(withIcon, ma).files.has('icon.png')).toBe(false);
  });

  it('round-trips: pushing the pulled skill reproduces Claude-only fields', () => {
    const { files } = pullSkill(claude, ma);
    const text = files.get('SKILL.md')!;
    const parsed = matter(text);
    const skill = {
      slug: 'code-review',
      metadata: {
        name: 'Code Review',
        description: parsed.data.description,
        alwaysAllow: parsed.data.alwaysAllow,
      },
      content: parsed.content,
      path: '/x',
      source: 'user',
    } as LoadedSkill;
    const pushed = fm(convertSkill(skill, parsed.data.claude).content);
    expect(pushed).toMatchObject({
      name: 'code-review',
      description: 'new',
      'allowed-tools': 'Read, Grep',
      'disable-model-invocation': true,
    });
  });
});

describe('pullAgent', () => {
  const ma = matter.stringify('Prompt\n', {
    name: 'Auditor',
    description: 'd',
    tools: ['Read', 'Find'],
    model: 'opus',
    icon: '🛡',
  });

  it('maps tools back, takes known models, keeps unknown ones', () => {
    const claude = matter.stringify('New prompt\n', {
      name: 'auditor',
      description: 'd2',
      tools: 'Read, Glob, Bash',
      model: 'sonnet',
      color: 'red',
    });
    const ok = pullAgent(claude, ma, () => true);
    expect(fm(ok.text)).toMatchObject({
      name: 'Auditor',
      description: 'd2',
      tools: ['Read', 'Find', 'Bash'],
      model: 'sonnet',
      icon: '🛡',
      claude: { color: 'red' },
    });
    const kept = pullAgent(claude, ma, () => false);
    expect(fm(kept.text).model).toBe('opus');
    expect(kept.warnings[0]).toContain('sonnet');
  });
});

describe('pullGuide', () => {
  it('strips the env note MA appended and keeps guide frontmatter', () => {
    const claude = matter.stringify(`Use curl.\n${guideEnvSection(['TOKEN'])}\n`, {
      name: 'kb',
      description: 'from config',
    });
    const guide = matter.stringify('Old.\n', { name: 'KB', icon: '📘' });
    const out = pullGuide(claude, guide, ['TOKEN'], 'from config');
    expect(matter(out).content.trim()).toBe('Use curl.');
    expect(fm(out)).toEqual({ name: 'KB', icon: '📘' });
  });
});

describe('values', () => {
  it('routes env values to their MA store', () => {
    expect(envWrite('T', { secret: 'pat' }, 'v')).toEqual({
      store: 'secret',
      key: 'pat',
      value: 'v',
    });
    expect(envWrite('U', { input: 'url' }, ' x ')).toEqual({
      store: 'input',
      key: 'url',
      value: 'x',
    });
    expect(envWrite('L', 'same', 'same')).toBeNull();
    expect(envWrite('L', 'a', 'b')).toContain('fixed in extension.json');
  });

  const ext = (over: Partial<ExtensionConfig> = {}): ExtensionConfig => ({
    schemaVersion: 1,
    slug: 'pm',
    name: 'pm',
    description: 'd',
    mcp: { transport: 'stdio', command: 'npx', args: ['pm'], envFromBinding: true },
    env: { KEY: { secret: 'k' }, MODE: 'full' },
    ...over,
  });

  it('pulls bound env values from an MCP server', () => {
    expect(
      mcpPull(ext(), { command: 'npx', args: ['pm'], env: { KEY: 'new', MODE: 'full' } }),
    ).toEqual({ ok: true, writes: [{ store: 'secret', key: 'k', value: 'new' }] });
  });

  it('refuses to pull command changes', () => {
    expect(mcpPull(ext(), { command: 'node', args: ['pm'], env: {} })).toMatchObject({ ok: false });
    expect(
      mcpPull(ext(), { command: 'npx', args: ['pm'], env: { KEY: 'v', MODE: 'full', NEW: 'x' } }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('NEW') });
  });
});

describe('import', () => {
  it('imports a Claude skill with MA frontmatter', () => {
    const files = importSkill(
      new Map([
        [
          'SKILL.md',
          matter.stringify('Body\n', { name: 'x', description: 'D', 'allowed-tools': 'Read' }),
        ],
      ]),
      'x',
    );
    expect(fm(files.get('SKILL.md')!)).toEqual({
      name: 'x',
      description: 'D',
      alwaysAllow: ['read'],
    });
  });

  it('imports MCP env as secrets, refuses headers', () => {
    const imported = importMcp('srv', {
      type: 'stdio',
      command: 'npx',
      args: ['a'],
      env: { API_KEY: 's' },
    });
    expect(imported).toMatchObject({
      config: { mcp: { envFromBinding: true }, env: { API_KEY: { secret: 'api_key' } } },
      secrets: { api_key: 's' },
    });
    expect(importMcp('h', { type: 'http', url: 'https://x', headers: { A: 'b' } })).toContain(
      'headers',
    );
  });

  it('keeps env names that differ only in case as separate secrets', () => {
    const imported = importMcp('srv', { command: 'x', env: { Token: 'a', TOKEN: 'b' } });
    expect(imported).toMatchObject({ secrets: { token: 'a', token_2: 'b' } });
  });
});

describe('lineDiff', () => {
  it('marks removed and added lines', () => {
    expect(lineDiff('a\nb\nc', 'a\nc\nd')).toEqual([
      { op: ' ', text: 'a' },
      { op: '-', text: 'b' },
      { op: ' ', text: 'c' },
      { op: '+', text: 'd' },
    ]);
  });
});
