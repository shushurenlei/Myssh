use crate::ai_assistant::{
    self, CommandRiskLevel, ModelTier, TerminalCommandPreview,
};
use crate::pty_manager::PtyManager;
use crate::ssh_config::{EncodingPreference, SshHostConfig};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

pub const DEFAULT_MCP_PORT: u16 = 31942;
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";
const MAX_HEADER_BYTES: usize = 32 * 1024;
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(300);
const OPEN_TERMINAL_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    pub enabled: bool,
    pub port: u16,
    pub token: String,
    #[serde(default)]
    pub mask_ips: bool,
    #[serde(default)]
    pub auto_open_configured_host: bool,
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_MCP_PORT,
            token: generate_token(),
            mask_ips: false,
            auto_open_configured_host: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub config: McpConfig,
    pub running: bool,
    pub endpoint: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshot {
    pub tab_id: String,
    pub session_id: Option<String>,
    pub label: String,
    pub is_local: bool,
    pub cwd: Option<String>,
    pub encoding: String,
    pub status: String,
    pub is_active: bool,
    #[serde(default)]
    pub host_key: Option<String>,
    #[serde(default)]
    pub host_name: Option<String>,
    #[serde(default)]
    pub user: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpApprovalRequestEvent {
    pub request_id: String,
    pub tab_id: String,
    pub session_id: String,
    pub terminal_label: String,
    pub preview: TerminalCommandPreview,
    pub timeout_secs: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpApprovalStatusEvent {
    pub request_id: String,
    pub status: String,
    pub command: Option<String>,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub cancelled: bool,
    pub redactions: usize,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpActivityEvent {
    pub kind: String,
    pub message: String,
    pub terminal_label: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpFocusTerminalEvent {
    pub tab_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpOpenTerminalRequestEvent {
    pub request_id: String,
    pub host_key: Option<String>,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub display_name: String,
    pub is_local: bool,
    pub auto_approve: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpOpenTerminalStatusEvent {
    pub request_id: String,
    pub status: String,
    pub message: Option<String>,
}

#[derive(Debug)]
struct McpApprovalDecision {
    approved: bool,
    edited_command: Option<String>,
}

#[derive(Debug)]
struct McpOpenTerminalOutcome {
    approved: bool,
    tab_id: Option<String>,
    session_id: Option<String>,
    error: Option<String>,
}

struct RunningServer {
    stop_flag: Arc<AtomicBool>,
    port: u16,
    join_handle: Option<thread::JoinHandle<()>>,
}

struct SharedState {
    pty: Arc<PtyManager>,
    app_handle: Mutex<Option<AppHandle>>,
    config: Mutex<McpConfig>,
    last_error: Mutex<Option<String>>,
    terminals: Mutex<Vec<TerminalSnapshot>>,
    reverse_map: Mutex<HashMap<String, String>>,
    pending_approvals: Mutex<HashMap<String, mpsc::Sender<McpApprovalDecision>>>,
    pending_open_requests: Mutex<HashMap<String, mpsc::Sender<McpOpenTerminalOutcome>>>,
    persist_to_disk: bool,
    #[cfg(test)]
    test_hosts: Mutex<Option<Vec<SshHostConfig>>>,
}

pub struct McpServerManager {
    shared: Arc<SharedState>,
    server: Mutex<Option<RunningServer>>,
}

fn generate_token() -> String {
    Uuid::new_v4().simple().to_string()
}

fn config_path() -> Result<PathBuf, String> {
    let dir = dirs::data_dir()
        .ok_or_else(|| "无法定位应用数据目录".to_string())?
        .join("myssh");
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {}", e))?;
    Ok(dir.join("mcp_config.json"))
}

pub fn load_mcp_config() -> McpConfig {
    let Ok(path) = config_path() else {
        return McpConfig::default();
    };
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut cfg) = serde_json::from_str::<McpConfig>(&raw) {
            let mut changed = false;
            if cfg.port < 1024 {
                cfg.port = DEFAULT_MCP_PORT;
                changed = true;
            }
            if cfg.token.trim().len() < 16 {
                cfg.token = generate_token();
                changed = true;
            }
            if changed {
                let _ = save_mcp_config(&cfg);
            }
            return cfg;
        }
    }
    let cfg = McpConfig::default();
    let _ = save_mcp_config(&cfg);
    cfg
}

pub fn save_mcp_config(cfg: &McpConfig) -> Result<(), String> {
    let path = config_path()?;
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("序列化 MCP 配置失败: {}", e))?;
    fs::write(&path, json).map_err(|e| format!("保存 MCP 配置失败: {}", e))?;
    let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    Ok(())
}

impl SharedState {
    fn emit_event<S: Serialize + Clone>(&self, event: &str, payload: S) {
        if let Ok(guard) = self.app_handle.lock() {
            if let Some(app) = guard.as_ref() {
                let _ = app.emit(event, payload);
            }
        }
    }

    fn bring_main_window_to_front(&self) {
        if let Ok(guard) = self.app_handle.lock() {
            if let Some(app) = guard.as_ref() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                } else if let Some(win) = app.webview_windows().values().next() {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        }
    }

    fn effective_redaction_tier(&self) -> ModelTier {
        if self.config.lock().unwrap().mask_ips {
            ModelTier::Public
        } else {
            ModelTier::Internal
        }
    }

    fn custom_keywords(&self) -> Vec<String> {
        if self.persist_to_disk {
            ai_assistant::load_ai_config().custom_keywords
        } else {
            Vec::new()
        }
    }

    fn load_hosts(&self) -> Result<Vec<SshHostConfig>, String> {
        #[cfg(test)]
        if let Some(override_hosts) = self.test_hosts.lock().unwrap().clone() {
            return Ok(override_hosts);
        }
        crate::ssh_config::load_all_hosts()
    }

    fn redact_for_mcp(&self, text: &str) -> ai_assistant::RedactionResult {
        let tier = self.effective_redaction_tier();
        let keywords = self.custom_keywords();
        let existing = self.reverse_map.lock().unwrap().clone();
        let res = ai_assistant::redact_text(text, &tier, &keywords, Some(&existing));
        if tier == ModelTier::Public {
            let mut map = self.reverse_map.lock().unwrap();
            for (k, v) in &res.reverse_map {
                map.insert(k.clone(), v.clone());
            }
        }
        res
    }

    fn restore_ip_placeholders(&self, text: &str) -> String {
        let map = self.reverse_map.lock().unwrap();
        if map.is_empty() || !text.contains("<IP_") {
            return text.to_string();
        }
        let mut out = text.to_string();
        let mut pairs: Vec<(&String, &String)> = map.iter().collect();
        pairs.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
        for (placeholder, orig) in pairs {
            if out.contains(placeholder.as_str()) {
                out = out.replace(placeholder.as_str(), orig.as_str());
            }
        }
        out
    }

    fn resolve_terminal(&self, tab_id: Option<&str>) -> Result<TerminalSnapshot, String> {
        let terminals = self.terminals.lock().unwrap();
        if let Some(tid) = tab_id.map(str::trim).filter(|s| !s.is_empty()) {
            return terminals
                .iter()
                .find(|t| t.tab_id == tid)
                .cloned()
                .ok_or_else(|| format!("未找到指定的终端 tab_id: {}", tid));
        }

        if let Some(active) = terminals.iter().find(|t| t.is_active) {
            return Ok(active.clone());
        }

        terminals
            .iter()
            .rev()
            .find(|t| t.status == "connected" && t.session_id.as_deref().is_some_and(|s| !s.is_empty()))
            .or_else(|| terminals.last())
            .cloned()
            .ok_or_else(|| "MySSH 当前没有打开的终端，请先打开一个本机或 SSH 终端".to_string())
    }

    fn cancel_all_pending_approvals(&self) {
        let pending: Vec<(String, mpsc::Sender<McpApprovalDecision>)> = {
            let mut map = self.pending_approvals.lock().unwrap();
            map.drain().collect()
        };
        for (req_id, tx) in pending {
            drop(tx);
            self.emit_event(
                "mcp-approval-status",
                McpApprovalStatusEvent {
                    request_id: req_id,
                    status: "cancelled".to_string(),
                    command: None,
                    exit_code: None,
                    timed_out: false,
                    cancelled: true,
                    redactions: 0,
                    message: Some("MCP 服务已停止，等待中的审批已自动取消".to_string()),
                },
            );
        }
    }

    fn cancel_all_pending_open_requests(&self) {
        let pending: Vec<(String, mpsc::Sender<McpOpenTerminalOutcome>)> = {
            let mut map = self.pending_open_requests.lock().unwrap();
            map.drain().collect()
        };
        for (req_id, tx) in pending {
            drop(tx);
            self.emit_event(
                "mcp-open-terminal-status",
                McpOpenTerminalStatusEvent {
                    request_id: req_id,
                    status: "cancelled".to_string(),
                    message: Some("MCP 服务已停止，等待中的打开终端请求已取消".to_string()),
                },
            );
        }
    }
}

impl McpServerManager {
    pub fn new(pty: Arc<PtyManager>) -> Self {
        let cfg = load_mcp_config();
        Self {
            shared: Arc::new(SharedState {
                pty,
                app_handle: Mutex::new(None),
                config: Mutex::new(cfg),
                last_error: Mutex::new(None),
                terminals: Mutex::new(Vec::new()),
                reverse_map: Mutex::new(HashMap::new()),
                pending_approvals: Mutex::new(HashMap::new()),
                pending_open_requests: Mutex::new(HashMap::new()),
                persist_to_disk: true,
                #[cfg(test)]
                test_hosts: Mutex::new(None),
            }),
            server: Mutex::new(None),
        }
    }

    pub fn attach_and_autostart(&self, app: AppHandle) {
        {
            let mut handle_guard = self.shared.app_handle.lock().unwrap();
            *handle_guard = Some(app);
        }
        let enabled = self.shared.config.lock().unwrap().enabled;
        if enabled {
            let _ = self.start_listener();
        }
    }

    pub fn get_status(&self) -> McpStatus {
        let cfg = self.shared.config.lock().unwrap().clone();
        let running = self.server.lock().unwrap().is_some();
        let last_error = self.shared.last_error.lock().unwrap().clone();
        let endpoint = format!("http://127.0.0.1:{}/mcp", cfg.port);
        McpStatus {
            config: cfg,
            running,
            endpoint,
            last_error,
        }
    }

    pub fn update_config(
        &self,
        enabled: bool,
        port: u16,
        mask_ips: Option<bool>,
        auto_open_configured_host: Option<bool>,
    ) -> Result<McpStatus, String> {
        if port < 1024 {
            return Err("端口需在 1024 ~ 65535 之间".to_string());
        }

        let (old_enabled, old_port, updated) = {
            let mut cfg = self.shared.config.lock().unwrap();
            let prev_enabled = cfg.enabled;
            let prev_port = cfg.port;
            cfg.enabled = enabled;
            cfg.port = port;
            if let Some(m) = mask_ips {
                cfg.mask_ips = m;
            }
            if let Some(auto_open) = auto_open_configured_host {
                cfg.auto_open_configured_host = auto_open;
            }
            (prev_enabled, prev_port, cfg.clone())
        };
        if self.shared.persist_to_disk {
            save_mcp_config(&updated)?;
        }

        let is_running = self.server.lock().unwrap().is_some();
        if !enabled {
            if is_running || old_enabled {
                self.stop_listener(true);
            }
            *self.shared.last_error.lock().unwrap() = None;
        } else if !is_running {
            *self.shared.last_error.lock().unwrap() = None;
            let _ = self.start_listener();
        } else if old_port != port {
            self.stop_listener(false);
            *self.shared.last_error.lock().unwrap() = None;
            let _ = self.start_listener();
        }

        Ok(self.get_status())
    }

    pub fn regenerate_token(&self) -> Result<McpStatus, String> {
        let updated = {
            let mut cfg = self.shared.config.lock().unwrap();
            cfg.token = generate_token();
            cfg.clone()
        };
        if self.shared.persist_to_disk {
            save_mcp_config(&updated)?;
        }

        // Restart listener if currently enabled so clients reconnect with new credentials cleanly
        if updated.enabled {
            self.stop_listener(false);
            *self.shared.last_error.lock().unwrap() = None;
            let _ = self.start_listener();
        }

        Ok(self.get_status())
    }

    pub fn sync_terminals(&self, terminals: Vec<TerminalSnapshot>) {
        let mut guard = self.shared.terminals.lock().unwrap();
        *guard = terminals;
    }

    pub fn respond_approval(
        &self,
        request_id: &str,
        approved: bool,
        edited_command: Option<String>,
    ) -> Result<(), String> {
        let tx = self
            .shared
            .pending_approvals
            .lock()
            .unwrap()
            .remove(request_id)
            .ok_or_else(|| "该审批请求已过期或已处理".to_string())?;
        tx.send(McpApprovalDecision {
            approved,
            edited_command,
        })
        .map_err(|_| "该审批请求已结束".to_string())
    }

    pub fn complete_open_terminal(
        &self,
        request_id: &str,
        approved: bool,
        tab_id: Option<String>,
        session_id: Option<String>,
        error: Option<String>,
    ) -> Result<(), String> {
        let tx = self
            .shared
            .pending_open_requests
            .lock()
            .unwrap()
            .remove(request_id)
            .ok_or_else(|| "该连接请求已过期或已处理".to_string())?;
        tx.send(McpOpenTerminalOutcome {
            approved,
            tab_id,
            session_id,
            error,
        })
        .map_err(|_| "该连接请求已结束".to_string())
    }

    pub fn shutdown(&self) {
        self.stop_listener(true);
    }

    fn start_listener(&self) -> Result<u16, String> {
        let mut srv_guard = self.server.lock().unwrap();
        if let Some(existing) = srv_guard.as_ref() {
            return Ok(existing.port);
        }

        let port = self.shared.config.lock().unwrap().port;
        let bind_addr = SocketAddr::from(([127, 0, 0, 1], port));
        let listener = match TcpListener::bind(bind_addr) {
            Ok(l) => l,
            Err(e) => {
                let msg = format!("无法监听 127.0.0.1:{}（{}）", port, e);
                *self.shared.last_error.lock().unwrap() = Some(msg.clone());
                return Err(msg);
            }
        };

        let actual_port = listener
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(port);

        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_flag_thread = Arc::clone(&stop_flag);
        let shared_thread = Arc::clone(&self.shared);

        let join_handle = thread::spawn(move || {
            for incoming in listener.incoming() {
                if stop_flag_thread.load(Ordering::SeqCst) {
                    break;
                }
                match incoming {
                    Ok(stream) => {
                        if stop_flag_thread.load(Ordering::SeqCst) {
                            break;
                        }
                        let shared_conn = Arc::clone(&shared_thread);
                        thread::spawn(move || {
                            handle_connection(stream, shared_conn);
                        });
                    }
                    Err(e) => {
                        if stop_flag_thread.load(Ordering::SeqCst) {
                            break;
                        }
                        if e.kind() == std::io::ErrorKind::WouldBlock {
                            thread::sleep(Duration::from_millis(20));
                        }
                    }
                }
            }
        });

        *self.shared.last_error.lock().unwrap() = None;
        *srv_guard = Some(RunningServer {
            stop_flag,
            port: actual_port,
            join_handle: Some(join_handle),
        });
        Ok(actual_port)
    }

    fn stop_listener(&self, cancel_approvals: bool) {
        let old = self.server.lock().unwrap().take();
        if let Some(mut srv) = old {
            srv.stop_flag.store(true, Ordering::SeqCst);
            // Wake up blocking accept() immediately on 127.0.0.1:<port>
            let _ = TcpStream::connect_timeout(
                &SocketAddr::from(([127, 0, 0, 1], srv.port)),
                Duration::from_millis(200),
            );
            if let Some(handle) = srv.join_handle.take() {
                let _ = handle.join();
            }
        }
        if cancel_approvals {
            self.shared.cancel_all_pending_approvals();
            self.shared.cancel_all_pending_open_requests();
        }
    }
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn decode_chunked_body(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut pos = 0;
    loop {
        let Some(crlf_rel) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err("incomplete chunked body".to_string());
        };
        let size_line = std::str::from_utf8(&raw[pos..pos + crlf_rel])
            .map_err(|_| "invalid chunk size utf8".to_string())?;
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let chunk_size = usize::from_str_radix(size_hex, 16)
            .map_err(|_| "invalid chunk size hex".to_string())?;
        pos += crlf_rel + 2;
        if chunk_size == 0 {
            return Ok(out);
        }
        if out.len().saturating_add(chunk_size) > MAX_BODY_BYTES {
            return Err("body too large".to_string());
        }
        if pos + chunk_size + 2 > raw.len() {
            return Err("incomplete chunk data".to_string());
        }
        out.extend_from_slice(&raw[pos..pos + chunk_size]);
        pos += chunk_size + 2;
    }
}

fn read_http_request<R: Read>(stream: &mut R) -> Result<HttpRequest, (u16, &'static str)> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];

    let header_end = loop {
        if let Some(idx) = find_header_end(&buf) {
            break idx;
        }
        if buf.len() >= MAX_HEADER_BYTES {
            return Err((431, "Request Header Fields Too Large"));
        }
        match stream.read(&mut tmp) {
            Ok(0) => return Err((400, "Bad Request")),
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return Err((408, "Request Timeout")),
        }
    };

    let header_str = std::str::from_utf8(&buf[..header_end]).map_err(|_| (400, "Bad Request"))?;
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next().ok_or((400, "Bad Request"))?;
    let mut req_parts = request_line.split_whitespace();
    let method = req_parts
        .next()
        .ok_or((400, "Bad Request"))?
        .to_ascii_uppercase();
    let raw_target = req_parts.next().ok_or((400, "Bad Request"))?;
    let path = raw_target
        .split('?')
        .next()
        .unwrap_or(raw_target)
        .to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let body_start = header_end + 4;
    let mut body_raw = buf[body_start..].to_vec();

    let is_chunked = headers
        .get("transfer-encoding")
        .map(|v| v.to_ascii_lowercase().contains("chunked"))
        .unwrap_or(false);

    let body = if is_chunked {
        loop {
            match decode_chunked_body(&body_raw) {
                Ok(decoded) => break decoded,
                Err(e) if e == "body too large" => return Err((413, "Payload Too Large")),
                Err(_) => {
                    if body_raw.len() > MAX_BODY_BYTES {
                        return Err((413, "Payload Too Large"));
                    }
                    match stream.read(&mut tmp) {
                        Ok(0) => return Err((400, "Bad Request")),
                        Ok(n) => body_raw.extend_from_slice(&tmp[..n]),
                        Err(_) => return Err((408, "Request Timeout")),
                    }
                }
            }
        }
    } else if let Some(len_str) = headers.get("content-length") {
        let content_length = len_str
            .trim()
            .parse::<usize>()
            .map_err(|_| (400, "Bad Request"))?;
        if content_length > MAX_BODY_BYTES {
            return Err((413, "Payload Too Large"));
        }
        while body_raw.len() < content_length {
            match stream.read(&mut tmp) {
                Ok(0) => return Err((400, "Bad Request")),
                Ok(n) => body_raw.extend_from_slice(&tmp[..n]),
                Err(_) => return Err((408, "Request Timeout")),
            }
        }
        body_raw.truncate(content_length);
        body_raw
    } else {
        body_raw
    };

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn verify_bearer(headers: &HashMap<String, String>, expected_token: &str) -> bool {
    let Some(auth) = headers.get("authorization") else {
        return false;
    };
    let mut parts = auth.splitn(2, ' ');
    let scheme = parts.next().unwrap_or("");
    let token = parts.next().unwrap_or("").trim();
    if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() {
        return false;
    }
    constant_time_eq(token.as_bytes(), expected_token.as_bytes())
}

fn write_http_response<W: Write>(
    stream: &mut W,
    status_code: u16,
    reason: &str,
    extra_headers: &[(&str, &str)],
    content_type: Option<&str>,
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        status_code,
        reason,
        body.len()
    );
    if let Some(ct) = content_type {
        head.push_str(&format!("Content-Type: {}\r\n", ct));
    }
    for (k, v) in extra_headers {
        head.push_str(&format!("{}: {}\r\n", k, v));
    }
    head.push_str("\r\n");

    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn write_json_response<W: Write>(
    stream: &mut W,
    status_code: u16,
    reason: &str,
    value: &Value,
) {
    let bytes = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    write_http_response(
        stream,
        status_code,
        reason,
        &[],
        Some("application/json; charset=utf-8"),
        &bytes,
    );
}

fn handle_connection(mut stream: TcpStream, shared: Arc<SharedState>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    handle_http_stream(&mut stream, &shared);
}

fn handle_http_stream<S: Read + Write>(stream: &mut S, shared: &SharedState) {
    let req = match read_http_request(stream) {
        Ok(r) => r,
        Err((code, reason)) => {
            write_json_response(
                stream,
                code,
                reason,
                &json!({ "error": reason }),
            );
            return;
        }
    };

    if req.path != "/mcp" {
        write_json_response(
            stream,
            404,
            "Not Found",
            &json!({ "error": "Not Found" }),
        );
        return;
    }

    if req.method == "OPTIONS" {
        write_http_response(
            stream,
            204,
            "No Content",
            &[
                ("Allow", "POST, OPTIONS"),
                ("Access-Control-Allow-Methods", "POST, OPTIONS"),
                (
                    "Access-Control-Allow-Headers",
                    "Authorization, Content-Type, Accept, Mcp-Session-Id",
                ),
            ],
            None,
            &[],
        );
        return;
    }

    let expected_token = shared.config.lock().unwrap().token.clone();
    if !verify_bearer(&req.headers, &expected_token) {
        write_http_response(
            stream,
            401,
            "Unauthorized",
            &[("WWW-Authenticate", "Bearer realm=\"myssh-mcp\"")],
            Some("application/json; charset=utf-8"),
            br#"{"error":"Unauthorized"}"#,
        );
        return;
    }

    if req.method == "GET" {
        write_http_response(
            stream,
            405,
            "Method Not Allowed",
            &[("Allow", "POST, OPTIONS")],
            Some("application/json; charset=utf-8"),
            br#"{"error":"Method Not Allowed"}"#,
        );
        return;
    }

    if req.method != "POST" {
        write_http_response(
            stream,
            405,
            "Method Not Allowed",
            &[("Allow", "POST, OPTIONS")],
            Some("application/json; charset=utf-8"),
            br#"{"error":"Method Not Allowed"}"#,
        );
        return;
    }

    let payload: Value = match serde_json::from_slice(&req.body) {
        Ok(v) => v,
        Err(e) => {
            write_json_response(
                stream,
                400,
                "Bad Request",
                &json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": {
                        "code": -32700,
                        "message": format!("Parse error: {}", e)
                    }
                }),
            );
            return;
        }
    };

    let Some(method) = payload.get("method").and_then(|m| m.as_str()) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({
                "jsonrpc": "2.0",
                "id": payload.get("id").cloned().unwrap_or(Value::Null),
                "error": {
                    "code": -32600,
                    "message": "Invalid Request: missing method"
                }
            }),
        );
        return;
    };

    let id = payload.get("id").cloned();
    let params = payload.get("params").cloned().unwrap_or_else(|| json!({}));

    // JSON-RPC notifications (no response body, HTTP 202 Accepted)
    if method == "notifications/initialized" || (id.is_none() && method.starts_with("notifications/")) {
        write_http_response(stream, 202, "Accepted", &[], None, &[]);
        return;
    }

    let response_id = id.unwrap_or(Value::Null);
    let response = match method {
        "initialize" => handle_initialize(&response_id, &params),
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": response_id,
            "result": {}
        }),
        "tools/list" => handle_tools_list(&response_id),
        "tools/call" => handle_tools_call(&response_id, &params, shared),
        _ => json!({
            "jsonrpc": "2.0",
            "id": response_id,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {}", method)
            }
        }),
    };

    write_json_response(stream, 200, "OK", &response);
}

fn handle_initialize(id: &Value, params: &Value) -> Value {
    let client_version = params
        .get("protocolVersion")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_PROTOCOL_VERSION);

    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "protocolVersion": client_version,
            "capabilities": {
                "tools": {}
            },
            "serverInfo": {
                "name": "myssh",
                "version": env!("CARGO_PKG_VERSION")
            }
        }
    })
}

fn handle_tools_list(id: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "tools": [
                {
                    "name": "list_terminals",
                    "description": "列出 MySSH 当前打开的终端列表（含活跃状态、编码、工作目录、主机与账号信息；按当前 MCP 脱敏级别脱敏）。",
                    "inputSchema": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                },
                {
                    "name": "list_hosts",
                    "description": "列出 MySSH 已配置的 SSH 主机清单（来自 ~/.ssh/config 与自定义主机），支持模糊筛选。仅返回非敏感元信息，绝不暴露私钥路径。",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "query": {
                                "type": "string",
                                "description": "可选，模糊过滤关键词（按 host、host_name、display_name、group、notes、user 过滤）"
                            }
                        },
                        "required": []
                    }
                },
                {
                    "name": "open_terminal",
                    "description": "在 MySSH 中打开或复用指定终端连接（严格白名单：仅允许连接已在 MySSH 配置的主机或本机终端 \"local\"）。默认复用已连接的匹配终端；需要新开连接时，根据设置弹出确认卡或自动打开，返回可直接用于 run_terminal_command / read_terminal 的 tab_id。",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "host": {
                                "type": "string",
                                "description": "必填：支持主机 IP、SSH config Host 别名、display_name，或 \"local\" / \"本机终端\""
                            },
                            "user": {
                                "type": "string",
                                "description": "可选：当同一 IP 有多个账号配置（如 root 与 apps）时用于精确匹配"
                            },
                            "reuse_existing": {
                                "type": "boolean",
                                "description": "可选，默认 true：若 MySSH 已有匹配的已连接终端，直接切换焦点并复用其 tab_id"
                            }
                        },
                        "required": ["host"]
                    }
                },
                {
                    "name": "read_terminal",
                    "description": "读取 MySSH 指定终端（默认当前活跃终端）最近 N 行输出（1~200 行，默认 100 行）。输出强制脱敏凭据/密钥/Token/PII（开启隐藏 IP 时同时映射 IPv4 为可逆占位符），且会在 MySSH 界面提示用户。",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "tab_id": {
                                "type": "string",
                                "description": "可选，目标终端 tab_id（来自 list_terminals 或 open_terminal）；省略则读取当前活跃终端"
                            },
                            "lines": {
                                "type": "integer",
                                "description": "读取行数（1~200，默认 100）",
                                "minimum": 1,
                                "maximum": 200
                            }
                        },
                        "required": []
                    }
                },
                {
                    "name": "run_terminal_command",
                    "description": "申请在 MySSH 当前可见终端中执行一条单行 shell 命令。高危命令会自动拦截；其他命令会先弹出审批卡由用户人工批准（可编辑命令或随时 Ctrl+C 中止），在可见终端实时执行后返回脱敏结果。严禁运行无限阻塞或全屏交互命令（如 tail -f、vim、less、htop）。",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "tab_id": {
                                "type": "string",
                                "description": "可选，目标终端 tab_id（来自 list_terminals 或 open_terminal）；省略则使用当前活跃终端"
                            },
                            "command": {
                                "type": "string",
                                "description": "要执行的单行 POSIX shell 命令"
                            },
                            "reason": {
                                "type": "string",
                                "description": "简短说明执行该命令的目的，将直接展示在审批卡片上"
                            },
                            "timeout_secs": {
                                "type": "integer",
                                "description": "可选执行超时秒数（默认 30，范围 5~60）",
                                "minimum": 5,
                                "maximum": 60
                            }
                        },
                        "required": ["command", "reason"]
                    }
                }
            ]
        }
    })
}

fn tool_ok(id: &Value, text: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "content": [
                {
                    "type": "text",
                    "text": text
                }
            ],
            "isError": false
        }
    })
}

fn tool_err(id: &Value, text: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "content": [
                {
                    "type": "text",
                    "text": text
                }
            ],
            "isError": true
        }
    })
}

fn handle_tools_call(id: &Value, params: &Value, shared: &SharedState) -> Value {
    let Some(tool_name) = params.get("name").and_then(|v| v.as_str()) else {
        return json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": -32602,
                "message": "Invalid params: missing tool name"
            }
        });
    };
    let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));

    match tool_name {
        "list_terminals" => call_list_terminals(id, shared),
        "list_hosts" => call_list_hosts(id, &args, shared),
        "open_terminal" => call_open_terminal(id, &args, shared),
        "read_terminal" => call_read_terminal(id, &args, shared),
        "run_terminal_command" => call_run_terminal_command(id, &args, shared),
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": -32602,
                "message": format!("Unknown tool: {}", tool_name)
            }
        }),
    }
}

fn encoding_preference_str(enc: &EncodingPreference) -> &'static str {
    match enc {
        EncodingPreference::Auto => "auto",
        EncodingPreference::Utf8 => "utf8",
        EncodingPreference::Gbk => "gbk",
    }
}

fn call_list_terminals(id: &Value, shared: &SharedState) -> Value {
    let mask_ips = shared.effective_redaction_tier() == ModelTier::Public;
    let snapshots = shared.terminals.lock().unwrap().clone();
    let mut items = Vec::with_capacity(snapshots.len());
    for snap in snapshots {
        let redacted_label = shared.redact_for_mcp(&snap.label).redacted_text;
        let redacted_cwd = snap
            .cwd
            .as_deref()
            .map(|c| shared.redact_for_mcp(c).redacted_text);
        let redacted_host_key = snap
            .host_key
            .as_deref()
            .map(|h| shared.redact_for_mcp(h).redacted_text);
        let redacted_host_name = snap
            .host_name
            .as_deref()
            .map(|h| shared.redact_for_mcp(h).redacted_text);
        items.push(json!({
            "tab_id": snap.tab_id,
            "label": redacted_label,
            "host_key": redacted_host_key,
            "host_name": redacted_host_name,
            "user": snap.user,
            "is_local": snap.is_local,
            "cwd": redacted_cwd,
            "encoding": snap.encoding,
            "status": snap.status,
            "is_active": snap.is_active,
            "redacted": true
        }));
    }
    let note = if mask_ips {
        "已开启严格脱敏（隐藏 IPv4 为会话级占位符，同时脱敏凭据/PII）"
    } else {
        "当前为凭据脱敏模式（始终脱敏凭据/PII，保留 IPv4 便于核对目标主机）"
    };
    let body = serde_json::to_string_pretty(&json!({
        "terminals": items,
        "mask_ips": mask_ips,
        "note": note
    }))
    .unwrap_or_else(|_| "{}".to_string());
    tool_ok(id, body)
}

fn call_list_hosts(id: &Value, args: &Value, shared: &SharedState) -> Value {
    let raw_query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let hosts = match shared.load_hosts() {
        Ok(h) => h,
        Err(e) => return tool_err(id, format!("加载主机列表失败: {}", e)),
    };

    let restored_query = raw_query.map(|q| shared.restore_ip_placeholders(q).to_lowercase());
    let mask_ips = shared.effective_redaction_tier() == ModelTier::Public;

    let mut items = Vec::new();
    for h in hosts {
        if let Some(ref q) = restored_query {
            let matched = h.host.to_lowercase().contains(q)
                || h.host_name.to_lowercase().contains(q)
                || h.display_name
                    .as_deref()
                    .is_some_and(|dn| dn.to_lowercase().contains(q))
                || h.group.to_lowercase().contains(q)
                || h.notes.to_lowercase().contains(q)
                || h.user.to_lowercase().contains(q)
                || h.aliases.iter().any(|a| a.to_lowercase().contains(q));
            if !matched {
                continue;
            }
        }

        let safe_host = shared.redact_for_mcp(&h.host).redacted_text;
        let safe_host_name = shared.redact_for_mcp(&h.host_name).redacted_text;
        let safe_display_name = h
            .display_name
            .as_deref()
            .map(|s| shared.redact_for_mcp(s).redacted_text);
        let safe_group = shared.redact_for_mcp(&h.group).redacted_text;
        let safe_notes = shared.redact_for_mcp(&h.notes).redacted_text;
        let has_proxy_jump = h
            .proxy_jump
            .as_deref()
            .is_some_and(|pj| !pj.trim().is_empty());

        items.push(json!({
            "host": safe_host,
            "host_name": safe_host_name,
            "user": h.user,
            "port": h.port,
            "display_name": safe_display_name,
            "group": safe_group,
            "notes": safe_notes,
            "encoding": encoding_preference_str(&h.encoding),
            "has_proxy_jump": has_proxy_jump
        }));
    }

    let activity_msg = match raw_query {
        Some(q) => format!("MCP 查询了主机列表（筛选：{}，命中 {} 台）", q, items.len()),
        None => format!("MCP 查询了主机列表（共 {} 台）", items.len()),
    };
    shared.emit_event(
        "mcp-activity",
        McpActivityEvent {
            kind: "read".to_string(),
            message: activity_msg,
            terminal_label: None,
        },
    );

    let body = serde_json::to_string_pretty(&json!({
        "hosts": items,
        "total": items.len(),
        "mask_ips": mask_ips
    }))
    .unwrap_or_else(|_| "{}".to_string());
    tool_ok(id, body)
}

fn call_open_terminal(id: &Value, args: &Value, shared: &SharedState) -> Value {
    let raw_host = args
        .get("host")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if raw_host.is_empty() {
        return tool_err(
            id,
            "参数 host 不能为空，请传入已配置的主机名/IP 或 \"local\"（可先调用 list_hosts 查看可用主机）"
                .to_string(),
        );
    }

    let user_filter = args
        .get("user")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let reuse_existing = args
        .get("reuse_existing")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let is_local_req = raw_host.eq_ignore_ascii_case("local")
        || raw_host == "本机终端"
        || raw_host == "__local__";

    struct TargetSpec {
        host_key: Option<String>,
        host_name: Option<String>,
        user: Option<String>,
        port: Option<u16>,
        display_name: String,
        encoding: String,
        is_local: bool,
    }

    let target = if is_local_req {
        if reuse_existing {
            let existing = {
                let terminals = shared.terminals.lock().unwrap();
                terminals
                    .iter()
                    .find(|t| {
                        t.is_local
                            && t.is_active
                            && t.status == "connected"
                            && t.session_id.as_deref().is_some_and(|s| !s.is_empty())
                    })
                    .or_else(|| {
                        terminals.iter().rev().find(|t| {
                            t.is_local
                                && t.status == "connected"
                                && t.session_id.as_deref().is_some_and(|s| !s.is_empty())
                        })
                    })
                    .cloned()
            };

            if let Some(snap) = existing {
                shared.bring_main_window_to_front();
                shared.emit_event(
                    "mcp-focus-terminal",
                    McpFocusTerminalEvent {
                        tab_id: snap.tab_id.clone(),
                    },
                );
                shared.emit_event(
                    "mcp-activity",
                    McpActivityEvent {
                        kind: "info".to_string(),
                        message: "MCP 复用了已连接的本机终端".to_string(),
                        terminal_label: Some(snap.label.clone()),
                    },
                );
                let body = serde_json::to_string_pretty(&json!({
                    "tab_id": snap.tab_id,
                    "reused": true,
                    "label": shared.redact_for_mcp(&snap.label).redacted_text,
                    "user": snap.user.unwrap_or_else(|| "local".to_string()),
                    "status": "connected"
                }))
                .unwrap_or_else(|_| "{}".to_string());
                return tool_ok(id, body);
            }
        }

        TargetSpec {
            host_key: None,
            host_name: None,
            user: Some("local".to_string()),
            port: None,
            display_name: "本机终端".to_string(),
            encoding: "utf8".to_string(),
            is_local: true,
        }
    } else {
        let resolved_host = shared.restore_ip_placeholders(raw_host);
        let all_hosts = match shared.load_hosts() {
            Ok(h) => h,
            Err(e) => return tool_err(id, format!("加载主机配置失败: {}", e)),
        };

        let q_lower = resolved_host.to_lowercase();
        let mut candidates: Vec<SshHostConfig> = all_hosts
            .into_iter()
            .filter(|h| {
                h.host.to_lowercase() == q_lower
                    || h.host_name.to_lowercase() == q_lower
                    || h.display_name
                        .as_deref()
                        .is_some_and(|dn| dn.trim().to_lowercase() == q_lower)
                    || h.aliases.iter().any(|a| a.to_lowercase() == q_lower)
            })
            .collect();

        if let Some(u) = user_filter {
            let u_lower = u.to_lowercase();
            candidates.retain(|h| h.user.to_lowercase() == u_lower);
        }

        if candidates.is_empty() {
            let safe_q = shared.redact_for_mcp(raw_host).redacted_text;
            let user_part = user_filter
                .map(|u| format!(" (user={})", u))
                .unwrap_or_default();
            return tool_err(
                id,
                format!(
                    "未找到已配置的主机「{}{}」。仅允许连接已在 MySSH 配置的主机，请先调用 list_hosts 查看可用主机列表。",
                    safe_q, user_part
                ),
            );
        }

        if candidates.len() > 1 {
            let list: Vec<Value> = candidates
                .iter()
                .map(|h| {
                    json!({
                        "host": shared.redact_for_mcp(&h.host).redacted_text,
                        "user": h.user,
                        "display_name": h
                            .display_name
                            .as_deref()
                            .map(|s| shared.redact_for_mcp(s).redacted_text),
                    })
                })
                .collect();
            let body = serde_json::to_string_pretty(&json!({
                "error": "匹配到多条已配置主机，请指定 user 参数或更精确的 host 别名后重试",
                "candidates": list
            }))
            .unwrap_or_else(|_| "匹配到多条主机，请指定 user 或精确 host 别名".to_string());
            return tool_err(id, body);
        }

        let matched = candidates.into_iter().next().unwrap();
        let display_name = matched
            .display_name
            .clone()
            .or_else(|| matched.aliases.first().cloned())
            .unwrap_or_else(|| matched.host.clone());

        if reuse_existing {
            let existing = {
                let terminals = shared.terminals.lock().unwrap();
                let is_match = |t: &&TerminalSnapshot| {
                    if t.is_local
                        || t.status != "connected"
                        || !t.session_id.as_deref().is_some_and(|s| !s.is_empty())
                    {
                        return false;
                    }
                    if t.host_key
                        .as_deref()
                        .is_some_and(|hk| hk.eq_ignore_ascii_case(&matched.host))
                    {
                        return true;
                    }
                    t.host_name
                        .as_deref()
                        .is_some_and(|hn| hn.eq_ignore_ascii_case(&matched.host_name))
                        && t.user
                            .as_deref()
                            .is_some_and(|u| u.eq_ignore_ascii_case(&matched.user))
                };
                terminals
                    .iter()
                    .find(|t| t.is_active && is_match(t))
                    .or_else(|| terminals.iter().rev().find(|t| is_match(t)))
                    .cloned()
            };

            if let Some(snap) = existing {
                shared.bring_main_window_to_front();
                shared.emit_event(
                    "mcp-focus-terminal",
                    McpFocusTerminalEvent {
                        tab_id: snap.tab_id.clone(),
                    },
                );
                shared.emit_event(
                    "mcp-activity",
                    McpActivityEvent {
                        kind: "info".to_string(),
                        message: format!("MCP 复用了已连接终端 {}", snap.label),
                        terminal_label: Some(snap.label.clone()),
                    },
                );
                let body = serde_json::to_string_pretty(&json!({
                    "tab_id": snap.tab_id,
                    "reused": true,
                    "label": shared.redact_for_mcp(&snap.label).redacted_text,
                    "user": snap.user.unwrap_or_else(|| matched.user.clone()),
                    "status": "connected"
                }))
                .unwrap_or_else(|_| "{}".to_string());
                return tool_ok(id, body);
            }
        }

        TargetSpec {
            host_key: Some(matched.host),
            host_name: Some(matched.host_name),
            user: Some(matched.user),
            port: Some(matched.port),
            display_name,
            encoding: if matched.encoding == EncodingPreference::Gbk {
                "gbk".to_string()
            } else {
                "utf8".to_string()
            },
            is_local: false,
        }
    };

    let request_id = Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::channel::<McpOpenTerminalOutcome>();
    shared
        .pending_open_requests
        .lock()
        .unwrap()
        .insert(request_id.clone(), tx);

    let auto_approve = shared.config.lock().unwrap().auto_open_configured_host;
    shared.bring_main_window_to_front();
    shared.emit_event(
        "mcp-open-terminal-request",
        McpOpenTerminalRequestEvent {
            request_id: request_id.clone(),
            host_key: target.host_key.clone(),
            host_name: target.host_name.clone(),
            user: target.user.clone(),
            port: target.port,
            display_name: target.display_name.clone(),
            is_local: target.is_local,
            auto_approve,
        },
    );

    let outcome = match rx.recv_timeout(OPEN_TERMINAL_TIMEOUT) {
        Ok(o) => o,
        Err(mpsc::RecvTimeoutError::Timeout) => {
            shared
                .pending_open_requests
                .lock()
                .unwrap()
                .remove(&request_id);
            shared.emit_event(
                "mcp-open-terminal-status",
                McpOpenTerminalStatusEvent {
                    request_id,
                    status: "timeout".to_string(),
                    message: Some("等待用户确认打开终端超时（3 分钟），已自动拒绝".to_string()),
                },
            );
            return tool_err(
                id,
                "[连接超时] 等待用户在 MySSH 界面确认打开终端超过 180 秒，已自动拒绝".to_string(),
            );
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            shared
                .pending_open_requests
                .lock()
                .unwrap()
                .remove(&request_id);
            return tool_err(
                id,
                "[连接取消] MySSH 服务已停止或连接通道已关闭".to_string(),
            );
        }
    };

    if !outcome.approved {
        return tool_err(
            id,
            outcome
                .error
                .unwrap_or_else(|| "[用户拒绝] 用户已在 MySSH 界面拒绝打开该终端连接".to_string()),
        );
    }

    if let Some(err) = outcome.error.filter(|s| !s.trim().is_empty()) {
        return tool_err(id, format!("[连接失败] {}", err));
    }

    let Some(new_tab_id) = outcome.tab_id.filter(|s| !s.trim().is_empty()) else {
        return tool_err(id, "[连接失败] 未获取到新建终端的 tab_id".to_string());
    };
    let new_session_id = outcome.session_id.filter(|s| !s.trim().is_empty());

    // Immediately upsert the new terminal into SharedState so follow-up calls
    // (e.g. run_terminal_command / read_terminal) never race with frontend sync debounce.
    {
        let mut terminals = shared.terminals.lock().unwrap();
        for t in terminals.iter_mut() {
            t.is_active = false;
        }
        if let Some(existing) = terminals.iter_mut().find(|t| t.tab_id == new_tab_id) {
            existing.session_id = new_session_id.or_else(|| existing.session_id.clone());
            existing.status = "connected".to_string();
            existing.is_active = true;
            if existing.host_key.is_none() {
                existing.host_key = target.host_key.clone();
            }
            if existing.host_name.is_none() {
                existing.host_name = target.host_name.clone();
            }
            if existing.user.is_none() {
                existing.user = target.user.clone();
            }
        } else {
            terminals.push(TerminalSnapshot {
                tab_id: new_tab_id.clone(),
                session_id: new_session_id,
                label: target.display_name.clone(),
                is_local: target.is_local,
                cwd: None,
                encoding: target.encoding,
                status: "connected".to_string(),
                is_active: true,
                host_key: target.host_key,
                host_name: target.host_name,
                user: target.user.clone(),
            });
        }
    }

    let body = serde_json::to_string_pretty(&json!({
        "tab_id": new_tab_id,
        "reused": false,
        "label": shared.redact_for_mcp(&target.display_name).redacted_text,
        "user": target.user,
        "status": "connected"
    }))
    .unwrap_or_else(|_| "{}".to_string());
    tool_ok(id, body)
}

fn call_read_terminal(id: &Value, args: &Value, shared: &SharedState) -> Value {
    let tab_id = args.get("tab_id").and_then(|v| v.as_str());
    let lines = args
        .get("lines")
        .and_then(|v| v.as_u64())
        .unwrap_or(100)
        .clamp(1, 200) as usize;

    let terminal = match shared.resolve_terminal(tab_id) {
        Ok(t) => t,
        Err(e) => return tool_err(id, e),
    };

    let Some(session_id) = terminal
        .session_id
        .as_deref()
        .filter(|s| !s.is_empty())
    else {
        return tool_err(
            id,
            format!("终端「{}」尚未就绪（状态: {}）", terminal.label, terminal.status),
        );
    };

    let raw = match shared.pty.read_recent_lines(session_id, lines) {
        Ok(text) => text,
        Err(e) => return tool_err(id, format!("读取终端输出失败: {}", e)),
    };

    let tier = shared.effective_redaction_tier();
    let tier_tag = if tier == ModelTier::Public {
        "public-tier"
    } else {
        "internal-tier"
    };
    let redaction = shared.redact_for_mcp(&raw);
    let safe_label = shared.redact_for_mcp(&terminal.label).redacted_text;
    let redact_note = if redaction.total_redactions > 0 {
        format!("，已脱敏 {} 处", redaction.total_redactions)
    } else {
        String::new()
    };

    shared.emit_event(
        "mcp-activity",
        McpActivityEvent {
            kind: "read".to_string(),
            message: format!(
                "MCP 读取了 {} 最近 {} 行（已脱敏{}）",
                terminal.label, lines, redact_note
            ),
            terminal_label: Some(terminal.label.clone()),
        },
    );

    let output = if redaction.redacted_text.is_empty() {
        format!(
            "[terminal: {} | tab_id: {} | lines: 0 | redactions: 0 ({})]\n(当前终端暂无输出)",
            safe_label, terminal.tab_id, tier_tag
        )
    } else {
        let actual_lines = redaction.redacted_text.lines().count();
        format!(
            "[terminal: {} | tab_id: {} | lines: {} | redactions: {} ({})]\n{}",
            safe_label,
            terminal.tab_id,
            actual_lines,
            redaction.total_redactions,
            tier_tag,
            redaction.redacted_text
        )
    };

    tool_ok(id, output)
}

fn call_run_terminal_command(id: &Value, args: &Value, shared: &SharedState) -> Value {
    let tab_id = args.get("tab_id").and_then(|v| v.as_str());
    let command = args
        .get("command")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let reason = args
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let timeout_secs = args
        .get("timeout_secs")
        .and_then(|v| v.as_u64())
        .unwrap_or(30)
        .clamp(5, 60);

    let preview = ai_assistant::classify_terminal_command(&command, Some(&reason));
    if preview.risk_level == CommandRiskLevel::Blocked {
        let blocked_msg = preview
            .blocked_reason
            .unwrap_or_else(|| "高危命令已被 MySSH 安全策略拦截".to_string());
        shared.emit_event(
            "mcp-activity",
            McpActivityEvent {
                kind: "blocked".to_string(),
                message: format!("MCP 高危命令已拦截：{}", blocked_msg),
                terminal_label: None,
            },
        );
        return tool_err(id, format!("[安全拦截] {}", blocked_msg));
    }

    let terminal = match shared.resolve_terminal(tab_id) {
        Ok(t) => t,
        Err(e) => return tool_err(id, e),
    };

    if terminal.status != "connected" {
        return tool_err(
            id,
            format!("目标终端当前未连接（状态: {}）", terminal.status),
        );
    }

    let Some(session_id) = terminal
        .session_id
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return tool_err(id, "目标终端缺少有效会话 ID".to_string());
    };

    let request_id = Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::channel::<McpApprovalDecision>();
    shared
        .pending_approvals
        .lock()
        .unwrap()
        .insert(request_id.clone(), tx);

    shared.emit_event(
        "mcp-approval-request",
        McpApprovalRequestEvent {
            request_id: request_id.clone(),
            tab_id: terminal.tab_id.clone(),
            session_id: session_id.clone(),
            terminal_label: terminal.label.clone(),
            preview,
            timeout_secs,
        },
    );

    let decision = match rx.recv_timeout(APPROVAL_TIMEOUT) {
        Ok(d) => d,
        Err(mpsc::RecvTimeoutError::Timeout) => {
            shared.pending_approvals.lock().unwrap().remove(&request_id);
            shared.emit_event(
                "mcp-approval-status",
                McpApprovalStatusEvent {
                    request_id,
                    status: "timeout".to_string(),
                    command: None,
                    exit_code: None,
                    timed_out: true,
                    cancelled: false,
                    redactions: 0,
                    message: Some("等待用户审批超时（5 分钟），已自动拒绝".to_string()),
                },
            );
            return tool_err(
                id,
                "[审批超时] 等待用户在 MySSH 界面审批超过 5 分钟，已自动拒绝执行".to_string(),
            );
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            shared.pending_approvals.lock().unwrap().remove(&request_id);
            return tool_err(
                id,
                "[审批取消] MySSH 服务已停止或审批通道已关闭".to_string(),
            );
        }
    };

    if !decision.approved {
        shared.emit_event(
            "mcp-approval-status",
            McpApprovalStatusEvent {
                request_id,
                status: "rejected".to_string(),
                command: None,
                exit_code: None,
                timed_out: false,
                cancelled: false,
                redactions: 0,
                message: Some("用户已拒绝执行".to_string()),
            },
        );
        return tool_err(
            id,
            "[用户拒绝] 用户已在 MySSH 界面拒绝在终端执行该命令".to_string(),
        );
    }

    let final_command = decision
        .edited_command
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(command);

    // Always re-verify the final (possibly user-edited) command against hard-block rules
    let rechecked = ai_assistant::classify_terminal_command(&final_command, Some(&reason));
    if rechecked.risk_level == CommandRiskLevel::Blocked {
        let blocked_msg = rechecked
            .blocked_reason
            .unwrap_or_else(|| "高危命令已被安全策略拦截".to_string());
        shared.emit_event(
            "mcp-approval-status",
            McpApprovalStatusEvent {
                request_id,
                status: "error".to_string(),
                command: Some(final_command),
                exit_code: None,
                timed_out: false,
                cancelled: false,
                redactions: 0,
                message: Some(blocked_msg.clone()),
            },
        );
        return tool_err(id, format!("[安全拦截] {}", blocked_msg));
    }

    shared.emit_event(
        "mcp-approval-status",
        McpApprovalStatusEvent {
            request_id: request_id.clone(),
            status: "running".to_string(),
            command: Some(final_command.clone()),
            exit_code: None,
            timed_out: false,
            cancelled: false,
            redactions: 0,
            message: None,
        },
    );

    let outcome = match shared.pty.exec_visible_command(
        &session_id,
        &final_command,
        Duration::from_secs(timeout_secs),
    ) {
        Ok(o) => o,
        Err(e) => {
            shared.emit_event(
                "mcp-approval-status",
                McpApprovalStatusEvent {
                    request_id,
                    status: "error".to_string(),
                    command: Some(final_command),
                    exit_code: None,
                    timed_out: false,
                    cancelled: false,
                    redactions: 0,
                    message: Some(e.clone()),
                },
            );
            return tool_err(id, format!("[执行失败] {}", e));
        }
    };

    let tier = shared.effective_redaction_tier();
    let tier_tag = if tier == ModelTier::Public {
        "public-tier"
    } else {
        "internal-tier"
    };
    let keywords = shared.custom_keywords();
    let existing_map = shared.reverse_map.lock().unwrap().clone();
    let result = ai_assistant::redact_terminal_command_outcome(
        &final_command,
        outcome,
        &tier,
        &keywords,
        Some(&existing_map),
    );
    if tier == ModelTier::Public {
        let mut map = shared.reverse_map.lock().unwrap();
        for (k, v) in &result.redaction.reverse_map {
            map.insert(k.clone(), v.clone());
        }
    }

    let status_str = if result.cancelled {
        "cancelled"
    } else {
        "done"
    };
    shared.emit_event(
        "mcp-approval-status",
        McpApprovalStatusEvent {
            request_id,
            status: status_str.to_string(),
            command: Some(final_command.clone()),
            exit_code: result.exit_code,
            timed_out: result.timed_out,
            cancelled: result.cancelled,
            redactions: result.redaction.total_redactions,
            message: None,
        },
    );

    let safe_label = shared.redact_for_mcp(&terminal.label).redacted_text;
    let safe_cmd = shared.redact_for_mcp(&final_command).redacted_text;

    let mut meta = vec![
        format!("terminal={}", safe_label),
        format!("command={}", safe_cmd),
    ];
    if let Some(code) = result.exit_code {
        meta.push(format!("exit_code={}", code));
    }
    if result.timed_out {
        meta.push("timed_out=true".to_string());
    }
    if result.cancelled {
        meta.push("cancelled_by_user=true".to_string());
    }
    if result.truncated {
        meta.push("truncated=true".to_string());
    }
    meta.push(format!(
        "redactions={} ({})",
        result.redaction.total_redactions, tier_tag
    ));

    let text = format!("[{}]\n{}", meta.join(" | "), result.redaction.redacted_text);
    tool_ok(id, text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    struct MockHttpStream {
        input: Cursor<Vec<u8>>,
        output: Vec<u8>,
    }

    impl MockHttpStream {
        fn new(raw_request: Vec<u8>) -> Self {
            Self {
                input: Cursor::new(raw_request),
                output: Vec::new(),
            }
        }
    }

    impl Read for MockHttpStream {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.input.read(buf)
        }
    }

    impl Write for MockHttpStream {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.output.extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn new_test_manager(pty: Arc<PtyManager>, token: &str) -> McpServerManager {
        new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: token.to_string(),
                mask_ips: false,
                auto_open_configured_host: false,
            },
            None,
        )
    }

    fn new_test_manager_with_config(
        pty: Arc<PtyManager>,
        cfg: McpConfig,
        hosts: Option<Vec<SshHostConfig>>,
    ) -> McpServerManager {
        McpServerManager {
            shared: Arc::new(SharedState {
                pty,
                app_handle: Mutex::new(None),
                config: Mutex::new(cfg),
                last_error: Mutex::new(None),
                terminals: Mutex::new(Vec::new()),
                reverse_map: Mutex::new(HashMap::new()),
                pending_approvals: Mutex::new(HashMap::new()),
                pending_open_requests: Mutex::new(HashMap::new()),
                persist_to_disk: false,
                test_hosts: Mutex::new(hosts),
            }),
            server: Mutex::new(None),
        }
    }

    fn sample_hosts() -> Vec<SshHostConfig> {
        vec![
            SshHostConfig {
                host: "10.20.30.40".to_string(),
                aliases: vec!["prod-api".to_string()],
                host_name: "10.20.30.40".to_string(),
                user: "root".to_string(),
                port: 22,
                identity_file: Some("/Users/secret/.ssh/id_prod_ed25519".to_string()),
                proxy_jump: Some("bastion.internal".to_string()),
                from_ssh_config: true,
                display_name: Some("生产 API 节点 10.20.30.40".to_string()),
                group: "内网 10.20.30.x".to_string(),
                notes: "主库节点 10.20.30.40".to_string(),
                encoding: EncodingPreference::Utf8,
                favorite: true,
                last_connected: None,
            },
            SshHostConfig {
                host: "10.20.30.40-apps".to_string(),
                aliases: vec![],
                host_name: "10.20.30.40".to_string(),
                user: "apps".to_string(),
                port: 22,
                identity_file: Some("/Users/secret/.ssh/id_apps".to_string()),
                proxy_jump: None,
                from_ssh_config: true,
                display_name: Some("应用账号节点".to_string()),
                group: "内网 10.20.30.x".to_string(),
                notes: "应用发布账号".to_string(),
                encoding: EncodingPreference::Auto,
                favorite: false,
                last_connected: None,
            },
        ]
    }

    fn send_mock_http(
        mgr: &McpServerManager,
        method: &str,
        path: &str,
        auth_header: Option<&str>,
        body: Option<&str>,
    ) -> (u16, String) {
        let body_bytes = body.unwrap_or("").as_bytes();
        let mut req = format!(
            "{} {} HTTP/1.1\r\nHost: 127.0.0.1:31942\r\nContent-Type: application/json\r\ncontent-length: {}\r\nConnection: close\r\n",
            method,
            path,
            body_bytes.len()
        );
        if let Some(auth) = auth_header {
            req.push_str(&format!("authorization: {}\r\n", auth));
        }
        req.push_str("\r\n");
        let mut raw = req.into_bytes();
        raw.extend_from_slice(body_bytes);

        let mut stream = MockHttpStream::new(raw);
        handle_http_stream(&mut stream, &mgr.shared);

        let resp_str = String::from_utf8_lossy(&stream.output).into_owned();
        let (head, resp_body) = resp_str.split_once("\r\n\r\n").unwrap_or((&resp_str, ""));
        let status_code = head
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|c| c.parse::<u16>().ok())
            .unwrap_or(0);
        (status_code, resp_body.to_string())
    }

    #[test]
    fn test_http_bearer_auth_and_methods() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager(pty, "secret-token-0123456789abcdef0123");

        // Missing auth -> 401
        let (code, _) = send_mock_http(&mgr, "POST", "/mcp", None, Some("{}"));
        assert_eq!(code, 401);

        // Wrong token -> 401
        let (code, _) = send_mock_http(&mgr, "POST", "/mcp", Some("Bearer wrong-token"), Some("{}"));
        assert_eq!(code, 401);

        // GET /mcp with valid token -> 405
        let (code, _) = send_mock_http(
            &mgr,
            "GET",
            "/mcp",
            Some("Bearer secret-token-0123456789abcdef0123"),
            None,
        );
        assert_eq!(code, 405);

        // OPTIONS /mcp -> 204
        let (code, _) = send_mock_http(&mgr, "OPTIONS", "/mcp", None, None);
        assert_eq!(code, 204);

        // notifications/initialized -> 202
        let (code, body) = send_mock_http(
            &mgr,
            "POST",
            "/mcp",
            Some("Bearer secret-token-0123456789abcdef0123"),
            Some(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#),
        );
        assert_eq!(code, 202);
        assert!(body.is_empty());
    }

    #[test]
    fn test_initialize_and_tools_list() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager(pty, "test-token-abcdef0123456789abcdef");
        let auth = Some("Bearer test-token-abcdef0123456789abcdef");

        let (code, body) = send_mock_http(
            &mgr,
            "POST",
            "/mcp",
            auth,
            Some(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#),
        );
        assert_eq!(code, 200);
        let init_val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(init_val["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init_val["result"]["serverInfo"]["name"], "myssh");
        assert!(init_val["result"]["capabilities"]["tools"].is_object());

        let (code, body) = send_mock_http(
            &mgr,
            "POST",
            "/mcp",
            auth,
            Some(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#),
        );
        assert_eq!(code, 200);
        let list_val: Value = serde_json::from_str(&body).unwrap();
        let tools = list_val["result"]["tools"].as_array().unwrap();
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.get("name").and_then(|n| n.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![
                "list_terminals",
                "list_hosts",
                "open_terminal",
                "read_terminal",
                "run_terminal_command"
            ]
        );
    }

    #[test]
    fn test_legacy_mcp_config_deserialization_defaults() {
        let legacy = r#"{"enabled":true,"port":31942,"token":"0123456789abcdef0123456789abcdef"}"#;
        let cfg: McpConfig = serde_json::from_str(legacy).unwrap();
        assert!(cfg.enabled);
        assert_eq!(cfg.port, 31942);
        assert!(!cfg.mask_ips);
        assert!(!cfg.auto_open_configured_host);
    }

    #[test]
    fn test_run_terminal_command_blocks_rm_rf_root() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager(pty, "test-token-block-0123456789abcdef");
        let auth = Some("Bearer test-token-block-0123456789abcdef");

        let payload = json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": {
                "name": "run_terminal_command",
                "arguments": {
                    "command": "rm -rf /",
                    "reason": "clean disk"
                }
            }
        })
        .to_string();

        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&payload));
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], true);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("安全拦截"), "unexpected response: {}", text);
    }

    #[test]
    fn test_read_terminal_default_preserves_ip_and_redacts_secrets() {
        let pty = Arc::new(PtyManager::new());
        pty.insert_test_recent_output(
            "sess-1",
            "INFO connecting jdbc:mysql://root:TopSecret99@10.20.30.40:3306/app\n\
             Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload\n\
             phone 13912345678 retry 10.20.30.40\n",
        );

        // Default mask_ips = false
        let mgr = new_test_manager(pty, "test-token-default-0123456789abcd");
        mgr.sync_terminals(vec![TerminalSnapshot {
            tab_id: "tab-1".to_string(),
            session_id: Some("sess-1".to_string()),
            label: "prod-10.20.30.40".to_string(),
            is_local: false,
            cwd: Some("/home/apps".to_string()),
            encoding: "utf8".to_string(),
            status: "connected".to_string(),
            is_active: true,
            host_key: Some("10.20.30.40".to_string()),
            host_name: Some("10.20.30.40".to_string()),
            user: Some("root".to_string()),
        }]);

        let auth = Some("Bearer test-token-default-0123456789abcd");

        let list_payload = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": { "name": "list_terminals", "arguments": {} }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&list_payload));
        assert_eq!(code, 200);
        let list_val: Value = serde_json::from_str(&body).unwrap();
        let list_text = list_val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(list_text.contains("prod-10.20.30.40"));
        assert!(!list_text.contains("<IP_1>"));

        let read_payload = json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": { "name": "read_terminal", "arguments": { "lines": 50 } }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&read_payload));
        assert_eq!(code, 200);
        let read_val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(read_val["result"]["isError"], false);
        let text = read_val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(!text.contains("TopSecret99"));
        assert!(!text.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!text.contains("13912345678"));
        assert!(text.contains("10.20.30.40"));
        assert!(!text.contains("<IP_1>"));
    }

    #[test]
    fn test_read_terminal_mask_ips_true_enforces_public_redaction_and_ip_consistency() {
        let pty = Arc::new(PtyManager::new());
        pty.insert_test_recent_output(
            "sess-1",
            "INFO connecting jdbc:mysql://root:TopSecret99@10.20.30.40:3306/app\n\
             Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload\n\
             phone 13912345678 retry 10.20.30.40\n",
        );

        let mgr = new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: "test-token-redact-0123456789abcde".to_string(),
                mask_ips: true,
                auto_open_configured_host: false,
            },
            None,
        );
        mgr.sync_terminals(vec![TerminalSnapshot {
            tab_id: "tab-1".to_string(),
            session_id: Some("sess-1".to_string()),
            label: "prod-10.20.30.40".to_string(),
            is_local: false,
            cwd: Some("/home/apps".to_string()),
            encoding: "utf8".to_string(),
            status: "connected".to_string(),
            is_active: true,
            host_key: Some("10.20.30.40".to_string()),
            host_name: Some("10.20.30.40".to_string()),
            user: Some("root".to_string()),
        }]);

        let auth = Some("Bearer test-token-redact-0123456789abcde");

        // 1. list_terminals redacts IPv4 in label
        let list_payload = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": { "name": "list_terminals", "arguments": {} }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&list_payload));
        assert_eq!(code, 200);
        let list_val: Value = serde_json::from_str(&body).unwrap();
        let list_text = list_val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(!list_text.contains("10.20.30.40"));
        assert!(list_text.contains("prod-<IP_1>"));

        // 2. read_terminal enforces Public-tier redaction and reuses <IP_1>
        let read_payload = json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": { "name": "read_terminal", "arguments": { "lines": 50 } }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&read_payload));
        assert_eq!(code, 200);
        let read_val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(read_val["result"]["isError"], false);
        let text = read_val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(!text.contains("TopSecret99"));
        assert!(!text.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!text.contains("13912345678"));
        assert!(!text.contains("10.20.30.40"));
        assert!(text.contains("<IP_1>"));
    }

    #[test]
    fn test_list_hosts_hides_identity_file_and_supports_filter_and_mask_ips() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: "test-token-hosts-0123456789abcdef".to_string(),
                mask_ips: true,
                auto_open_configured_host: false,
            },
            Some(sample_hosts()),
        );
        let auth = Some("Bearer test-token-hosts-0123456789abcdef");

        let payload = json!({
            "jsonrpc": "2.0",
            "id": 20,
            "method": "tools/call",
            "params": {
                "name": "list_hosts",
                "arguments": { "query": "apps" }
            }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&payload));
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], false);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(!text.contains("id_apps"));
        assert!(!text.contains("identity_file"));
        assert!(!text.contains("10.20.30.40"));
        assert!(text.contains("<IP_1>"));
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["total"], 1);
        assert_eq!(parsed["hosts"][0]["user"], "apps");
        assert_eq!(parsed["hosts"][0]["has_proxy_jump"], false);
    }

    #[test]
    fn test_open_terminal_rejects_unconfigured_host_and_ambiguous_multi_user() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: "test-token-open-0123456789abcdef0".to_string(),
                mask_ips: false,
                auto_open_configured_host: false,
            },
            Some(sample_hosts()),
        );
        let auth = Some("Bearer test-token-open-0123456789abcdef0");

        // Unconfigured host -> isError: true
        let unconf_payload = json!({
            "jsonrpc": "2.0",
            "id": 30,
            "method": "tools/call",
            "params": {
                "name": "open_terminal",
                "arguments": { "host": "192.168.99.99" }
            }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&unconf_payload));
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], true);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("list_hosts"), "expected list_hosts hint: {}", text);

        // Ambiguous IP with two users (root & apps) and no user specified -> isError: true with candidates
        let ambig_payload = json!({
            "jsonrpc": "2.0",
            "id": 31,
            "method": "tools/call",
            "params": {
                "name": "open_terminal",
                "arguments": { "host": "10.20.30.40" }
            }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&ambig_payload));
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], true);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["candidates"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn test_open_terminal_reuses_existing_connected_terminal() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: "test-token-reuse-0123456789abcdef".to_string(),
                mask_ips: false,
                auto_open_configured_host: false,
            },
            Some(sample_hosts()),
        );
        mgr.sync_terminals(vec![TerminalSnapshot {
            tab_id: "tab-apps-1".to_string(),
            session_id: Some("sess-apps-1".to_string()),
            label: "应用账号节点".to_string(),
            is_local: false,
            cwd: Some("/home/apps".to_string()),
            encoding: "utf8".to_string(),
            status: "connected".to_string(),
            is_active: false,
            host_key: Some("10.20.30.40-apps".to_string()),
            host_name: Some("10.20.30.40".to_string()),
            user: Some("apps".to_string()),
        }]);

        let auth = Some("Bearer test-token-reuse-0123456789abcdef");
        let payload = json!({
            "jsonrpc": "2.0",
            "id": 40,
            "method": "tools/call",
            "params": {
                "name": "open_terminal",
                "arguments": {
                    "host": "10.20.30.40",
                    "user": "apps",
                    "reuse_existing": true
                }
            }
        })
        .to_string();

        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&payload));
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], false);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["tab_id"], "tab-apps-1");
        assert_eq!(parsed["reused"], true);
        assert_eq!(parsed["user"], "apps");
        assert_eq!(parsed["status"], "connected");
    }

    #[test]
    fn test_open_terminal_restores_ip_placeholder_and_completes_new_connection() {
        let pty = Arc::new(PtyManager::new());
        let mgr = Arc::new(new_test_manager_with_config(
            pty,
            McpConfig {
                enabled: true,
                port: DEFAULT_MCP_PORT,
                token: "test-token-newopen-0123456789abcd".to_string(),
                mask_ips: true,
                auto_open_configured_host: false,
            },
            Some(sample_hosts()),
        ));
        let auth = Some("Bearer test-token-newopen-0123456789abcd");

        // 1. Call list_hosts first so <IP_1> -> 10.20.30.40 is populated in reverse_map
        let list_payload = json!({
            "jsonrpc": "2.0",
            "id": 50,
            "method": "tools/call",
            "params": { "name": "list_hosts", "arguments": {} }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&list_payload));
        assert_eq!(code, 200);
        assert!(body.contains("<IP_1>"));

        // 2. Spawn a helper thread that waits for the pending open request and completes it
        let mgr_bg = Arc::clone(&mgr);
        let completer = thread::spawn(move || {
            for _ in 0..100 {
                let req_id = {
                    let map = mgr_bg.shared.pending_open_requests.lock().unwrap();
                    map.keys().next().cloned()
                };
                if let Some(id) = req_id {
                    mgr_bg
                        .complete_open_terminal(
                            &id,
                            true,
                            Some("tab-new-99".to_string()),
                            Some("sess-new-99".to_string()),
                            None,
                        )
                        .unwrap();
                    return;
                }
                thread::sleep(Duration::from_millis(10));
            }
            panic!("timed out waiting for pending_open_requests");
        });

        let open_payload = json!({
            "jsonrpc": "2.0",
            "id": 51,
            "method": "tools/call",
            "params": {
                "name": "open_terminal",
                "arguments": {
                    "host": "<IP_1>",
                    "user": "root",
                    "reuse_existing": false
                }
            }
        })
        .to_string();
        let (code, body) = send_mock_http(&mgr, "POST", "/mcp", auth, Some(&open_payload));
        completer.join().unwrap();
        assert_eq!(code, 200);
        let val: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(val["result"]["isError"], false);
        let text = val["result"]["content"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["tab_id"], "tab-new-99");
        assert_eq!(parsed["reused"], false);
        assert_eq!(parsed["user"], "root");
        assert_eq!(parsed["status"], "connected");
        assert!(!text.contains("10.20.30.40"));
        assert!(text.contains("<IP_1>"));

        // 3. Verify the newly opened terminal is immediately resolvable in SharedState
        let resolved = mgr.shared.resolve_terminal(Some("tab-new-99")).unwrap();
        assert_eq!(resolved.session_id.as_deref(), Some("sess-new-99"));
        assert_eq!(resolved.host_key.as_deref(), Some("10.20.30.40"));
    }

    #[test]
    fn test_chunked_transfer_encoding_request() {
        let pty = Arc::new(PtyManager::new());
        let mgr = new_test_manager(pty, "chunk-token-0123456789abcdef01234");
        let body = r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#;
        let part1 = &body[..18];
        let part2 = &body[18..];
        let raw = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:31942\r\nAuthorization: Bearer chunk-token-0123456789abcdef01234\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{}\r\n{:x}\r\n{}\r\n0\r\n\r\n",
            part1.len(),
            part1,
            part2.len(),
            part2
        );

        let mut stream = MockHttpStream::new(raw.into_bytes());
        handle_http_stream(&mut stream, &mgr.shared);

        let resp_str = String::from_utf8_lossy(&stream.output).into_owned();
        assert!(resp_str.starts_with("HTTP/1.1 200 OK\r\n"));
        let (_, resp_body) = resp_str.split_once("\r\n\r\n").unwrap();
        let val: Value = serde_json::from_str(resp_body).unwrap();
        assert_eq!(val["id"], 7);
        assert_eq!(val["result"], json!({}));
    }
}
