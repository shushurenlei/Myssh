import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AiChatMessage,
  AiConfig,
  CommandSnippet,
  CustomHostEntry,
  EffectiveEncoding,
  EncodingPreference,
  HostMetadata,
  McpStatus,
  McpTerminalSnapshot,
  ModelTier,
  ProbeExecutionResult,
  ProbePreview,
  RedactionResult,
  RemoteFileEntry,
  SftpTarget,
  SshHostConfig,
  SshPublicKeyInfo,
  TerminalCommandPreview,
  TerminalCommandResult,
} from "./types";

export const api = {
  listSshHosts: () => invoke<SshHostConfig[]>("list_ssh_hosts"),

  updateHostMeta: (host: string, meta: HostMetadata) =>
    invoke<SshHostConfig[]>("update_host_meta", { host, meta }),

  addCustomSshHost: (entry: CustomHostEntry, meta?: HostMetadata) =>
    invoke<SshHostConfig[]>("add_custom_ssh_host", { entry, meta: meta ?? null }),

  deleteCustomSshHost: (host: string) =>
    invoke<SshHostConfig[]>("delete_custom_ssh_host", { host }),

  getSnippets: () => invoke<CommandSnippet[]>("get_snippets"),

  saveAllSnippets: (snippets: CommandSnippet[]) =>
    invoke<void>("save_all_snippets", { snippets }),

  listSshPublicKeys: () => invoke<SshPublicKeyInfo[]>("list_ssh_public_keys"),

  openTerminalSession: (params: {
    host: string;
    hostName?: string | null;
    user?: string | null;
    port?: number | null;
    identityFile?: string | null;
    proxyJump?: string | null;
    fromSshConfig: boolean;
    encoding: EncodingPreference;
    cols: number;
    rows: number;
    isDark: boolean;
    onOutput: Channel<ArrayBuffer>;
  }) => invoke<string>("open_terminal_session", params),

  openLocalTerminalSession: (
    cols: number,
    rows: number,
    isDark: boolean,
    onOutput: Channel<ArrayBuffer>
  ) => invoke<string>("open_local_terminal_session", { cols, rows, isDark, onOutput }),

  writeTerminalInput: (sessionId: string, data: string) =>
    invoke<void>("write_terminal_input", { sessionId, data }),

  writeTerminalInputBatch: (sessionIds: string[], data: string) =>
    invoke<void>("write_terminal_input_batch", { sessionIds, data }),

  resizeTerminal: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("resize_terminal", { sessionId, cols, rows }),

  setTerminalEncoding: (sessionId: string, mode: EncodingPreference) =>
    invoke<EffectiveEncoding>("set_terminal_encoding", { sessionId, mode }),

  closeTerminalSession: (sessionId: string) =>
    invoke<void>("close_terminal_session", { sessionId }),

  clipboardWrite: (text: string) =>
    invoke<void>("clipboard_write", { text }),

  clipboardRead: () => invoke<string>("clipboard_read"),

  testSshConnection: (params: {
    host: string;
    hostName?: string | null;
    user?: string | null;
    port?: number | null;
    identityFile?: string | null;
    proxyJump?: string | null;
    fromSshConfig: boolean;
  }) => invoke<string>("test_ssh_connection", params),

  sftpGetHome: (target: SftpTarget) =>
    invoke<string>("sftp_get_home", { target }),

  sftpListDir: (target: SftpTarget, path: string) =>
    invoke<RemoteFileEntry[]>("sftp_list_dir", { target, path }),

  sftpUploadFile: (
    target: SftpTarget,
    localPath: string,
    remoteDir: string,
    transferId?: string
  ) =>
    invoke<string>("sftp_upload_file", {
      target,
      localPath,
      remoteDir,
      transferId,
    }),

  sftpDownloadFile: (
    target: SftpTarget,
    remotePath: string,
    localPath: string,
    expectedSize?: number,
    transferId?: string
  ) =>
    invoke<void>("sftp_download_file", {
      target,
      remotePath,
      localPath,
      expectedSize,
      transferId,
    }),

  sftpMkdir: (target: SftpTarget, path: string) =>
    invoke<void>("sftp_mkdir", { target, path }),

  sftpDelete: (target: SftpTarget, path: string, isDir: boolean) =>
    invoke<void>("sftp_delete", { target, path, isDir }),

  completeCommandToken: (
    target: SftpTarget | null,
    cwd: string | null,
    token: string,
    isFirstWord: boolean
  ) =>
    invoke<string[]>("complete_command_token", {
      target,
      cwd,
      token,
      isFirstWord,
    }),

  aiGetConfig: () => invoke<AiConfig>("ai_get_config"),

  aiSaveConfig: (config: AiConfig) =>
    invoke<void>("ai_save_config", { config }),

  aiFetchModels: (baseUrl: string, apiKey: string) =>
    invoke<string[]>("ai_fetch_models", { baseUrl, apiKey }),

  aiRedactText: (
    text: string,
    tier: ModelTier,
    customKeywords: string[],
    existingReverseMap?: Record<string, string>
  ) =>
    invoke<RedactionResult>("ai_redact_text", {
      text,
      tier,
      customKeywords,
      existingReverseMap: existingReverseMap ?? null,
    }),

  aiChatStream: (params: {
    requestId: string;
    baseUrl: string;
    apiKey: string;
    model: string;
    messages: AiChatMessage[];
    enableTools?: boolean;
  }) => invoke<void>("ai_chat_stream", params),

  aiPreviewProbe: (toolName: string, argumentsJson: string) =>
    invoke<ProbePreview>("ai_preview_probe", { toolName, argumentsJson }),

  aiExecuteProbe: (params: {
    target: SftpTarget | null;
    cwd: string | null;
    toolName: string;
    argumentsJson: string;
    tier: ModelTier;
    customKeywords: string[];
    existingReverseMap?: Record<string, string> | null;
  }) => invoke<ProbeExecutionResult>("ai_execute_probe", params),

  aiPreviewTerminalCommand: (command: string, reason?: string | null) =>
    invoke<TerminalCommandPreview>("ai_preview_terminal_command", {
      command,
      reason: reason ?? null,
    }),

  aiExecTerminalCommand: (params: {
    sessionId: string;
    command: string;
    timeoutSecs?: number;
    tier: ModelTier;
    customKeywords: string[];
    existingReverseMap?: Record<string, string> | null;
  }) => invoke<TerminalCommandResult>("ai_exec_terminal_command", params),

  aiCancelTerminalCommand: (sessionId: string) =>
    invoke<void>("ai_cancel_terminal_command", { sessionId }),

  mcpGetStatus: () => invoke<McpStatus>("mcp_get_status"),

  mcpUpdateConfig: (
    enabled: boolean,
    port: number,
    maskIps?: boolean,
    autoOpenConfiguredHost?: boolean
  ) =>
    invoke<McpStatus>("mcp_update_config", {
      enabled,
      port,
      maskIps: maskIps ?? null,
      autoOpenConfiguredHost: autoOpenConfiguredHost ?? null,
    }),

  mcpRegenerateToken: () => invoke<McpStatus>("mcp_regenerate_token"),

  mcpSyncTerminals: (terminals: McpTerminalSnapshot[]) =>
    invoke<void>("mcp_sync_terminals", { terminals }),

  mcpRespondApproval: (
    requestId: string,
    approved: boolean,
    editedCommand?: string | null
  ) =>
    invoke<void>("mcp_respond_approval", {
      requestId,
      approved,
      editedCommand: editedCommand ?? null,
    }),

  mcpCompleteOpenTerminal: (
    requestId: string,
    approved: boolean,
    tabId?: string | null,
    sessionId?: string | null,
    error?: string | null
  ) =>
    invoke<void>("mcp_complete_open_terminal", {
      requestId,
      approved,
      tabId: tabId ?? null,
      sessionId: sessionId ?? null,
      error: error ?? null,
    }),

  mcpPreviewCommand: (command: string, reason?: string | null) =>
    invoke<TerminalCommandPreview>("mcp_preview_command", {
      command,
      reason: reason ?? null,
    }),
};

export function hostToSftpTarget(h: SshHostConfig): SftpTarget {
  return {
    host: h.host,
    hostName: h.hostName,
    user: h.user,
    port: h.port,
    identityFile: h.identityFile ?? null,
    proxyJump: h.proxyJump ?? null,
    fromSshConfig: h.fromSshConfig,
  };
}
