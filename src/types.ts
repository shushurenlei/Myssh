export type EncodingPreference = "auto" | "utf8" | "gbk";
export type EffectiveEncoding = "utf8" | "gbk";

export interface SshHostConfig {
  host: string;
  aliases: string[];
  hostName: string;
  user: string;
  port: number;
  identityFile?: string | null;
  proxyJump?: string | null;
  fromSshConfig: boolean;
  displayName?: string | null;
  group: string;
  notes: string;
  encoding: EncodingPreference;
  favorite: boolean;
  lastConnected?: string | null;
}

export interface HostMetadata {
  displayName?: string | null;
  group?: string | null;
  notes?: string | null;
  encoding?: EncodingPreference | null;
  favorite?: boolean | null;
  lastConnected?: string | null;
  user?: string | null;
  identityFile?: string | null;
}

export interface CustomHostEntry {
  host: string;
  hostName: string;
  user: string;
  port: number;
  identityFile?: string | null;
  proxyJump?: string | null;
}

export interface CommandSnippet {
  id: string;
  title: string;
  category: string;
  command: string;
  description: string;
}

export interface SshPublicKeyInfo {
  name: string;
  path: string;
  keyType: string;
  publicKey: string;
}

export interface RemoteFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  permissions: string;
  modified: string;
}

export interface TerminalTab {
  id: string; // frontend tab id
  sessionId: string | null; // backend PTY session id
  host: SshHostConfig;
  isLocal?: boolean;
  status: "connecting" | "connected" | "closed" | "error";
  errorMsg?: string;
  encodingMode: EncodingPreference;
  effectiveEncoding: EffectiveEncoding;
  detectionSource?: "locale" | "stream" | "manual";
  showSftp: boolean;
  showSnippets: boolean;
  cwd?: string;
}

export interface SftpTarget {
  host: string;
  hostName?: string | null;
  user?: string | null;
  port?: number | null;
  identityFile?: string | null;
  proxyJump?: string | null;
  fromSshConfig: boolean;
}

export type ModelTier = "internal" | "public";

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  selectedModel: string;
  modelTiers: Record<string, ModelTier>;
  modelContextWindows?: Record<string, number>;
  savedModels?: string[];
  customKeywords: string[];
}

export interface RedactionResult {
  redactedText: string;
  totalRedactions: number;
  secretCount: number;
  piiCount: number;
  ipCount: number;
  customCount: number;
  reverseMap: Record<string, string>;
}

export interface AiToolFunction {
  name: string;
  arguments: string;
}

export interface AiToolCall {
  id: string;
  type: string;
  function: AiToolFunction;
}

export interface AiChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: AiToolCall[];
  tool_call_id?: string;
}

export interface AiStreamStats {
  tokens: number;
  tokPerSec: number;
  ttftMs: number;
  elapsedSecs: number;
  exact: boolean;
  promptTokens?: number | null;
  totalTokens?: number | null;
}

export interface AiStreamEvent {
  requestId: string;
  delta: string;
  done: boolean;
  error?: string | null;
  stats?: AiStreamStats | null;
  toolCalls?: AiToolCall[] | null;
}

export interface ProbePreview {
  toolName: string;
  label: string;
  command: string;
  blockedReason?: string | null;
}

export interface ProbeExecutionResult {
  command: string;
  redaction: RedactionResult;
}

export type CommandRiskLevel = "readonly" | "mutating" | "blocked";

export interface TerminalCommandPreview {
  command: string;
  reason: string;
  riskLevel: CommandRiskLevel;
  riskReasons: string[];
  blockedReason?: string | null;
}

export interface TerminalCommandResult {
  command: string;
  exitCode?: number | null;
  timedOut: boolean;
  cancelled: boolean;
  truncated: boolean;
  redaction: RedactionResult;
}

export interface TerminalReaderHandle {
  getSelection: () => string;
  getRecentLines: (maxLines: number) => string;
  clearBuffer: () => void;
}

export interface McpConfig {
  enabled: boolean;
  port: number;
  token: string;
  maskIps: boolean;
  autoOpenConfiguredHost: boolean;
}

export interface McpStatus {
  config: McpConfig;
  running: boolean;
  endpoint: string;
  lastError?: string | null;
}

export interface McpTerminalSnapshot {
  tabId: string;
  sessionId: string | null;
  label: string;
  isLocal: boolean;
  cwd?: string | null;
  encoding: string;
  status: string;
  isActive: boolean;
  hostKey?: string | null;
  hostName?: string | null;
  user?: string | null;
}

export interface McpApprovalRequest {
  requestId: string;
  tabId: string;
  sessionId: string;
  terminalLabel: string;
  preview: TerminalCommandPreview;
  timeoutSecs: number;
}

export interface McpApprovalStatusEvent {
  requestId: string;
  status: "running" | "done" | "cancelled" | "rejected" | "timeout" | "error";
  command?: string | null;
  exitCode?: number | null;
  timedOut: boolean;
  cancelled: boolean;
  redactions: number;
  message?: string | null;
}

export interface McpActivityEvent {
  kind: "read" | "blocked" | "info";
  message: string;
  terminalLabel?: string | null;
}

export interface McpOpenTerminalRequest {
  requestId: string;
  hostKey?: string | null;
  hostName?: string | null;
  user?: string | null;
  port?: number | null;
  displayName: string;
  isLocal: boolean;
  autoApprove: boolean;
}

export interface McpOpenTerminalStatusEvent {
  requestId: string;
  status: "timeout" | "cancelled";
  message?: string | null;
}

export interface McpFocusTerminalEvent {
  tabId: string;
}
