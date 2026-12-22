// Types for `window.api` exposed by the preload bridge.

import type { ProviderType } from './provider-types';
export type { ProviderType };

export type ChatRole = 'user' | 'assistant';

export type ErrorCode =
  | 'invalid_api_key'
  | 'expired_oauth_token'
  | 'rate_limited'
  | 'service_error'
  | 'network_error'
  | 'proxy_error'
  | 'billing_error'
  | 'model_no_tool_support'
  | 'invalid_model'
  | 'invalid_request'
  | 'image_too_large'
  | 'provider_error'
  | 'max_turns_exceeded'
  | 'budget_exceeded'
  | 'execution_error'
  | 'structured_output_retries_exhausted'
  | 'aborted'
  | 'unknown_error';

export interface AgentError {
  code: ErrorCode;
  title: string;
  message: string;
  canRetry: boolean;
  retryDelayMs?: number;
  /**
   * Exact ms until the API will accept a retry — only set when extracted
   * from a real `retry-after` value. UI shows a live countdown.
   */
  retryAfterMs?: number;
  originalError?: string;
}

/** Two-mode execution control (see `src/main/agent/permissions.ts`). */
export type PermissionMode = 'plan' | 'auto';

/** Collaboration engagement types for intelligent agent autonomy. */
import type {
  EngagementType,
  EngagementRequest,
  EngagementResponse,
  DecisionPayload,
  PreferencePayload,
  FeedbackPayload,
  GuidancePayload,
  ApprovalPayload,
  NamedOption,
  TradeOffAnalysis,
  Alternative,
  TradeOff,
} from './collaboration-types';

import type {
  Plan,
  Phase,
  PlanStatus,
  PhaseStatus,
  PlanRevision,
  CreatePlanInput,
  CreatePlanOutput,
  ReportPhaseProgressInput,
  ReportPhaseProgressOutput,
  RevisePlanInput,
  RevisePlanOutput,
} from './planning-types';

import type { CompactionTuning } from './compaction';
import type { RetryTuning } from './retry';

export type {
  EngagementType,
  EngagementRequest,
  EngagementResponse,
  DecisionPayload,
  PreferencePayload,
  FeedbackPayload,
  GuidancePayload,
  ApprovalPayload,
  NamedOption,
  TradeOffAnalysis,
  Alternative,
  TradeOff,
};

export type {
  Plan,
  Phase,
  PlanStatus,
  PhaseStatus,
  PlanRevision,
  CreatePlanInput,
  CreatePlanOutput,
  ReportPhaseProgressInput,
  ReportPhaseProgressOutput,
  RevisePlanInput,
  RevisePlanOutput,
};

export interface ChatSendRequest {
  id: string;
  connectionSlug: string;
  model: string;
  prompt: string;
  cwd?: string;
  permissionMode?: PermissionMode;
  sessionId?: string;
  /** Already-stored attachments for this turn. */
  attachments?: StoredAttachment[];
}

/** File classes we know how to handle. Office files are opaque binary, same as PDFs. */
export type AttachmentType = 'image' | 'pdf' | 'text' | 'snippet' | 'office';

/**
 * Draft attachment — picked / pasted / dropped, not yet persisted.
 * Lives only in renderer state until the user hits Send.
 */
export interface PickedAttachments {
  drafts: DraftAttachment[];
  errors: string[];
}

export interface DraftAttachment {
  type: AttachmentType;
  /** Original absolute path, or 'clipboard' for pasted images. */
  path: string;
  name: string;
  mimeType: string;
  size: number;
  /** Set for images / PDFs / office files (raw base64 of original bytes). */
  base64?: string;
  /** Set for text files (entire content if small, truncated if large). */
  text?: string;
  /** Detected or user-set language tag (snippets only). */
  language?: string;
  /** Pre-computed line count (snippets only). */
  lineCount?: number;
}

/**
 * Stored attachment — written to disk, ready to send and persist with the
 * message log.
 */
export interface StoredAttachment {
  type: AttachmentType;
  /** Display name. */
  name: string;
  mimeType: string;
  /** Possibly-resized size in bytes. */
  size: number;
  /** Absolute path where the file lives in the session attachments dir. */
  storedPath: string;
  /** Small (≤200×200 PNG) preview used in chips and inline message renders. */
  thumbnailBase64?: string;
  /** Optimized base64 used for the actual API payload (images only). */
  resizedBase64?: string;
  /** Detected or user-set language tag (snippets only). */
  language?: string;
  /** Pre-computed line count (snippets only). */
  lineCount?: number;
}

export interface AgentUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

export type NestedChatStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'text_complete'; text: string }
  | { type: 'thinking_delta'; text: string }
  | {
      type: 'tool_start';
      toolUseId: string;
      name: string;
      input?: unknown;
    }
  | { type: 'tool_input_delta'; toolUseId: string; partialJson: string }
  | {
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
      durationMs?: number;
    }
  | {
      type: 'turn_done';
      sessionId?: string;
      stopReason?: string;
      usage?: AgentUsage;
    }
  | {
      type: 'assistant_usage';
      usage: AgentUsage;
    }
  | { type: 'error'; error: AgentError; sessionId?: string };

export interface SubagentProgressUpdate {
  kind: 'subagent';
  execId: string;
  agentSlug: string;
  agentName?: string;
  phase?: 'spawning' | 'running' | 'finalizing' | 'done' | 'error';
  detail?: string;
  event?: NestedChatStreamEvent;
  at?: number;
}

export type ChatStreamEvent =
  | { id: string; type: 'text_delta'; text: string }
  | { id: string; type: 'text_complete'; text: string }
  | { id: string; type: 'thinking_delta'; text: string }
  | {
      id: string;
      type: 'tool_start';
      toolUseId: string;
      name: string;
      input?: unknown;
    }
  | {
      id: string;
      type: 'tool_input_delta';
      toolUseId: string;
      partialJson: string;
    }
  | {
      id: string;
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
      durationMs?: number;
    }
  | {
      id: string;
      type: 'tool_progress';
      toolUseId: string;
      update: SubagentProgressUpdate;
    }
  | {
      id: string;
      type: 'turn_done';
      sessionId?: string;
      stopReason?: string;
      usage?: AgentUsage;
    }
  | {
      /**
       * Per-API-call usage. Emitted on every SDK `assistant` message in a
       * turn (one per round of tool use). The latest event represents the
       * actual prompt size on the most recent call — used by the context
       * badge for an honest "how full is the context" reading.
       */
      id: string;
      type: 'assistant_usage';
      usage: AgentUsage;
    }
  | ({ id: string; type: 'compaction' } & CompactionMeta)
  | {
      id: string;
      type: 'compaction_progress';
      phase: 'started' | 'retrying';
      trigger?: 'manual' | 'threshold' | 'overflow';
    }
  | { id: string; type: 'context_breakdown'; breakdown: ContextBreakdown }
  | {
      id: string;
      type: 'retry_progress';
      phase: 'waiting' | 'done';
      attempt?: number;
      maxAttempts?: number;
      delayMs?: number;
      reason?: string;
    }
  | { id: string; type: 'error'; error: AgentError; sessionId?: string };

/**
 * Estimated size (≈ chars / 4) of the fixed part every request carries.
 * The conversation share is derived in the renderer as the real context
 * total minus these, so only the split is estimated, never the total.
 */
export interface ContextBreakdown {
  systemPrompt: number;
  /** AGENTS.md / CLAUDE.md content and file listing inside the system prompt. */
  projectInstructions: number;
  builtinTools: { tokens: number; count: number };
  mcpServers: Array<{
    name: string;
    tokens: number;
    count: number;
    /** Tools registered but not sent to the model (deferred exposure). */
    deferredTokens: number;
    deferredCount: number;
  }>;
}

/* ---------- Sync to Claude ---------- */

export type ClaudeSyncKind = 'skill' | 'agent' | 'mcp' | 'env';
/**
 * Where an item stands, from a three-way comparison of MA now, Claude now, and
 * what the last sync left on both sides (the manifest).
 */
export type ClaudeSyncState =
  | 'new' // only in MA
  | 'ma-ahead' // changed in MA since the last sync
  | 'claude-ahead' // changed in Claude since the last sync
  | 'conflict' // changed on both sides
  | 'in-sync'
  | 'deleted-in-claude'
  | 'deleted-in-ma'
  | 'name-taken' // Claude has an item with this name that MA didn't create
  | 'claude-only' // made in Claude; MA can import it
  | 'excluded' // the user chose not to sync it
  | 'blocked'; // nothing can happen this run (see reason)

/**
 * What to do with an item this run. `skip` changes nothing and isn't
 * remembered; `exclude` stops syncing (Claude's copy stays) and is remembered.
 */
export type ClaudeSyncChoice = 'push' | 'pull' | 'import' | 'remove' | 'exclude' | 'skip';

export interface ClaudeSyncItem {
  key: string;
  kind: ClaudeSyncKind;
  name: string;
  source: string;
  state: ClaudeSyncState;
  reason?: string;
  warnings: string[];
  /** Choices valid for this item; empty when nothing can be done. */
  options: ClaudeSyncChoice[];
  choice: ClaudeSyncChoice;
  defaultChoice: ClaudeSyncChoice;
  /** Both sides can be shown side by side (`claudeSync.diff`). */
  diffable: boolean;
}

export interface ClaudeSyncGroup {
  /** 'user', or the project's root path. */
  id: string;
  kind: 'user' | 'project';
  label: string;
  claudeDir: string;
  items: ClaudeSyncItem[];
}

/** Per group id, per item key: overrides of the default choice for one run. */
export type ClaudeSyncChoices = Record<string, Record<string, ClaudeSyncChoice>>;

export interface ClaudeSyncUndoInfo {
  at: number;
  operations: number;
  /**
   * Values that may hold secrets (MA secrets, Claude env, MCP env/headers) that weren't
   * recorded because OS encryption was unavailable; undo leaves those as they are.
   */
  secretsNotRestorable: number;
}

export interface ClaudeSyncPlan {
  cliPath: string | null;
  includeSecrets: boolean;
  secretGated: number;
  groups: ClaudeSyncGroup[];
  undo: ClaudeSyncUndoInfo | null;
}

export interface ClaudeSyncResult {
  plan: ClaudeSyncPlan;
  applied: number;
  /** `kind` is absent for undo steps; `name` then says what was being restored. */
  failed: Array<{ group: string; kind?: ClaudeSyncKind; name: string; error: string }>;
}

export interface ClaudeSyncDiffLine {
  op: ' ' | '-' | '+';
  text: string;
}

export interface ClaudeSyncDiff {
  /** `-` lines are MA's version, `+` lines Claude's. */
  lines: ClaudeSyncDiffLine[];
  /** Secret values were replaced with a placeholder. */
  masked: boolean;
}

export interface CopilotQuota {
  /** Percentage of usage allowance *remaining* this month (0–100). */
  percentRemaining: number;
  /** Monthly allowance. Dollar amount for AI Credits, count for legacy. Null if unlimited. */
  entitlement: number | null;
  /** Usage this month. Dollar amount for AI Credits, count for legacy. Null if unlimited. */
  used: number | null;
  /** Overage amount (dollars for AI Credits, count for legacy). */
  overageCount: number;
  /** Whether the plan allows overage usage beyond the allowance. */
  overagePermitted: boolean;
  /** Whether this plan has unlimited usage. */
  unlimited: boolean;
  /** ISO date string — 1st of the next month at 00:00 UTC. */
  resetDate: string;
  /** Normalised plan identifier: 'free' | 'individual' | 'business' | 'enterprise'. */
  planType: string | null;
  /** True when using a fallback parsing strategy (e.g., chat snapshot instead of ai_credits). */
  fallback: boolean;
}

/** One rolling usage window (ChatGPT/Codex, Claude subscription). */
export interface RateLimitWindow {
  /** Percentage of this window's allowance already used (0–100, can exceed 100). */
  usedPercent: number;
  /** Window length in minutes (e.g. 300 for a 5h window, 10080 for 7d). Null if unknown. */
  windowMinutes: number | null;
  /** Epoch ms when this window resets. Null if unknown. */
  resetsAt: number | null;
}

export interface CodeMieBudget {
  currentSpending: number;
  budgetLimit?: number;
  usedPercent: number;
  resetAt?: string;
}

/** Rolling-window usage snapshot shared by ChatGPT (Codex) and Claude subscriptions. */
export interface RollingQuota {
  /** Normalised plan identifier: 'plus' | 'pro' | 'team' | 'enterprise' etc. */
  planType: string | null;
  /** Short rolling window (typically 5h). Null if the account has no rate limit. */
  primary: RateLimitWindow | null;
  /** Longer rolling window (typically 7d). Null if not reported. */
  secondary: RateLimitWindow | null;
  /** Additional model-scoped windows (Claude's weekly Opus/Sonnet limits). */
  extraWindows?: Array<{ label: string; window: RateLimitWindow }>;
  /** On-demand credits balance as a decimal string (e.g. "9.99"). Null if not applicable. */
  creditsBalance: string | null;
  /** True when the account has unlimited on-demand credits. */
  unlimitedCredits: boolean;
}

export interface ModelDef {
  id: string;
  name: string;
  shortName: string;
  description: string;
  contextWindow: number;
  supportsVision?: boolean;
  supportsToolCalls?: boolean;
  supportsStreaming?: boolean;
  /** Model supports extended thinking / reasoning effort controls. */
  supportsReasoning?: boolean;
  /** Max output tokens (used for custom OpenAI-compatible endpoints). */
  maxOutputTokens?: number;
  category?: 'powerful' | 'versatile' | 'lightweight';
  recommendedFor?: string[];
}

export interface ConnectionMeta {
  slug: string;
  name: string;
  providerType: ProviderType;
  /** Base URL for local model server / custom OpenAI-compatible endpoint. */
  baseUrl?: string;
  /** Preset id for 'openai-compatible' connections (e.g. 'stepfun'); 'custom' for hand-entered. */
  presetId?: string;
  modelInPath?: boolean;
  codeMieProject?: string;
  codeMieIntegrationId?: string;
  defaultModel: string;
  models: ModelDef[];
  /** Epoch ms of the last successful live model fetch (stale-while-revalidate cache). */
  modelsFetchedAt?: number;
  createdAt: number;
}

export type Credential =
  | { type: 'api_key'; apiKey: string }
  | {
      type: 'oauth';
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
      scopes?: string[];
    }
  | { type: 'codemie_sso'; cookies: Record<string, string>; expiresAt?: number };

export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiSettings {
  defaultModel?: string;
  defaultThinking: ThinkingLevel;
  recentFolders?: string[];
  /** Mode applied to brand-new chats; switch per-session above the composer. */
  defaultPermissionMode?: PermissionMode;
  /** Default autonomy level (0-100) for new sessions in auto mode. Default 50. */
  defaultAutonomyLevel?: number;
  /**
   * Filenames (case-insensitive) scanned as project context files each turn.
   * Defaults to ['agents.md', 'claude.md', 'copilot-instructions.md'].
   */
  contextFileNames?: string[];
  /** Days after which archived sessions are auto-deleted. `null` disables. */
  sessionRetentionDays?: number | null;
  compactionSettings?: CompactionTuning;
  retrySettings?: RetryTuning;
  /**
   * One browser_tool cookie jar shared by every chat, so a site you sign in
   * to once stays signed in. Off by default: each chat gets its own.
   */
  browserSharedProfile?: boolean;
  /** Folders added through Sync to Other Apps → "Add folder…". */
  syncFolders?: string[];
}

export type OtelExporterType = 'file' | 'otlp' | 'console';

export interface TelemetrySettings {
  /** Master switch for OpenTelemetry tracing. Off by default. */
  enabled: boolean;
  /** Attach prompt/response/tool-argument text to spans. Off by default. */
  captureContent: boolean;
  /** Where finished spans go. */
  exporter: OtelExporterType;
  /** Override path for the `file` exporter. Empty → default traces.jsonl. */
  outfile: string;
  /** OTLP/HTTP endpoint, used only when exporter === 'otlp'. */
  otlpEndpoint: string;
  /** Display name for shared dashboards, e.g. `alice` (→ `user.name`). */
  userName: string;
  /** Team/cohort id (→ `team.id`). */
  teamId: string;
  /** Advanced: extra `OTEL_RESOURCE_ATTRIBUTES`-style `k=v,k=v` attributes. */
  resourceAttributes: string;
}

export interface UserPreferences {
  name?: string;
  /** Free-text location, e.g. "Hanoi, Vietnam". */
  location?: string;
  /** ISO 639-1 language code (e.g. 'en', 'ja'). */
  language?: string;
  notes?: string;
  /** Whether to include the Co-Authored-By trailer in commit messages. */
  includeCoAuthoredBy?: boolean;
}

export interface StoredSubagentTranscript {
  execId: string;
  agentSlug: string;
  agentName?: string;
  phase?: 'spawning' | 'running' | 'finalizing' | 'done' | 'error';
  detail?: string;
  startedAt: number;
  updatedAt: number;
  parts: StoredMessagePart[];
  isStreaming: boolean;
  stopReason?: string;
  usage?: AgentUsage;
  latestCallUsage?: AgentUsage;
  error?: string;
  errorInfo?: AgentError;
}

export type StoredMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string; collapsed?: boolean; outputTokens?: number }
  | {
      kind: 'tool';
      toolUseId: string;
      name: string;
      input?: unknown;
      partialInputJson?: string;
      result?: { content: string; isError?: boolean };
      status: 'running' | 'done' | 'error';
      durationMs?: number;
      subagent?: StoredSubagentTranscript;
      contextDelta?: number;
      contextDeltaGroupSize?: number;
    };

export interface StoredMessage {
  id: string;
  role: ChatRole;
  content: string;
  parts?: StoredMessagePart[];
  model?: string;
  /** Legacy: free-form error string. New errors live on `errorInfo`. */
  error?: string;
  /** Structured error written by `useChat` on terminal error events. */
  errorInfo?: AgentError;
  stopReason?: string;
  /** Token counts from the SDK's `result` message for this turn. */
  usage?: AgentUsage;
  /**
   * Per-call usage from the latest API round inside the turn. Distinct from
   * `usage` (the turn's aggregate across all rounds), which can exceed the
   * context window on tool-heavy turns. Consumers that need "how full is
   * context right now" should prefer this field over `usage`.
   */
  latestCallUsage?: AgentUsage;
  /** Fixed-context breakdown captured at the start of this turn. */
  contextBreakdown?: ContextBreakdown;
  /** Total wall-clock duration of the turn in milliseconds. */
  durationMs?: number;
  /**
   * Origin tag for messages submitted from a non-chat surface (e.g.
   * `'add-skill'` from the New Skill dialog). The renderer uses this to
   * show a small contextual chip above the user bubble.
   */
  intentTag?: string;
  createdAt: number;
  /** User-message attachments (images / PDFs / text files). */
  attachments?: StoredAttachment[];
  /**
   * If set, this isn't a normal user/assistant message but a marker line
   * inserted between turns (e.g. compaction boundary). Renderers branch
   * on this BEFORE role and render as a divider.
   */
  markerKind?: 'compaction';
  /** Populated for `markerKind === 'compaction'`. */
  compactionMeta?: CompactionMeta;
}

export interface CompactionMeta {
  status?: 'success' | 'failed';
  trigger: 'manual' | 'auto' | 'threshold' | 'overflow';
  preTokens?: number;
  postTokens?: number;
  durationMs?: number;
  summary?: string;
  readFiles?: string[];
  modifiedFiles?: string[];
  errorMessage?: string;
}

export interface SessionUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface SessionMeta {
  id: string;
  title: string;
  workingDirectory?: string;
  runtimeSessionId?: string;
  archived: boolean;
  createdAt: number;
  lastMessageAt: number;
  usage?: SessionUsage;
  permissionMode?: PermissionMode;
  /** Per-session autonomy level (0-100) for intelligent collaboration. Default 50. */
  autonomyLevel?: number;
  projectId?: string | null;
  connectionSlug?: string;
  model?: string;
  /** File explorer state (expanded folder paths). */
  fileExplorer?: {
    expandedPaths: string[];
  };
  /**
   * Scoped asset slugs pinned to this session.
   * Format: 'user:<slug>' | 'project:<slug>'
   */
  pinnedAssets?: string[];
  /** Per-session thinking-level override. Falls back to AiSettings.defaultThinking. */
  thinkingLevel?: ThinkingLevel;
}

export interface BranchSessionResult {
  meta: SessionMeta;
  /** Non-fatal problems the user should know about (e.g. files not copied). */
  warnings: string[];
}

export interface SharedExportResult {
  /** Public short URL (anyone with the link can read it). */
  url: string;
  namespace: string;
  id: string;
  /** Secret token needed to revoke the link before it expires. */
  ownerToken: string;
  /** ISO timestamp when the host auto-deletes the page. */
  expiresAt: string;
  ttlDays: number;
}

export interface Project {
  id: string;
  name: string;
  /** Absolute root path used to auto-assign new sessions whose cwd lives under it. */
  rootPath: string;
  color?: string;
  defaultPermissionMode?: PermissionMode;
  /** Sessions in this project default to this connection slug; falls back to global default if missing. */
  defaultConnectionSlug?: string;
  /** Override of the global default autonomy level (0-100). */
  defaultAutonomyLevel?: number;
  /** Override of the global default model. */
  defaultModel?: string;
  /** Override the global Co-Authored-By trailer preference. Undefined means inherit global. */
  includeCoAuthoredBy?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectInput {
  name: string;
  rootPath: string;
  color?: string;
  defaultPermissionMode?: PermissionMode;
  defaultConnectionSlug?: string;
  defaultAutonomyLevel?: number;
  defaultModel?: string;
  includeCoAuthoredBy?: boolean;
}

export type SessionFileNode =
  | { kind: 'file'; name: string; path: string; size: number }
  | { kind: 'dir'; name: string; path: string; children: SessionFileNode[] };

/* ---------- File search (mention picker) ---------- */

export interface FileSearchEntry {
  type: 'file' | 'directory';
  name: string;
  /** Path relative to the search root. Goes into `[file:…]` mentions. */
  relativePath: string;
  absolutePath: string;
  mtimeMs: number;
}

/* ---------- File tree (file explorer panel) ---------- */

export interface FileTreeNode {
  type: 'file' | 'directory';
  name: string;
  /** Path relative to the root directory */
  relativePath: string;
  /** Absolute path on disk */
  absolutePath: string;
  /** File size in bytes (files only) */
  size?: number;
  /** Last modified timestamp (for sorting) */
  mtimeMs: number;
  /** Children array for directories, null for files */
  children: FileTreeNode[] | null;
}

/** Result of a `files.stat` probe — used to decide how a clicked reference opens. */
export type FileStatResult =
  | { kind: 'file'; absolutePath: string; size: number }
  | { kind: 'dir'; absolutePath: string }
  | { kind: 'unavailable' };

/* ---------- Content grep (Search Everywhere) ---------- */

export interface ContentMatchEntry {
  relativePath: string;
  absolutePath: string;
  /** 1-based line number of the match. */
  lineNumber: number;
  /** Full source line with trailing newline stripped. */
  lineContent: string;
  /** Character offset of match start within `lineContent`. */
  matchStart: number;
  /** Character offset of match end (exclusive) within `lineContent`. */
  matchEnd: number;
}

/* ---------- Skills ---------- */

export interface SkillMetadata {
  name: string;
  description: string;
  globs?: string[];
  alwaysAllow?: string[];
  icon?: string;
}

export type SkillSource = 'user' | 'project';

export interface LoadedSkill {
  slug: string;
  metadata: SkillMetadata;
  /** SKILL.md body (without frontmatter). */
  content: string;
  /** Absolute path of any local icon file, e.g. `<dir>/icon.png`. */
  iconPath?: string;
  /** Absolute path of the skill directory. */
  path: string;
  /** Tier the skill was loaded from. Single tier today. */
  source: SkillSource;
}

export type SkillFileNode =
  | { kind: 'file'; name: string; path: string; size: number }
  | { kind: 'dir'; name: string; path: string; children: SkillFileNode[] };

/* ---------- Agents ---------- */

export interface AgentMetadata {
  name: string;
  description: string;
  model?: string;
  tools?: string[];
  permissionMode?: 'plan' | 'auto';
  effort?: 'low' | 'medium' | 'high';
  icon?: string;
}

export interface LoadedAgent {
  slug: string;
  metadata: AgentMetadata;
  content: string;
  iconPath?: string;
  path: string;
  /** Tier the agent was loaded from. */
  source: 'user' | 'project';
}

export type AgentFileNode =
  | { kind: 'file'; name: string; path: string; size: number }
  | { kind: 'dir'; name: string; path: string; children: AgentFileNode[] };

/* ---------- Extensions ---------- */

export interface ExtensionGuideFrontmatter {
  name?: string;
  description?: string;
  icon?: string;
}

export interface SecretRef {
  secret: string;
}

export interface InputRef {
  input: string;
}

export type EnvValue = string | SecretRef | InputRef;

export interface SetupFieldMeta {
  label: string;
  hint?: string;
  placeholder?: string;
}

export interface ExtensionSetup {
  fields?: Record<string, SetupFieldMeta>;
}

export interface SetupField {
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  secret: boolean;
  isSet: boolean;
  /** Present only for non-secret fields. */
  value?: string;
}

export interface ExtensionSetupStatus {
  fields: SetupField[];
  /** Env vars whose literal value is still a to-do the user can't fill in the form. */
  unresolvedLiterals: string[];
  /** Secrets stored for this extension that its config no longer declares. */
  orphanSecrets: string[];
}

export interface ExtensionSetupSnapshot extends ExtensionSetupStatus {
  encryptionAvailable: boolean;
  hasConsent: boolean;
}

export type McpTestResult = { ok: true; toolCount: number } | { ok: false; error: string };

export interface McpExtensionStatus {
  slug: string;
  ok: boolean;
  reason?: 'missing-setup' | 'no-consent' | 'connect-failed' | 'unsupported-transport';
  toolCount?: number;
  error?: string;
  missing?: string[];
}

export type McpExposure = 'codemode' | 'deferred' | 'direct' | 'hidden';

export type McpConfig =
  | {
      transport: 'stdio';
      command: string;
      args?: string[];
      envFromBinding?: boolean;
      description?: string;
      exposure?: McpExposure;
      toolExposure?: Record<string, McpExposure>;
    }
  | {
      transport: 'http' | 'sse';
      url: string;
      headers?: Record<string, string>;
      description?: string;
      exposure?: McpExposure;
      toolExposure?: Record<string, McpExposure>;
      auth?: { provider: string };
    };

export interface ExtensionPermissions {
  blockedTools?: string[];
  writeAccess?: boolean;
  networkHosts?: string[];
  commandPrefixes?: string[];
}

export interface ExtensionProvenance {
  createdBy: 'agent' | 'user';
  createdAt?: string;
  sources?: Array<{ url: string; fetchedAt: string; note?: string }>;
}

export interface ExtensionConfig {
  schemaVersion: 1;
  slug: string;
  name: string;
  description: string;
  version?: string;
  icon?: string;
  tags?: string[];
  env?: Record<string, EnvValue>;
  setup?: ExtensionSetup;
  mcp?: McpConfig;
  permissions?: ExtensionPermissions;
  provenance?: ExtensionProvenance;
}

export type ExtensionVariant = 'guide-only' | 'cli-bound' | 'mcp-backed';
export type ExtensionScope = 'user' | 'project';

export interface LoadedExtension {
  slug: string;
  scope: ExtensionScope;
  path: string;
  config: ExtensionConfig;
  guideFrontmatter: ExtensionGuideFrontmatter;
  guideBody: string;
  iconPath?: string;
  variant: ExtensionVariant;
  guidePath: string;
}

export type ExtensionFileNode =
  | { kind: 'file'; name: string; path: string; size: number }
  | { kind: 'dir'; name: string; path: string; children: ExtensionFileNode[] };

export type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';

export interface UpdateInfo {
  state: UpdateState;
  currentVersion: string;
  latestVersion: string | null;
  progress: number;
  error?: string;
}

/* ---------- Git diff review ---------- */

export type GitFileStatus = 'M' | 'A' | 'D' | 'R' | '?' | 'U';
export type MergeOperationType = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'none';

export interface GitFileEntry {
  absolutePath: string;
  relativePath: string;
  status: GitFileStatus;
  repoRoot: string;
}

export interface GitRepo {
  root: string;
  files: GitFileEntry[];
}

export interface GitStatusResult {
  repos: GitRepo[];
  error?: string;
}

export interface GitFileDiff {
  original: string;
  modified: string;
  language: string;
}

export interface MergeState {
  type: MergeOperationType;
  headLabel: string | null;
  incomingLabel: string | null;
  mergeMessage: string | null;
  conflictCount: number;
  rebaseProgress?: {
    current: number;
    total: number;
    commitMessage: string | null;
  };
}

export interface ConflictContent {
  base: string;
  ours: string;
  theirs: string;
  working: string;
  language: string;
}

export interface GitOperationResult {
  ok: boolean;
  error?: string;
  allResolved?: boolean;
}

export interface GitCommitFile {
  relativePath: string;
  absolutePath: string;
  status: string;
  content?: string;
}

export type GitCommitFailurePhase = 'preflight' | 'staging' | 'commit' | 'index-reconcile';

export type GitCommitFailureKind =
  | 'rejected'
  | 'timeout'
  | 'git-config'
  | 'nothing-to-commit'
  | 'unmerged-index'
  | 'cancelled'
  | 'output-too-large'
  | 'execution';

export interface GitCommitDiagnostics {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  outputTooLarge: boolean;
}

export interface GitCommitSuccess {
  ok: true;
  repoRoot: string;
  commitHash: string;
  workingTreeChanged: boolean;
}

export interface GitCommitFailure {
  ok: false;
  repoRoot: string;
  phase: GitCommitFailurePhase;
  kind: GitCommitFailureKind;
  summary: string;
  diagnostics: GitCommitDiagnostics;
  workingTreeChanged: boolean;
  commitCreated: boolean;
}

export type GitCommitResult = GitCommitSuccess | GitCommitFailure;
export type GitCommitPreflightResult = { ok: true; repoRoot: string } | GitCommitFailure;

export interface GitCommitRequest {
  repoRoot: string;
  files: GitCommitFile[];
  message: string;
  amend?: boolean;
  skipHooks?: boolean;
  operationId?: string;
}

export interface TerminalTabInfo {
  tabId: string;
  title: string;
  cwd: string;
  shell: string;
  pid: number;
  alive: boolean;
  exitCode?: number;
}

export interface BrowserPaneState {
  sessionId: string;
  open: boolean;
  url: string;
  title: string;
  agentControl: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  /** What the agent is doing right now, in plain words; null when idle. */
  activity: string | null;
  /** The page lives in its own window instead of the side panel. */
  poppedOut: boolean;
}

/** A shortcut pressed inside a browser page, to replay in the app. */
export interface BrowserForwardedKey {
  key: string;
  code: string;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  control: boolean;
}

/** Where the renderer wants the active chat's browser page drawn (DIPs). */
export interface BrowserSurface {
  sessionId: string | null;
  bounds: { x: number; y: number; width: number; height: number };
  visible: boolean;
  frozen: boolean;
}

export interface AppApi {
  update: {
    getInfo: () => Promise<UpdateInfo>;
    check: () => Promise<UpdateInfo>;
    download: () => Promise<UpdateInfo>;
    install: () => Promise<void>;
    onInfo: (cb: (info: UpdateInfo) => void) => () => void;
  };
  app: {
    getVersion: () => Promise<string>;
    openExternal: (url: string) => Promise<void>;
    getKeepAwake: () => Promise<boolean>;
    setKeepAwake: (enabled: boolean) => Promise<boolean>;
    setAgentActive: (active: boolean) => Promise<void>;
    notify: (title: string, body?: string) => Promise<boolean>;
  };
  logs: {
    /** Forward a renderer log line to the on-disk main log (fire-and-forget). */
    write: (record: { level: string; scope: string; parts: string[] }) => void;
    /** Reveal the active log file in the OS file manager. */
    reveal: () => Promise<void>;
    /** Read the tail of the log file (current + previous rotation) as text. */
    read: () => Promise<string>;
  };
  copilotOAuth: {
    /**
     * Start the device flow. Resolves once the user has authorized on
     * github.com and the Pi SDK has exchanged tokens.
     */
    start: () => Promise<{
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
    }>;
    cancel: () => Promise<void>;
    /** Subscribe to the device-code event so the UI can render it. */
    onDeviceCode: (cb: (u: { userCode: string; verificationUri: string }) => void) => () => void;
  };
  chatgptOAuth: {
    /**
     * Start the PKCE browser-redirect flow.
     */
    start: () => Promise<{
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
    }>;
    cancel: () => Promise<void>;
    onBrowserOpen: (cb: (url: string) => void) => () => void;
  };
  chatgpt: {
    /** Pi SDK static model registry for openai-codex — no network call. */
    getModels: () => Promise<ModelDef[]>;
    /**
     * Fetch Codex rate-limit usage (rolling windows, not a monthly
     * entitlement) for a ChatGPT OAuth connection. Uses a freshly-resolved
     * (auto-refreshed) access token.
     */
    fetchQuota: (args: { connectionSlug: string }) => Promise<RollingQuota | { error: string }>;
  };
  claudeOAuth: {
    /**
     * Start the Claude Pro/Max PKCE browser-redirect flow (claude.ai).
     */
    start: () => Promise<{
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
    }>;
    cancel: () => Promise<void>;
    onBrowserOpen: (cb: (url: string) => void) => () => void;
  };
  claude: {
    /** Pi SDK static model registry for anthropic — no network call. */
    getModels: () => Promise<ModelDef[]>;
    /**
     * Fetch plan usage (5h session + weekly windows) for a Claude
     * subscription connection, via the endpoint Claude Code's /usage reads.
     */
    fetchQuota: (args: { connectionSlug: string }) => Promise<RollingQuota | { error: string }>;
  };
  copilot: {
    /**
     * Fetch the live, tier-filtered Copilot model list. Pass either a
     * fresh `refreshToken` (during setup, before save) or a
     * `connectionSlug` (after save).
     */
    fetchModels: (args: {
      refreshToken?: string;
      connectionSlug?: string;
    }) => Promise<{ models: ModelDef[] } | { error: string }>;
    /**
     * Fetch the current-month premium-request quota snapshot.
     * Uses the stored GitHub OAuth token — not the Copilot API token.
     * Returns { error } when the token lacks billing permissions.
     */
    fetchQuota: (args: { connectionSlug: string }) => Promise<CopilotQuota | { error: string }>;
  };
  chat: {
    send: (req: ChatSendRequest) => Promise<void>;
    abort: (id: string) => Promise<void>;
    /** Inject a user message into an in-flight turn. */
    steer: (
      turnId: string,
      message: string,
      attachments?: StoredAttachment[],
    ) => Promise<{ ok: boolean; reason?: string }>;
    /** Manually triggers compaction outside a turn. */
    manualCompact: (args: {
      turnId: string;
      sessionId: string;
      connectionSlug: string;
      customInstructions?: string;
    }) => Promise<void>;
    onEvent: (cb: (event: ChatStreamEvent) => void) => () => void;
    onCollaborationRequest: (cb: (req: EngagementRequest) => void) => () => void;
    respondCollaboration: (response: EngagementResponse) => Promise<void>;
    generateTitle: (args: {
      connectionSlug: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      model?: string;
      sessionId?: string;
      cwd?: string;
    }) => Promise<string | null>;
  };
  planning: {
    getActivePlan: (sessionId: string) => Promise<Plan | null>;
    cancelPlan: (sessionId: string) => Promise<void>;
    approvePhase: (sessionId: string, phaseId: string, notes?: string) => Promise<void>;
    denyPhase: (sessionId: string, phaseId: string, reason?: string) => Promise<void>;
    retryPhase: (sessionId: string, phaseId: string) => Promise<void>;
    skipPhase: (sessionId: string, phaseId: string) => Promise<void>;
    onPlanCreated: (cb: (sessionId: string, plan: Plan) => void) => () => void;
    onPlanUpdated: (cb: (sessionId: string, plan: Plan) => void) => () => void;
    onPhaseUpdated: (cb: (sessionId: string, planId: string, phase: Phase) => void) => () => void;
    onPlanRevised: (
      cb: (sessionId: string, plan: Plan, revision: PlanRevision) => void,
    ) => () => void;
    onPlanCompleted: (cb: (sessionId: string, planId: string) => void) => () => void;
    onPlanCancelled: (cb: (sessionId: string, planId: string) => void) => () => void;
    onPlanError: (
      cb: (sessionId: string, planId: string, error: string, phaseId?: string) => void,
    ) => () => void;
    onApprovalRequired: (
      cb: (sessionId: string, planId: string, phase: Phase) => void,
    ) => () => void;
    onPermissionModeChanged: (cb: (sessionId: string, mode: PermissionMode) => void) => () => void;
  };
  connections: {
    list: () => Promise<ConnectionMeta[]>;
    getDefaultSlug: () => Promise<string | undefined>;
    setDefaultSlug: (slug: string | null) => Promise<void>;
    save: (meta: ConnectionMeta, credential: Credential) => Promise<void>;
    delete: (slug: string) => Promise<void>;
    rename: (slug: string, name: string) => Promise<void>;
    reorder: (slugs: string[]) => Promise<void>;
    setDefaultModel: (slug: string, modelId: string) => Promise<boolean>;
    getCredential: (slug: string) => Promise<Credential | null>;
    isEncryptionAvailable: () => Promise<boolean>;
    test: (slug: string) => Promise<{ ok: true } | { ok: false; error: AgentError }>;
    signInWithCodeMie: (args: { baseUrl: string }) => Promise<{
      cookies: Record<string, string>;
      expiresAt?: number;
      models: ModelDef[];
      projects: string[];
      integrations: Record<string, Array<{ id: string; alias: string }>>;
    }>;
    fetchCodeMieBudget: (args: {
      connectionSlug: string;
    }) => Promise<CodeMieBudget | { error: string }>;
    listRemoteModels: (args: {
      baseUrl: string;
      apiKey?: string;
      modelInPath?: boolean;
    }) => Promise<{ ids: string[] } | { error: string }>;
    /** Force-refresh a connection's model catalog. */
    refreshModels: (
      slug: string,
    ) => Promise<
      | { ok: true; changed: boolean; models: ModelDef[]; fetchedAt: number }
      | { ok: false; reason: 'unsupported' | 'error'; error?: string }
    >;
    /** Subscribe to background/manual model-cache updates. */
    onChanged: (cb: () => void) => () => void;
  };
  settings: {
    get: () => Promise<AiSettings>;
    save: (settings: AiSettings) => Promise<void>;
    pushRecentFolder: (folder: string) => Promise<AiSettings>;
    removeRecentFolder: (folder: string) => Promise<AiSettings>;
  };
  telemetry: {
    get: () => Promise<TelemetrySettings>;
    save: (settings: TelemetrySettings) => Promise<void>;
    tracesPath: () => Promise<string>;
    reveal: () => Promise<void>;
  };
  preferences: {
    get: () => Promise<UserPreferences>;
    save: (prefs: UserPreferences) => Promise<void>;
  };
  sessions: {
    list: () => Promise<SessionMeta[]>;
    load: (id: string) => Promise<{ meta: SessionMeta; messages: StoredMessage[] } | null>;
    create: (opts?: {
      workingDirectory?: string;
      projectId?: string | null;
    }) => Promise<SessionMeta>;
    setProject: (id: string, projectId: string | null) => Promise<SessionMeta>;
    appendMessage: (id: string, msg: StoredMessage) => Promise<void>;
    replaceLastMessage: (id: string, msg: StoredMessage) => Promise<void>;
    rewriteMessages: (id: string, messages: StoredMessage[]) => Promise<void>;
    updateMeta: (
      id: string,
      patch: Partial<Omit<SessionMeta, 'id' | 'createdAt'>>,
    ) => Promise<SessionMeta>;
    truncateFrom: (id: string, firstDroppedId: string) => Promise<number>;
    delete: (id: string) => Promise<void>;
    branch: (
      parentId: string,
      upToMessageId: string,
      options?: { withContext?: boolean },
    ) => Promise<BranchSessionResult | null>;
    revealInFolder: (id: string) => Promise<void>;
    listFiles: (id: string) => Promise<SessionFileNode[]>;
    revealFile: (absPath: string) => Promise<void>;
    saveExport: (html: string, suggestedName: string) => Promise<string | null>;
    shareExport: (
      html: string,
      filename: string,
      ttlDays?: number,
      backend?: 'brewpage' | 'meethtml',
    ) => Promise<SharedExportResult>;
    revokeExport: (namespace: string, id: string, ownerToken: string) => Promise<void>;
  };
  projects: {
    list: () => Promise<Project[]>;
    create: (input: ProjectInput) => Promise<Project>;
    reorder: (ids: string[]) => Promise<void>;
    update: (
      id: string,
      patch: Partial<Omit<Project, 'id' | 'createdAt'>>,
    ) => Promise<Project | null>;
    delete: (id: string) => Promise<{ ok: boolean; sessionsCleared: number }>;
  };
  fs: {
    pickDirectory: () => Promise<string | null>;
    pickFile: (opts?: { defaultPath?: string; title?: string }) => Promise<string | null>;
    /** Read a file's text content. Returns null if file is missing, binary, or >2 MB. */
    readFile: (absolutePath: string) => Promise<string | null>;
    /** Read a file as base64. Returns null if missing or >20 MB. Used for image previews. */
    readFileBase64: (absolutePath: string) => Promise<string | null>;
  };
  files: {
    /** BFS file/folder search rooted at `root`, respecting `.gitignore`. */
    search: (args: { root: string; query: string; limit?: number }) => Promise<FileSearchEntry[]>;
    /** Full-text / regex content search rooted at `root`, respecting `.gitignore`. */
    grep: (args: {
      root: string;
      query: string;
      useRegex?: boolean;
      caseSensitive?: boolean;
      limit?: number;
    }) => Promise<ContentMatchEntry[]>;
    /** List immediate children of a directory (non-recursive) with gitignore filtering. */
    listDirectory: (args: {
      path: string;
      root: string;
      includeHidden?: boolean;
    }) => Promise<FileTreeNode[]>;
    /** Recursively build a full file tree (for initial load, use with caution on large directories). */
    buildFileTree: (args: {
      path: string;
      root: string;
      includeHidden?: boolean;
      maxDepth?: number;
    }) => Promise<FileTreeNode[]>;
    /** Existence/type probe confined to allowed roots — used to decide how a clicked reference opens. */
    stat: (absolutePath: string) => Promise<FileStatResult>;
  };
  authoring: {
    getGlobalWorkspace: () => Promise<string>;
  };
  skills: {
    /** Absolute path of the on-disk skills directory (under userData). */
    getDir: () => Promise<string>;
    /** Project-tier skills directory: <cwd>/.minimalist-agent/skills/ */
    getProjectDir: (cwd: string) => Promise<string>;
    /** Path of the bundled skill-format reference doc (markdown). */
    getReferenceDocPath: () => Promise<string>;
    /** All installed skills. */
    list: () => Promise<LoadedSkill[]>;
    /** O(1) lookup by slug. */
    get: (slug: string) => Promise<LoadedSkill | null>;
    /** Recursive directory listing for the skill info page file tree. */
    listFiles: (dirPath: string) => Promise<SkillFileNode[]>;
    /** Delete the skill directory (absolute path). */
    delete: (dirPath: string) => Promise<boolean>;
    /** Drop the loader cache (call after edits in an external editor). */
    invalidateCache: () => Promise<void>;
    /** OS-default open (e.g. VS Code if associated). */
    openInEditor: (dirPath: string) => Promise<string>;
    /** Reveal the directory in Finder/Explorer. */
    revealInFinder: (dirPath: string) => Promise<void>;
    /** Validate SKILL.md schema + body. Returns formatted text report. */
    validate: (dirPath: string, slug: string) => Promise<{ ok: boolean; report: string }>;
  };
  agents: {
    getDir: () => Promise<string>;
    /** Project-tier agents directory: <cwd>/.minimalist-agent/agents/ */
    getProjectDir: (cwd: string) => Promise<string>;
    list: () => Promise<LoadedAgent[]>;
    get: (slug: string) => Promise<LoadedAgent | null>;
    listFiles: (dirPath: string) => Promise<AgentFileNode[]>;
    delete: (slug: string) => Promise<boolean>;
    invalidateCache: () => Promise<void>;
    openInEditor: (dirPath: string) => Promise<string>;
    revealInFinder: (dirPath: string) => Promise<void>;
    validate: (dirPath: string, slug: string) => Promise<{ ok: boolean; report: string }>;
  };
  context: {
    /** List all available skills + agents + extensions merged from project + user tiers. */
    listAvailable: (
      cwd?: string,
      invalidate?: boolean,
    ) => Promise<{ skills: LoadedSkill[]; agents: LoadedAgent[]; extensions: LoadedExtension[] }>;
    /** Pin a scoped asset to a session. scopedSlug: 'user:<slug>' | 'project:<slug>' */
    pin: (sessionId: string, scopedSlug: string) => Promise<unknown>;
    /** Unpin a scoped asset from a session. */
    unpin: (sessionId: string, scopedSlug: string) => Promise<unknown>;
    /** Estimate total token cost for an array of pinned asset slugs. */
    estimateTokens: (pinnedAssets: string[], cwd?: string) => Promise<number>;
    /** Check whether a CWD has project-local .minimalist-agent/ assets. */
    hasProjectAssets: (cwd: string) => Promise<boolean>;
  };
  extensions: {
    getDir: () => Promise<string>;
    /** Project-tier extensions directory: <cwd>/.minimalist-agent/extensions/ */
    getProjectDir: (cwd: string) => Promise<string>;
    getReferenceDocPath: () => Promise<string>;
    list: (cwd?: string) => Promise<LoadedExtension[]>;
    get: (slug: string) => Promise<LoadedExtension | null>;
    listFiles: (dirPath: string) => Promise<ExtensionFileNode[]>;
    delete: (dirPath: string) => Promise<boolean>;
    invalidateCache: () => Promise<void>;
    openInEditor: (dirPath: string) => Promise<string>;
    revealInFinder: (dirPath: string) => Promise<void>;
    validate: (dirPath: string, slug: string) => Promise<{ ok: boolean; report: string }>;

    /** Setup/consent/test calls take the extension's folder path so either tier resolves. */
    setupStatus: (extensionPath: string) => Promise<ExtensionSetupSnapshot | null>;
    setSecret: (extensionPath: string, keyName: string, value: string) => Promise<void>;
    deleteSecret: (extensionPath: string, keyName: string) => Promise<void>;
    setInput: (extensionPath: string, key: string, value: string) => Promise<void>;
    deleteInput: (extensionPath: string, key: string) => Promise<void>;

    grantConsent: (extensionPath: string) => Promise<void>;
    revokeConsent: (extensionPath: string) => Promise<void>;

    mcpStatus: () => Promise<McpExtensionStatus[]>;
    testMcp: (extensionPath: string) => Promise<McpTestResult>;
    onMcpStatus: (cb: () => void) => () => void;
  };
  attachments: {
    pickFiles: () => Promise<PickedAttachments>;
    /** Read a single absolute path (drag-drop / pasted file URI) into a draft. */
    readPath: (path: string) => Promise<DraftAttachment | null>;
    /** Persist a draft into the session's attachments dir. */
    store: (sessionId: string, draft: DraftAttachment) => Promise<StoredAttachment>;
    /** Read a stored attachment back as base64 (for re-rendering on reload). */
    readAsBase64: (storedPath: string) => Promise<string | null>;
    /** Reveal in OS file manager. */
    reveal: (storedPath: string) => Promise<void>;
  };
  git: {
    /**
     * Discover all git repos under `cwd` and return their changed files
     * (`git status --porcelain`). Supports multi-repo workspaces.
     */
    status: (cwd: string) => Promise<GitStatusResult>;
    /** Get the two text strings (original vs modified) for Monaco DiffEditor. */
    diff: (args: {
      repoRoot: string;
      relativePath: string;
      absolutePath: string;
      status: string;
    }) => Promise<GitFileDiff>;
    /** Stage specific files (with optional line-level custom content) and commit. */
    preflightCommit: (repoRoot: string) => Promise<GitCommitPreflightResult>;
    commitFiles: (args: GitCommitRequest) => Promise<GitCommitResult>;
    cancelCommit: (operationId: string) => Promise<void>;
    lastCommitMessage: (repoRoot: string) => Promise<string | null>;
    branchName: (repoRoot: string) => Promise<string | null>;
    lastCommitFiles: (repoRoot: string) => Promise<string | null>;
    /** Read-only diff of a single file as it changed in HEAD (the commit being amended). */
    lastCommitFileDiff: (args: {
      repoRoot: string;
      relativePath: string;
      oldPath?: string;
      status: string;
    }) => Promise<GitFileDiff>;
    lastCommitDiff: (repoRoot: string) => Promise<string | null>;
    generateCommitMessage: (args: {
      connectionSlug: string;
      model?: string;
      diffContext: string;
      userContext?: string;
      sessionId?: string;
      cwd?: string;
    }) => Promise<string | null>;
    /** Detect MERGE / REBASE / CHERRY_PICK state for a repo root. */
    mergeState: (repoRoot: string) => Promise<MergeState>;
    /** Fetch three-way content (base / ours / theirs / working) for a conflicted file. */
    conflictContent: (args: {
      repoRoot: string;
      relativePath: string;
      absolutePath: string;
    }) => Promise<ConflictContent>;
    /** Write resolved content to disk and run `git add` to mark conflict resolved. */
    resolveConflict: (args: {
      repoRoot: string;
      relativePath: string;
      absolutePath: string;
      content: string;
    }) => Promise<GitOperationResult>;
    /** Abort the current merge / rebase / cherry-pick operation. */
    abortOperation: (args: { repoRoot: string; type: string }) => Promise<GitOperationResult>;
    /** Complete the merge / cherry-pick / revert after all conflicts are resolved. */
    continueMerge: (args: {
      repoRoot: string;
      message: string;
      type: string;
    }) => Promise<GitOperationResult>;
  };
  terminal: {
    resolveShell: () => Promise<string>;
    create: (opts: { cwd: string; shell?: string }) => Promise<TerminalTabInfo>;
    write: (tabId: string, data: string) => Promise<void>;
    resize: (tabId: string, cols: number, rows: number) => Promise<void>;
    getScrollback: (tabId: string) => Promise<string | null>;
    listTabs: () => Promise<TerminalTabInfo[]>;
    kill: (tabId: string) => Promise<void>;
    listShells: () => Promise<string[]>;
    /** Returns an unsubscribe function. */
    onData: (cb: (tabId: string, data: string) => void) => () => void;
    /** Returns an unsubscribe function. */
    onExit: (cb: (tabId: string, exitCode: number) => void) => () => void;
    /** Returns an unsubscribe function. */
    onTitleChange: (cb: (tabId: string, title: string) => void) => () => void;
  };
  claudeSync: {
    /** Changes nothing; `choices` override each item's default for this preview. */
    preview: (includeSecrets: boolean, choices?: ClaudeSyncChoices) => Promise<ClaudeSyncPlan>;
    run: (includeSecrets: boolean, choices: ClaudeSyncChoices) => Promise<ClaudeSyncResult>;
    diff: (groupId: string, key: string) => Promise<ClaudeSyncDiff | null>;
    /** Reverts the last sync on both sides, as far as it can. */
    undo: () => Promise<ClaudeSyncResult>;
    /** Items changed in Claude since the last sync that need a decision. */
    pending: () => Promise<number>;
    onPendingChanged: (cb: (pending: number) => void) => () => void;
    /** Pick a folder and scan three levels down for MA project assets; found folders are remembered. */
    addFolder: () => Promise<{ added: string[] } | null>;
  };
  browser: {
    getState: (sessionId: string) => Promise<BrowserPaneState>;
    /** Dock/move/detach the active chat's page. Fire-and-forget. */
    setSurface: (surface: BrowserSurface) => void;
    /** JPEG data URL of the current page, or null if it has none. */
    freezeImage: (sessionId: string) => Promise<string | null>;
    /** User opens this chat's browser (blank page). */
    open: (sessionId: string) => Promise<BrowserPaneState>;
    /** Address-field navigation; rejects input that isn't an http(s) address. */
    navigate: (sessionId: string, input: string) => Promise<BrowserPaneState>;
    history: (sessionId: string, action: 'back' | 'forward' | 'reload' | 'stop') => Promise<void>;
    /** User takes over from the agent. */
    release: (sessionId: string) => Promise<BrowserPaneState>;
    handToAgent: (sessionId: string) => Promise<BrowserPaneState>;
    /** Move the live page into its own window; closing that window docks it back. */
    popOut: (sessionId: string) => Promise<BrowserPaneState>;
    dock: (sessionId: string) => Promise<BrowserPaneState>;
    openDevTools: (sessionId: string) => Promise<void>;
    close: (sessionId: string) => Promise<BrowserPaneState>;
    /** App shortcuts pressed while a page had focus. Returns an unsubscribe function. */
    onForwardedKey: (cb: (key: BrowserForwardedKey) => void) => () => void;
    /** Returns an unsubscribe function. */
    onStateChanged: (cb: (state: BrowserPaneState) => void) => () => void;
  };
  voice: {
    getModelStatus: () => Promise<'ready' | 'not-downloaded'>;
    downloadModel: () => Promise<'ready' | 'not-downloaded'>;
    startSession: (token: string) => Promise<void>;
    pushChunk: (token: string, samples: Float32Array) => Promise<string[]>;
    endSession: (token: string) => Promise<string[]>;
    /** Returns an unsubscribe function. */
    onDownloadProgress: (
      cb: (progress: { downloadedBytes: number; totalBytes: number | null }) => void,
    ) => () => void;
  };
}

/** Synchronous environment values exposed by the preload bridge. */
export interface AppEnv {
  /** Absolute path of the user's home directory. */
  homedir: string;
}
