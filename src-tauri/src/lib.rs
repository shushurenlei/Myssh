mod ai_assistant;
mod cwd_tracker;
mod encoding;
mod mcp_server;
mod pty_manager;
mod sftp_manager;
mod ssh_config;

use ai_assistant::{
    AiChatMessage, AiConfig, CommandRiskLevel, ModelTier, ProbeExecutionResult, ProbePreview,
    RedactionResult, TerminalCommandPreview, TerminalCommandResult,
};
use encoding::{EffectiveEncoding, SessionEncodingMode};
use mcp_server::{McpServerManager, McpStatus, TerminalSnapshot};
use pty_manager::PtyManager;
use sftp_manager::{RemoteFileEntry, SftpTarget};
use ssh_config::{
    CommandSnippet, CustomHostEntry, EncodingPreference, HostMetadata, SshHostConfig,
    SshPublicKeyInfo,
};
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};

struct AppState {
    pty: Arc<PtyManager>,
    mcp: Arc<McpServerManager>,
}

#[tauri::command]
fn list_ssh_hosts() -> Result<Vec<SshHostConfig>, String> {
    ssh_config::load_all_hosts()
}

#[tauri::command]
fn update_host_meta(host: String, meta: HostMetadata) -> Result<Vec<SshHostConfig>, String> {
    ssh_config::update_host_metadata(host, meta)
}

#[tauri::command]
fn add_custom_ssh_host(
    entry: CustomHostEntry,
    meta: Option<HostMetadata>,
) -> Result<Vec<SshHostConfig>, String> {
    ssh_config::add_custom_host(entry, meta)
}

#[tauri::command]
fn delete_custom_ssh_host(host: String) -> Result<Vec<SshHostConfig>, String> {
    ssh_config::delete_host(&host)
}

#[tauri::command]
fn get_snippets() -> Vec<CommandSnippet> {
    ssh_config::load_snippets()
}

#[tauri::command]
fn save_all_snippets(snippets: Vec<CommandSnippet>) -> Result<(), String> {
    ssh_config::save_snippets(&snippets)
}

#[tauri::command]
fn list_ssh_public_keys() -> Vec<SshPublicKeyInfo> {
    ssh_config::list_public_keys()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn open_terminal_session(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    host_name: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
    proxy_jump: Option<String>,
    from_ssh_config: bool,
    encoding: EncodingPreference,
    cols: u16,
    rows: u16,
    is_dark: Option<bool>,
    on_output: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || {
        pty.open_session(
            app,
            host,
            host_name,
            user,
            port,
            identity_file,
            proxy_jump,
            from_ssh_config,
            encoding,
            cols,
            rows,
            is_dark.unwrap_or(false),
            on_output,
        )
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn open_local_terminal_session(
    app: AppHandle,
    state: State<'_, AppState>,
    cols: u16,
    rows: u16,
    is_dark: Option<bool>,
    on_output: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || {
        pty.open_local_session(app, cols, rows, is_dark.unwrap_or(false), on_output)
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn write_terminal_input(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || pty.write_input(&session_id, &data))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn write_terminal_input_batch(
    state: State<'_, AppState>,
    session_ids: Vec<String>,
    data: String,
) -> Result<(), String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || {
        pty.write_input_batch(&session_ids, &data);
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))
}

#[tauri::command]
async fn resize_terminal(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || pty.resize(&session_id, cols, rows))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn set_terminal_encoding(
    state: State<'_, AppState>,
    session_id: String,
    mode: SessionEncodingMode,
) -> Result<EffectiveEncoding, String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || pty.set_encoding(&session_id, mode))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn close_terminal_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || pty.close_session(&session_id))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn clipboard_write(text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = Command::new("/usr/bin/pbcopy")
            .env("LANG", "en_US.UTF-8")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to start pbcopy: {}", e))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("Failed to write to pbcopy: {}", e))?;
        }
        let _ = child.wait();
        Ok(())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
async fn clipboard_read() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let output = Command::new("/usr/bin/pbpaste")
            .env("LANG", "en_US.UTF-8")
            .output()
            .map_err(|e| format!("Failed to run pbpaste: {}", e))?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn test_ssh_connection(
    host: String,
    host_name: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
    proxy_jump: Option<String>,
    from_ssh_config: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let mut cmd = Command::new("/usr/bin/ssh");
        cmd.args([
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=6",
            "-o",
            "StrictHostKeyChecking=accept-new",
            "-o",
            "ControlMaster=no",
        ]);

        if from_ssh_config {
            if let Some(ref u) = user {
                if !u.trim().is_empty() {
                    cmd.args(["-l", u.trim()]);
                }
            }
            if let Some(ref key) = identity_file {
                if !key.trim().is_empty() {
                    cmd.args(["-i", key.trim()]);
                }
            }
            cmd.arg(&host);
        } else {
            cmd.args([
                "-o",
                "PubkeyAcceptedAlgorithms=+ssh-rsa",
                "-o",
                "HostKeyAlgorithms=+ssh-rsa",
            ]);
            if let Some(p) = port {
                cmd.args(["-p", &p.to_string()]);
            }
            if let Some(ref key) = identity_file {
                if !key.trim().is_empty() {
                    cmd.args(["-i", key.trim()]);
                }
            }
            if let Some(ref pj) = proxy_jump {
                if !pj.trim().is_empty() {
                    cmd.args(["-J", pj.trim()]);
                }
            }
            let target_host = host_name.as_deref().unwrap_or(&host);
            let dest = match user.as_deref() {
                Some(u) if !u.trim().is_empty() => format!("{}@{}", u.trim(), target_host),
                _ => target_host.to_string(),
            };
            cmd.arg(dest);
        }

        cmd.arg("sh -lc 'locale charmap 2>/dev/null; echo $LANG' 2>/dev/null || echo OK")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd
            .output()
            .map_err(|e| format!("无法启动 ssh: {}", e))?;
        let elapsed_ms = start.elapsed().as_millis();

        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let enc_hint = match encoding::parse_remote_locale(&stdout) {
                Some(EffectiveEncoding::Gbk) => " · 远端编码: GBK",
                Some(EffectiveEncoding::Utf8) => " · 远端编码: UTF-8",
                None => "",
            };
            Ok(format!("连接成功 ({} ms){}", elapsed_ms, enc_hint))
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(if stderr.is_empty() {
                "连接失败（请检查 IP、端口、用户名或私钥）".to_string()
            } else {
                stderr
            })
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_get_home(target: SftpTarget) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || sftp_manager::get_home_dir(&target))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_list_dir(target: SftpTarget, path: String) -> Result<Vec<RemoteFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || sftp_manager::list_dir(&target, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_upload_file(
    app: AppHandle,
    target: SftpTarget,
    local_path: String,
    remote_dir: String,
    transfer_id: Option<String>,
) -> Result<String, String> {
    let tid = transfer_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    tauri::async_runtime::spawn_blocking(move || {
        sftp_manager::upload_file(&app, &target, &local_path, &remote_dir, &tid)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_download_file(
    app: AppHandle,
    target: SftpTarget,
    remote_path: String,
    local_path: String,
    expected_size: Option<u64>,
    transfer_id: Option<String>,
) -> Result<(), String> {
    let tid = transfer_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    tauri::async_runtime::spawn_blocking(move || {
        sftp_manager::download_file(
            &app,
            &target,
            &remote_path,
            &local_path,
            expected_size,
            &tid,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_mkdir(target: SftpTarget, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || sftp_manager::mkdir(&target, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sftp_delete(target: SftpTarget, path: String, is_dir: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        sftp_manager::delete_entry(&target, &path, is_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn complete_command_token(
    target: Option<SftpTarget>,
    cwd: Option<String>,
    token: String,
    is_first_word: bool,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sftp_manager::complete_command_token(
            target.as_ref(),
            cwd.as_deref(),
            &token,
            is_first_word,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ai_get_config() -> Result<AiConfig, String> {
    tauri::async_runtime::spawn_blocking(ai_assistant::load_ai_config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_save_config(config: AiConfig) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ai_assistant::save_ai_config(&config))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ai_fetch_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || ai_assistant::fetch_models(&base_url, &api_key))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ai_redact_text(
    text: String,
    tier: ModelTier,
    custom_keywords: Vec<String>,
    existing_reverse_map: Option<std::collections::HashMap<String, String>>,
) -> Result<RedactionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ai_assistant::redact_text(
            &text,
            &tier,
            &custom_keywords,
            existing_reverse_map.as_ref(),
        )
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_chat_stream(
    app: AppHandle,
    request_id: String,
    base_url: String,
    api_key: String,
    model: String,
    messages: Vec<AiChatMessage>,
    enable_tools: Option<bool>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        ai_assistant::stream_chat(
            &app,
            &request_id,
            &base_url,
            &api_key,
            &model,
            messages,
            enable_tools.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn ai_preview_probe(tool_name: String, arguments_json: String) -> ProbePreview {
    ai_assistant::preview_readonly_probe(&tool_name, &arguments_json)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn ai_execute_probe(
    target: Option<SftpTarget>,
    cwd: Option<String>,
    tool_name: String,
    arguments_json: String,
    tier: ModelTier,
    custom_keywords: Vec<String>,
    existing_reverse_map: Option<std::collections::HashMap<String, String>>,
) -> Result<ProbeExecutionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ai_assistant::execute_readonly_probe(
            target.as_ref(),
            cwd.as_deref(),
            &tool_name,
            &arguments_json,
            &tier,
            &custom_keywords,
            existing_reverse_map.as_ref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn ai_preview_terminal_command(
    command: String,
    reason: Option<String>,
) -> TerminalCommandPreview {
    ai_assistant::classify_terminal_command(&command, reason.as_deref())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn ai_exec_terminal_command(
    state: State<'_, AppState>,
    session_id: String,
    command: String,
    timeout_secs: Option<u64>,
    tier: ModelTier,
    custom_keywords: Vec<String>,
    existing_reverse_map: Option<std::collections::HashMap<String, String>>,
) -> Result<TerminalCommandResult, String> {
    let preview = ai_assistant::classify_terminal_command(&command, None);
    if preview.risk_level == CommandRiskLevel::Blocked {
        return Err(preview
            .blocked_reason
            .unwrap_or_else(|| "高危命令已被安全策略拦截".to_string()));
    }

    let pty = Arc::clone(&state.pty);
    let secs = timeout_secs.unwrap_or(30).clamp(5, 60);
    tauri::async_runtime::spawn_blocking(move || {
        let outcome =
            pty.exec_visible_command(&session_id, &command, std::time::Duration::from_secs(secs))?;
        Ok(ai_assistant::redact_terminal_command_outcome(
            &command,
            outcome,
            &tier,
            &custom_keywords,
            existing_reverse_map.as_ref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ai_cancel_terminal_command(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let pty = Arc::clone(&state.pty);
    tauri::async_runtime::spawn_blocking(move || pty.cancel_visible_command(&session_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn mcp_get_status(state: State<'_, AppState>) -> McpStatus {
    state.mcp.get_status()
}

#[tauri::command]
async fn mcp_update_config(
    state: State<'_, AppState>,
    enabled: bool,
    port: u16,
    mask_ips: Option<bool>,
    auto_open_configured_host: Option<bool>,
) -> Result<McpStatus, String> {
    let mcp = Arc::clone(&state.mcp);
    tauri::async_runtime::spawn_blocking(move || {
        mcp.update_config(enabled, port, mask_ips, auto_open_configured_host)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mcp_regenerate_token(state: State<'_, AppState>) -> Result<McpStatus, String> {
    let mcp = Arc::clone(&state.mcp);
    tauri::async_runtime::spawn_blocking(move || mcp.regenerate_token())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn mcp_sync_terminals(state: State<'_, AppState>, terminals: Vec<TerminalSnapshot>) {
    state.mcp.sync_terminals(terminals);
}

#[tauri::command]
fn mcp_respond_approval(
    state: State<'_, AppState>,
    request_id: String,
    approved: bool,
    edited_command: Option<String>,
) -> Result<(), String> {
    state
        .mcp
        .respond_approval(&request_id, approved, edited_command)
}

#[tauri::command]
fn mcp_complete_open_terminal(
    state: State<'_, AppState>,
    request_id: String,
    approved: bool,
    tab_id: Option<String>,
    session_id: Option<String>,
    error: Option<String>,
) -> Result<(), String> {
    state
        .mcp
        .complete_open_terminal(&request_id, approved, tab_id, session_id, error)
}

#[tauri::command]
fn mcp_preview_command(command: String, reason: Option<String>) -> TerminalCommandPreview {
    ai_assistant::classify_terminal_command(&command, reason.as_deref())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let pty = Arc::new(PtyManager::new());
    let mcp = Arc::new(McpServerManager::new(Arc::clone(&pty)));

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState { pty, mcp })
        .setup(|app| {
            let handle = app.handle().clone();
            app.state::<AppState>().mcp.attach_and_autostart(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let state = window.app_handle().state::<AppState>();
                state.mcp.shutdown();
                state.pty.close_all_sessions();
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_ssh_hosts,
            update_host_meta,
            add_custom_ssh_host,
            delete_custom_ssh_host,
            get_snippets,
            save_all_snippets,
            list_ssh_public_keys,
            open_terminal_session,
            open_local_terminal_session,
            write_terminal_input,
            write_terminal_input_batch,
            resize_terminal,
            set_terminal_encoding,
            close_terminal_session,
            clipboard_write,
            clipboard_read,
            test_ssh_connection,
            sftp_get_home,
            sftp_list_dir,
            sftp_upload_file,
            sftp_download_file,
            sftp_mkdir,
            sftp_delete,
            complete_command_token,
            ai_get_config,
            ai_save_config,
            ai_fetch_models,
            ai_redact_text,
            ai_chat_stream,
            ai_preview_probe,
            ai_execute_probe,
            ai_preview_terminal_command,
            ai_exec_terminal_command,
            ai_cancel_terminal_command,
            mcp_get_status,
            mcp_update_config,
            mcp_regenerate_token,
            mcp_sync_terminals,
            mcp_respond_approval,
            mcp_complete_open_terminal,
            mcp_preview_command,
        ])
        .build(tauri::generate_context!())
        .expect("error while building MySSH application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            state.mcp.shutdown();
            state.pty.close_all_sessions();
        }
    });
}
