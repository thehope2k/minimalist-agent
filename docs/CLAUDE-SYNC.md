# Sync to Claude

**Sync to Claude** keeps the user's MA skills, agents, and extensions in step with Claude Code, so they work in the
`claude` CLI and in the Claude Desktop app's Code tab. It's **two-way**: changes made in MA go to Claude, and changes
made in Claude (an edited skill, a rotated token) come back into MA. Nothing happens until the user clicks Sync, and
every change is shown and chosen first. Claude uses its copies natively; MA doesn't need to be running.

It's a single, global action: the first destination under **Settings → App → Sync to Other Apps**. A badge there
shows how many items were changed in Claude since the last sync.

---

## What syncs where

The dialog has one group per destination:

| Group       | MA source                           | Claude destination                                                                     |
| ----------- | ----------------------------------- | -------------------------------------------------------------------------------------- |
| **You**     | `~/.minimalist-agent/…` (user tier) | `~/.claude/` and user-scope MCP servers                                                |
| **Project** | `<project>/.minimalist-agent/…`     | `<project>/.claude/`, `<project>/.claude/settings.local.json`, local-scope MCP servers |

Within each group, assets convert as follows (paths shown for the user group; a project uses its own `.claude/`):

| MA asset                       | Claude Code                                                                 | Conversion                                                                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skill `skills/<slug>/`         | `~/.claude/skills/<name>/`                                                  | `SKILL.md` frontmatter becomes `name` (kebab-case), `description`, and `allowed-tools` (from `alwaysAllow`). `icon` and `globs` are dropped; keys under `claude:` are added as-is. Other files in the folder are copied, except `icon.*`. |
| Agent `agents/<slug>/AGENT.md` | `~/.claude/agents/<name>.md`                                                | Frontmatter becomes `name`, `description`, `tools`, and `model`, plus keys under `claude:`; `icon` and `effort` are dropped.                                                                                                              |
| MCP-backed extension           | A user-scope MCP server, registered with `claude mcp add-json --scope user` | stdio: `command`, `args`, and `env` (when the extension binds env). http/sse: `url` and `headers`.                                                                                                                                        |
| CLI-bound extension's `env`    | The `env` block of `~/.claude/settings.json`                                | One entry per variable.                                                                                                                                                                                                                   |
| Every extension's `guide.md`   | `~/.claude/skills/<name>/`                                                  | The guide becomes a skill, so Claude learns how to use the integration. A CLI-bound guide also lists the env variables it relies on.                                                                                                      |

The user's Claude config dir is `$CLAUDE_CONFIG_DIR` when set, else `~/.claude`, matching Claude Code itself. Claude
Code picks up new skills and agents in new sessions.

### Projects

**Which projects.** MA lists a project when it has assets in `.minimalist-agent/{skills,agents,extensions}`, or when
MA synced to it before (so removals still reach it). Candidates come from:

- MA's **Projects** and **recent folders**, automatically;
- **Add folder…** in the dialog: the user picks a folder and MA scans **three levels** down, skipping `node_modules`,
  `.git`, build output and other vendor folders (the same list MA uses to find `AGENTS.md`). Found folders are
  remembered (`syncFolders` in MA's settings).

The home folder is never a project: `~/.minimalist-agent` is the user tier. There's no whole-disk search; it would be
slow, walk folders the user never meant to share, and trigger macOS privacy prompts.

**Where project assets go.** Into the project's own Claude setup, so they stay scoped to that project as in MA:

- skills and agents into `<project>/.claude/skills/` and `<project>/.claude/agents/`;
- CLI-bound env into `<project>/.claude/settings.local.json`, Claude's uncommitted per-project settings;
- MCP servers at **local scope** (`claude mcp add-json --scope local`, run from the project folder): Claude loads them
  only in that project, and they're stored in Claude's own config, not in a committed `.mcp.json`.

Project extensions use `${VAR}` references rather than MA's keychain, and those pass through unchanged.

**Git.** Everything MA writes under `<project>/.claude/` is listed in the repo's `.git/info/exclude`, which is local to
the clone and never committed, so it stays out of `git status`. MA rewrites only its own marked block in that file,
follows a `.git` file to the real git dir (worktrees), and does nothing outside a git repo. A project's `.claude/` is
only created when there's something to write.

**Tool names** map as follows: `Read`, `Write`, `Edit`, `Bash`, `Grep` unchanged; `Find` and `Ls` → `Glob`;
`web_fetch` → `WebFetch`; `web_search` → `WebSearch`; `Agent` → `Task`. Tools with no Claude equivalent (for example
`browser_tool`, or another server's MCP tool names) are dropped, with a warning in the preview.

## States and choices

Every item is placed by a **three-way comparison**: MA now, Claude now, and what the last sync left on both sides
(the manifest, below). That's what tells "changed in MA" apart from "changed in Claude".

| State                 | Meaning                                                             | Default            |
| --------------------- | ------------------------------------------------------------------- | ------------------ |
| **New**               | Only in MA                                                          | Add to Claude      |
| **MA changed**        | Changed in MA since the last sync                                   | Update Claude      |
| **Claude changed**    | Changed in Claude since the last sync (or MA lost its setup value)  | Update MA          |
| **Both changed**      | Changed on both sides                                               | Skip (you choose)  |
| **Up to date**        | Same on both sides                                                  | —                  |
| **Deleted in Claude** | MA synced it, then it was deleted in Claude                         | Skip (you choose)  |
| **Deleted in MA**     | MA synced it, then it was deleted in MA                             | Remove from Claude |
| **Name taken**        | Claude has an item with this name that MA didn't create             | Skip (you choose)  |
| **Only in Claude**    | Made in Claude; MA could import it                                  | Skip               |
| **Not syncing**       | The user chose to stop syncing it                                   | —                  |
| **Skipped**           | Nothing can happen this run (disabled, no CLI, secret not included) | —                  |

"Deleted in MA" defaults to Skip instead when the Claude copy was edited since the last sync. A deletion is
**never** carried from Claude into MA.

Each row has a menu with the choices valid for its state:

| Choice                 | Does                                                               | Remembered |
| ---------------------- | ------------------------------------------------------------------ | ---------- |
| **Push** (MA → Claude) | Add, update, or restore Claude's copy from MA                      | —          |
| **Pull** (Claude → MA) | Write Claude's version back into MA (see below)                    | —          |
| **Import**             | Create a Claude-only skill, agent, or MCP server as an MA asset    | —          |
| **Skip this time**     | Change nothing; ask again next sync                                | no         |
| **Stop syncing**       | Keep Claude's copy as it is; MA forgets it and won't sync it again | yes        |
| **Remove from Claude** | Delete Claude's copy and stop syncing it                           | yes        |

Picking Push, Pull, or Import on a "Not syncing" item starts syncing it again. Each pick re-runs the preview in main,
so the list always shows exactly what **Sync** will do. The dialog groups rows into _Needs your decision_, the regular
changes, and collapsed _Only in Claude_, _Up to date_, _Not syncing_, and _Skipped_ sections; **Skip all** and
**Reset** act on one destination. Rows that can be compared have a **diff** button (MA's version against Claude's;
secret env values, all header values, credential-looking `args` (`--token …`, `--api-key=…`), and sensitive URL
query parameters are replaced by a short fingerprint. Credentials in other positional args can't be told apart and
are shown).

Warnings flag content that relies on MA-only features, so the user can adjust it: `browser_tool`, `web_fetch`/
`web_search` by their MA names, collaboration and planning tools, and `@`-mentions.

## Pulling back into MA

Conversions lose information (MA's `icon`, `globs`, MA-only tool names), so a pull is a **lens**: it takes Claude's
copy plus MA's original and writes back only what Claude can express. Everything else comes from MA's original.

| Claude item            | Comes back as                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Skill                  | Body, `description`, and `allowed-tools` → `alwaysAllow`. Other files in the folder are copied; files deleted in Claude are deleted (icons untouched).       |
| Agent                  | Body, `description`, `tools`, and `model` (only a model id MA knows; `inherit` clears it).                                                                   |
| Extension guide        | `guide.md` body and description, minus the env note MA appended.                                                                                             |
| CLI-bound env variable | The value goes to MA's keychain (`SecretRef`) or setup values (`InputRef`). A literal in `extension.json` can't be pulled.                                   |
| MCP server             | Env values bound to MA's setup, as above. A changed command, args, url, or headers can't be pulled: they live in `extension.json`, which MA doesn't rewrite. |

Tool names map back preferring MA's original spelling (`ls` stays `ls` even though Claude says `Glob`); tools Claude
can't express stay; new Claude tools are added (`Glob` → `find`, `Task` → `agent`, Claude-only names like
`NotebookEdit` or `mcp__…` kept verbatim, and they push back unchanged). Frontmatter keys Claude understands but MA
doesn't (`disable-model-invocation`, an agent's `color`, …) are kept under a `claude:` key in MA's file and emitted
again on push, so a pull followed by a push loses nothing.

Pulling a secret doesn't need **Include secrets**: it moves a value from Claude's plain-text config into MA's
keychain, not the other way.

## Importing

Claude-only skills, agents, and MCP servers whose names are valid MA slugs can be imported into the matching tier
(your own, or the project's `.minimalist-agent/`):

- a skill becomes `skills/<name>/` (`allowed-tools` → `alwaysAllow`, other files copied);
- an agent becomes `agents/<name>/AGENT.md`;
- an MCP server becomes an extension: stdio `command`/`args`, and **every env value becomes a secret** in MA's
  keychain (MA can't tell tokens from settings). HTTP/SSE servers with headers aren't offered, since MA keeps headers
  in plain text. The guide is left empty, so the new extension doesn't sync back to Claude as a skill.

## Ownership

Each destination has its own manifest, `.minimalist-agent-sync.json` in its Claude dir (`~/.claude/` or
`<project>/.claude/`). For everything MA synced, it records Claude's side (`hash`) and MA's rendering (`maHash`) at
the last sync, plus the MA source and the user's exclusions. After a push both hashes are equal; after a pull or
import they can differ (MA's file isn't byte-identical to Claude's), which is why both are kept. Version-1 manifests
(one hash) still work and are upgraded as items are synced.

- A Claude item with the same name that MA didn't create is never changed without an explicit pick. When it's
  already identical, MA adopts it silently.
- MCP servers are compared through a canonical form of their config, read (never written) from `~/.claude.json`.
- An item deleted on both sides drops out of the manifest.

## Secrets

Extension secrets live encrypted in MA's keychain store; Claude's config files are plain JSON. So by default,
anything that needs a secret (a `SecretRef` env value) isn't **pushed**: MCP servers whose env binds one, and secret
env variables of CLI-bound extensions. The preview counts them. Pulling a secret back into MA always works.

**Include secrets** pushes them. The values are then stored in plain text in `~/.claude.json` (MCP servers) and
`~/.claude/settings.json` (env variables), and an MCP server's JSON, secrets included, is briefly passed on the
`claude` command line. Turning the option off again later doesn't remove what was already synced.

Non-secret setup values (`InputRef`) and literal values always sync. `${VAR}` references pass through for Claude
Code to expand from its own environment. Diffs mask secret values on both sides.

## Undo

Before each write, MA records what it's about to replace: files and folders on either side, Claude env values, MCP
server configs (raw, as Claude stored them), MA secrets and setup values, and the manifests. The record is kept
**encrypted** like extension secrets (`claude-sync-undo.enc` in MA's data folder), since it can hold tokens. It's saved
even when a step fails halfway, so a partial write can still be undone. Only the last sync is kept.

**Undo last sync** asks for a second click, since it restores snapshots: edits made to those items after the sync are
lost. It replays the record in reverse order; steps that fail (for example an MCP server while the `claude` CLI is
missing) stay in the record so Undo can be retried. When OS encryption is unavailable, values that may hold secrets
(MA secrets, Claude env values, any existing MCP server config) aren't recorded at all, undo leaves them as they are,
and the undo info says how many.

## Change detection

MA watches your own Claude setup (`skills/`, `agents/`, `settings.json`) once it has synced there, and after a short
debounce counts items that need a decision (changed or deleted in Claude, or changed on both sides). The count shows
as a badge next to **Sync…**. Nothing is applied automatically. `~/.claude.json` isn't watched (Claude Code rewrites
it constantly), so MCP edits show up when the dialog opens. Project destinations are checked when the dialog opens.

## Implementation

| File                               | Role                                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `main/claude-sync/plan.ts`         | Pure: the three-way state machine, valid choices per state, and which exclusions to remember.             |
| `main/claude-sync/transform.ts`    | Pure MA → Claude conversions: names, tool mapping, `claude:` extras, guide, canonical MCP JSON, env.      |
| `main/claude-sync/lens.ts`         | Pure Claude → MA: pull for each kind, tool names back, env/MCP value routing, imports.                    |
| `main/claude-sync/collect.ts`      | MA's side per destination: rendering, hashes, push blocks (secrets), and whether a pull is possible.      |
| `main/claude-sync/claude-state.ts` | Claude-side I/O per destination: paths, snapshot, hashing, settings env, manifest, git exclude, `claude`. |
| `main/claude-sync/apply.ts`        | Push, remove, pull, and import for one item, each journaled first.                                        |
| `main/claude-sync/journal.ts`      | The encrypted undo record; `undo.ts` replays it backwards.                                                |
| `main/claude-sync/diff.ts`         | Line diff for the compare view.                                                                           |
| `main/claude-sync/index.ts`        | Builds each destination's plan, runs it, updates manifests; diff and pending count.                       |
| `main/claude-sync/watcher.ts`      | Watches Claude's dirs and broadcasts the pending count.                                                   |
| `main/claude-sync/targets.ts`      | Which projects to sync, and the three-level folder scan.                                                  |
| `main/ipc/claude-sync-ipc.ts`      | `claudeSync:preview`, `run` (per-group choices), `diff`, `undo`, `pending`, `addFolder`.                  |
| `renderer/…/claude-sync/`          | The dialog (`SyncToClaudeDialog`), groups and rows, the diff view, and labels.                            |

Writes are scoped: skill folders and agent files MA owns, the `env` key of `settings.json` (written atomically, every
other key preserved; left untouched if the file isn't valid JSON), and MCP servers only through the `claude` CLI, so
MA never edits `~/.claude.json` directly. On MA's side a pull writes only the asset it came from, plus keychain and
setup values. Binary files in skill folders (images, PDFs) are carried byte for byte. A skill
folder in Claude is written to a hidden sibling first and swapped in, so a failed write leaves the old one intact.
Syncs, undos, and the badge count run one at a time across all windows (`lock.ts`). The CLI is looked up in its installer locations (`~/.local/bin`, `~/.claude/local`, Homebrew,
`/usr/local/bin`) before `PATH`, since an app launched from the Dock doesn't inherit the shell's `PATH`. Without it,
MCP servers are skipped and everything else still syncs.

## Not covered

- **Claude Desktop chat** (outside the Code tab): its skills are uploaded through the app and its MCP servers live in a
  separate config.
- **Extensions that sign in through an MA connection** (`mcp.auth`): Claude can't reuse MA's sign-in.
- **Automatic sync**: changes are detected, never applied, until the user syncs. Two-way auto-apply without a person
  in the loop is how edits get lost.
- **Merging text** within one file: when both sides changed, the user picks a side (the diff helps); MA doesn't
  merge line by line.
- **Env variables that exist only in Claude** aren't offered for import; there's no extension to put them in.
