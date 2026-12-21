use crate::cwd_tracker::CwdTracker;
use crate::encoding::{
    parse_remote_locale, AdaptiveDecoder, EffectiveEncoding, SessionEncodingMode,
};
use crate::ssh_config::{mark_host_connected, EncodingPreference};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::Command;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

/// Shared marker: when the latest keystroke was written to the PTY (cleared when echo arrives).
pub type InputMark = Arc<Mutex<Option<Instant>>>;

const INPUT_MARK_MAX_KEY_BYTES: usize = 8;
const INPUT_MARK_STALE: Duration = Duration::from_millis(2000);
const RTT_DISCARD_AFTER: Duration = Duration::from_millis(5000);

fn mark_input(mark: &InputMark, data: &str) {
    // Only time short keystrokes (not pastes / broadcast commands)
    if data.is_empty() || data.len() > INPUT_MARK_MAX_KEY_BYTES {
        return;
    }
    if let Ok(mut m) = mark.lock() {
        let replace = match *m {
            None => true,
            // Keystroke without echo (e.g. password prompt) -> don't keep a stale timestamp
            Some(t) => t.elapsed() > INPUT_MARK_STALE,
        };
        if replace {
            *m = Some(Instant::now());
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyEncodingEvent {
    pub session_id: String,
    pub mode: SessionEncodingMode,
    pub effective: EffectiveEncoding,
    pub source: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExitEvent {
    pub session_id: String,
    pub exit_code: Option<u32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyCwdEvent {
    pub session_id: String,
    pub cwd: String,
}

pub struct PtySession {
    pub master: Mutex<Box<dyn MasterPty + Send>>,
    pub writer: Mutex<Box<dyn Write + Send>>,
    pub decoder: Arc<Mutex<AdaptiveDecoder>>,
    pub child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    pub input_mark: InputMark,
}

pub struct PtyManager {
    sessions: Mutex<HashMap<String, Arc<PtySession>>>,
}

fn spawn_pty_pump(
    mut reader: Box<dyn Read + Send>,
    decoder: Arc<Mutex<AdaptiveDecoder>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    input_mark: InputMark,
    app: AppHandle,
    session_id: String,
    on_output: Channel<InvokeResponseBody>,
) {
    // Bounded channel provides natural kernel/SSH backpressure so a single noisy
    // `tail -f` tab can never flood WKWebView or starve other terminals.
    let (tx, rx) = mpsc::sync_channel::<(Vec<u8>, Option<f64>)>(32);

    // Reader thread: drains kernel PTY buffer immediately so remote/local process never blocks
    thread::spawn(move || {
        let mut buf = [0u8; 16384];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    // Measure keystroke -> echo round-trip at the exact moment bytes come back
                    let rtt = input_mark
                        .lock()
                        .ok()
                        .and_then(|mut m| m.take())
                        .map(|t| t.elapsed())
                        .filter(|e| *e < RTT_DISCARD_AFTER)
                        .map(|e| (e.as_micros() as f64 / 100.0).round() / 10.0);
                    if tx.send((buf[..n].to_vec(), rtt)).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });

    // Adaptive low-latency coalescing emitter:
    // - Interactive typing (idle > 12ms since last emit): 0ms delay! Drains any queued chunks and emits immediately.
    // - High-throughput bursts (tail -f / TUI redraws): coalesces up to 12ms (~80fps) so WKWebView never floods.
    thread::spawn(move || {
        let mut cwd_tracker = CwdTracker::new();
        let mut batch = Vec::with_capacity(32768);
        const FRAME_WINDOW: Duration = Duration::from_millis(12);
        const MAX_BATCH_BYTES: usize = 65536;
        let mut last_emit = Instant::now() - FRAME_WINDOW;

        while let Ok((first, first_rtt)) = rx.recv() {
            batch.clear();
            batch.extend_from_slice(&first);
            let mut batch_rtt = first_rtt;

            // Always drain any already-ready chunks immediately (0ms wait)
            while batch.len() < MAX_BATCH_BYTES {
                match rx.try_recv() {
                    Ok((more, rtt)) => {
                        batch.extend_from_slice(&more);
                        batch_rtt = batch_rtt.or(rtt);
                    }
                    Err(_) => break,
                }
            }

            // Only wait/coalesce if we are actively in a high-frequency burst
            let since_last = last_emit.elapsed();
            if since_last < FRAME_WINDOW && batch.len() < MAX_BATCH_BYTES {
                let deadline = last_emit + FRAME_WINDOW;
                while batch.len() < MAX_BATCH_BYTES {
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    if remaining.is_zero() {
                        break;
                    }
                    match rx.recv_timeout(remaining) {
                        Ok((more, rtt)) => {
                            batch.extend_from_slice(&more);
                            batch_rtt = batch_rtt.or(rtt);
                        }
                        Err(_) => break,
                    }
                }
            }

            last_emit = Instant::now();

            let (text, changed, current_mode) = {
                let mut d = decoder.lock().unwrap();
                let (t, ch) = d.feed(&batch);
                (t, ch, d.mode)
            };

            if !text.is_empty() {
                if let Some(new_cwd) = cwd_tracker.feed(&text) {
                    let _ = app.emit(
                        "pty-cwd-changed",
                        PtyCwdEvent {
                            session_id: session_id.clone(),
                            cwd: new_cwd,
                        },
                    );
                }
                // Send raw binary frame over Tauri Channel (zero JSON escaping/parsing overhead):
                // [4-byte LE u32: rtt_ms * 10, or u32::MAX if none][UTF-8 bytes]
                let rtt_header: u32 = match batch_rtt {
                    Some(ms) if ms >= 0.0 => (ms * 10.0).round() as u32,
                    _ => u32::MAX,
                };
                let text_bytes = text.as_bytes();
                let mut frame = Vec::with_capacity(4 + text_bytes.len());
                frame.extend_from_slice(&rtt_header.to_le_bytes());
                frame.extend_from_slice(text_bytes);
                let _ = on_output.send(InvokeResponseBody::Raw(frame));
            }

            if let Some(eff) = changed {
                let _ = app.emit(
                    "pty-encoding-detected",
                    PtyEncodingEvent {
                        session_id: session_id.clone(),
                        mode: current_mode,
                        effective: eff,
                        source: "stream".to_string(),
                    },
                );
            }
        }

        let exit_code = child
            .lock()
            .ok()
            .and_then(|mut c| c.wait().ok())
            .map(|status| status.exit_code());
        let _ = app.emit(
            "pty-exit",
            PtyExitEvent {
                session_id,
                exit_code,
            },
        );
    });
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn control_path_arg() -> String {
        // macOS limits Unix domain socket paths to 104 bytes; use /tmp directly
        // instead of std::env::temp_dir() (/var/folders/.../T/) so %C + temp suffix fits.
        "ControlPath=/tmp/mssh-%C".to_string()
    }

    pub fn open_session(
        &self,
        app: AppHandle,
        host: String,
        host_name: Option<String>,
        user: Option<String>,
        port: Option<u16>,
        identity_file: Option<String>,
        proxy_jump: Option<String>,
        from_ssh_config: bool,
        encoding_pref: EncodingPreference,
        cols: u16,
        rows: u16,
        is_dark: bool,
        on_output: Channel<InvokeResponseBody>,
    ) -> Result<String, String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(10),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {}", e))?;

        let mut cmd = CommandBuilder::new("/usr/bin/ssh");
        cmd.arg("-tt");
        cmd.arg("-o");
        cmd.arg("ServerAliveInterval=60");
        cmd.arg("-o");
        cmd.arg("ServerAliveCountMax=3");
        // Enable ControlMaster multiplexing so SFTP & locale probe reuse the live TCP tunnel
        cmd.arg("-o");
        cmd.arg("ControlMaster=auto");
        cmd.arg("-o");
        cmd.arg("ControlPersist=120");
        cmd.arg("-o");
        cmd.arg(Self::control_path_arg());

        if from_ssh_config {
            // Directly pass the ~/.ssh/config Host alias so OpenSSH applies every directive
            // (ProxyJump, PubkeyAcceptedAlgorithms +ssh-rsa, IdentityFile, etc.),
            // while still honoring any user override set in MySSH.
            if let Some(ref u) = user {
                if !u.trim().is_empty() {
                    cmd.arg("-l");
                    cmd.arg(u.trim());
                }
            }
            cmd.arg(&host);
        } else {
            cmd.arg("-o");
            cmd.arg("PubkeyAcceptedAlgorithms=+ssh-rsa");
            cmd.arg("-o");
            cmd.arg("HostKeyAlgorithms=+ssh-rsa");
            if let Some(p) = port {
                cmd.arg("-p");
                cmd.arg(p.to_string());
            }
            if let Some(ref key) = identity_file {
                if !key.trim().is_empty() {
                    cmd.arg("-i");
                    cmd.arg(key);
                }
            }
            if let Some(ref pj) = proxy_jump {
                if !pj.trim().is_empty() {
                    cmd.arg("-J");
                    cmd.arg(pj);
                }
            }
            let target_host = host_name.as_deref().unwrap_or(&host);
            let target = match user.as_deref() {
                Some(u) if !u.trim().is_empty() => format!("{}@{}", u, target_host),
                _ => target_host.to_string(),
            };
            cmd.arg(target);
        }

        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("COLORFGBG", if is_dark { "15;0" } else { "0;15" });

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn ssh: {}", e))?;

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to take PTY writer: {}", e))?;

        let mode = match encoding_pref {
            EncodingPreference::Auto => SessionEncodingMode::Auto,
            EncodingPreference::Utf8 => SessionEncodingMode::Utf8,
            EncodingPreference::Gbk => SessionEncodingMode::Gbk,
        };
        let decoder = Arc::new(Mutex::new(AdaptiveDecoder::new(mode)));

        let child_arc = Arc::new(Mutex::new(child));
        let input_mark: InputMark = Arc::new(Mutex::new(None));
        let session_id = Uuid::new_v4().to_string();
        mark_host_connected(&host);

        // Background pump: read PTY output, coalesce bursts, decode adaptively, stream binary frames
        spawn_pty_pump(
            reader,
            Arc::clone(&decoder),
            Arc::clone(&child_arc),
            Arc::clone(&input_mark),
            app.clone(),
            session_id.clone(),
            on_output,
        );

        // Background locale probe when in Auto mode: non-intrusively queries `locale charmap`
        // over SSH (reusing ControlMaster if ready) to detect GBK/GB18030 vs UTF-8 immediately.
        if mode == SessionEncodingMode::Auto {
            let dec_probe = Arc::clone(&decoder);
            let app_probe = app.clone();
            let sid_probe = session_id.clone();
            let host_probe = host.clone();
            let host_name_probe = host_name.clone();
            let user_probe = user.clone();
            let port_probe = port;
            let key_probe = identity_file.clone();
            let pj_probe = proxy_jump.clone();
            thread::spawn(move || {
                // Wait briefly so ControlMaster socket (including ProxyJump hops) is established
                thread::sleep(std::time::Duration::from_millis(1800));
                let mut probe = Command::new("/usr/bin/ssh");
                probe.args([
                    "-o",
                    "BatchMode=yes",
                    "-o",
                    "ConnectTimeout=8",
                    "-o",
                    "ControlMaster=auto",
                    "-o",
                    &Self::control_path_arg(),
                ]);
                if from_ssh_config {
                    if let Some(ref u) = user_probe {
                        if !u.trim().is_empty() {
                            probe.args(["-l", u.trim()]);
                        }
                    }
                    probe.arg(&host_probe);
                } else {
                    if let Some(p) = port_probe {
                        probe.args(["-p", &p.to_string()]);
                    }
                    if let Some(ref k) = key_probe {
                        if !k.trim().is_empty() {
                            probe.args(["-i", k]);
                        }
                    }
                    if let Some(ref pj) = pj_probe {
                        if !pj.trim().is_empty() {
                            probe.args(["-J", pj]);
                        }
                    }
                    let target_host = host_name_probe.as_deref().unwrap_or(&host_probe);
                    let target = match user_probe.as_deref() {
                        Some(u) if !u.trim().is_empty() => format!("{}@{}", u, target_host),
                        _ => target_host.to_string(),
                    };
                    probe.arg(target);
                }
                // Use login shell (`sh -lc`) so /etc/profile and ~/.bash_profile LANG=zh_CN.GBK are loaded
                probe.arg("sh -lc 'locale charmap 2>/dev/null; echo $LANG $LC_ALL $LC_CTYPE' 2>/dev/null || locale charmap 2>/dev/null || echo $LANG");

                if let Ok(output) = probe.output() {
                    if output.status.success() {
                        let stdout = String::from_utf8_lossy(&output.stdout);
                        if let Some(detected) = parse_remote_locale(&stdout) {
                            let mut d = dec_probe.lock().unwrap();
                            if d.mode == SessionEncodingMode::Auto {
                                d.set_detected_locale(detected);
                                let _ = app_probe.emit(
                                    "pty-encoding-detected",
                                    PtyEncodingEvent {
                                        session_id: sid_probe,
                                        mode: d.mode,
                                        effective: detected,
                                        source: "locale".to_string(),
                                    },
                                );
                            }
                        }
                    }
                }
            });
        }

        let session = Arc::new(PtySession {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            decoder,
            child: child_arc,
            input_mark,
        });

        self.sessions
            .lock()
            .unwrap()
            .insert(session_id.clone(), session);

        Ok(session_id)
    }

    pub fn open_local_session(
        &self,
        app: AppHandle,
        cols: u16,
        rows: u16,
        is_dark: bool,
        on_output: Channel<InvokeResponseBody>,
    ) -> Result<String, String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(10),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {}", e))?;

        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let mut cmd = CommandBuilder::new(&shell);
        cmd.arg("-l");
        if let Some(home) = dirs::home_dir() {
            cmd.cwd(home);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("COLORFGBG", if is_dark { "15;0" } else { "0;15" });
        if std::env::var("LANG").is_err() {
            cmd.env("LANG", "zh_CN.UTF-8");
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn local shell: {}", e))?;

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to take PTY writer: {}", e))?;

        let child_arc = Arc::new(Mutex::new(child));
        let input_mark: InputMark = Arc::new(Mutex::new(None));
        let decoder = Arc::new(Mutex::new(AdaptiveDecoder::new(SessionEncodingMode::Auto)));
        let session_id = Uuid::new_v4().to_string();

        spawn_pty_pump(
            reader,
            Arc::clone(&decoder),
            Arc::clone(&child_arc),
            Arc::clone(&input_mark),
            app,
            session_id.clone(),
            on_output,
        );

        let session = Arc::new(PtySession {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            decoder,
            child: child_arc,
            input_mark,
        });

        self.sessions
            .lock()
            .unwrap()
            .insert(session_id.clone(), session);

        Ok(session_id)
    }

    fn get_session(&self, session_id: &str) -> Result<Arc<PtySession>, String> {
        let sessions = self.sessions.lock().unwrap();
        sessions
            .get(session_id)
            .cloned()
            .ok_or_else(|| "Session not found".to_string())
    }

    pub fn write_input(&self, session_id: &str, data: &str) -> Result<(), String> {
        // Clone Arc and immediately release the global sessions map lock so a slow/stalled
        // SSH session never blocks keystrokes or resizes in any other terminal.
        let session = self.get_session(session_id)?;
        let bytes = {
            let dec = session.decoder.lock().unwrap();
            dec.encode_input(data)
        };
        let mut writer = session.writer.lock().unwrap();
        mark_input(&session.input_mark, data);
        writer
            .write_all(&bytes)
            .map_err(|e| format!("Write error: {}", e))?;
        writer
            .flush()
            .map_err(|e| format!("Flush error: {}", e))?;
        Ok(())
    }

    /// Writes the same input payload to multiple sessions in a single IPC round-trip.
    pub fn write_input_batch(&self, session_ids: &[String], data: &str) {
        let targets: Vec<Arc<PtySession>> = {
            let sessions = self.sessions.lock().unwrap();
            session_ids
                .iter()
                .filter_map(|id| sessions.get(id).cloned())
                .collect()
        };
        for session in targets {
            let bytes = {
                let dec = session.decoder.lock().unwrap();
                dec.encode_input(data)
            };
            if let Ok(mut writer) = session.writer.lock() {
                mark_input(&session.input_mark, data);
                let _ = writer.write_all(&bytes);
                let _ = writer.flush();
            }
        }
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = self.get_session(session_id)?;
        let master = session.master.lock().unwrap();
        master
            .resize(PtySize {
                rows: rows.max(5),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Resize error: {}", e))
    }

    pub fn set_encoding(
        &self,
        session_id: &str,
        mode: SessionEncodingMode,
    ) -> Result<EffectiveEncoding, String> {
        let session = self.get_session(session_id)?;
        let mut dec = session.decoder.lock().unwrap();
        dec.set_mode(mode);
        Ok(dec.effective_encoding())
    }

    pub fn close_session(&self, session_id: &str) -> Result<(), String> {
        // Remove from map first, then kill/wait outside the global lock
        let removed = {
            let mut sessions = self.sessions.lock().unwrap();
            sessions.remove(session_id)
        };
        if let Some(session) = removed {
            if let Ok(mut c) = session.child.lock() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        Ok(())
    }

    /// Terminates every active PTY child process and cleanly shuts down all
    /// `/tmp/mssh-*` OpenSSH ControlMaster sockets so zero connections remain on exit.
    pub fn close_all_sessions(&self) {
        {
            let mut sessions = self.sessions.lock().unwrap();
            for (_, session) in sessions.drain() {
                if let Ok(mut c) = session.child.lock() {
                    let _ = c.kill();
                    let _ = c.wait();
                }
            }
        }

        if let Ok(entries) = std::fs::read_dir("/tmp") {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("mssh-") {
                        let _ = Command::new("/usr/bin/ssh")
                            .args(["-O", "exit", "-S"])
                            .arg(&path)
                            .arg("localhost")
                            .output();
                        let _ = std::fs::remove_file(&path);
                    }
                }
            }
        }
    }
}
