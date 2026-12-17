use crate::encoding::detect_and_decode_file;
use crate::pty_manager::PtyManager;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTransferProgress {
    pub transfer_id: String,
    pub direction: String,
    pub file_name: String,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: f64,
    pub done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTarget {
    pub host: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
    pub from_ssh_config: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub permissions: String,
    pub modified: String,
}

fn build_sftp_cmd(target: &SftpTarget) -> Command {
    let mut cmd = Command::new("/usr/bin/sftp");
    cmd.args([
        "-q",
        "-b",
        "-",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ControlMaster=auto",
        "-o",
        "ControlPersist=120",
        "-o",
        &PtyManager::control_path_arg(),
    ]);

    if target.from_ssh_config {
        if let Some(ref u) = target.user {
            if !u.trim().is_empty() {
                cmd.args(["-o", &format!("User={}", u.trim())]);
            }
        }
        cmd.arg(&target.host);
    } else {
        cmd.args([
            "-o",
            "PubkeyAcceptedAlgorithms=+ssh-rsa",
            "-o",
            "HostKeyAlgorithms=+ssh-rsa",
        ]);
        if let Some(p) = target.port {
            cmd.args(["-P", &p.to_string()]);
        }
        if let Some(ref key) = target.identity_file {
            if !key.trim().is_empty() {
                cmd.args(["-i", key]);
            }
        }
        if let Some(ref pj) = target.proxy_jump {
            if !pj.trim().is_empty() {
                cmd.args(["-J", pj]);
            }
        }
        let target_host = target.host_name.as_deref().unwrap_or(&target.host);
        let dest = match target.user.as_deref() {
            Some(u) if !u.trim().is_empty() => format!("{}@{}", u, target_host),
            _ => target_host.to_string(),
        };
        cmd.arg(dest);
    }
    cmd
}

fn build_ssh_cmd(target: &SftpTarget) -> Command {
    let mut cmd = Command::new("/usr/bin/ssh");
    cmd.args([
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ControlMaster=auto",
        "-o",
        "ControlPersist=120",
        "-o",
        &PtyManager::control_path_arg(),
    ]);

    if target.from_ssh_config {
        if let Some(ref u) = target.user {
            if !u.trim().is_empty() {
                cmd.args(["-l", u.trim()]);
            }
        }
        cmd.arg(&target.host);
    } else {
        cmd.args([
            "-o",
            "PubkeyAcceptedAlgorithms=+ssh-rsa",
            "-o",
            "HostKeyAlgorithms=+ssh-rsa",
        ]);
        if let Some(p) = target.port {
            cmd.args(["-p", &p.to_string()]);
        }
        if let Some(ref key) = target.identity_file {
            if !key.trim().is_empty() {
                cmd.args(["-i", key]);
            }
        }
        if let Some(ref pj) = target.proxy_jump {
            if !pj.trim().is_empty() {
                cmd.args(["-J", pj]);
            }
        }
        let target_host = target.host_name.as_deref().unwrap_or(&target.host);
        let dest = match target.user.as_deref() {
            Some(u) if !u.trim().is_empty() => format!("{}@{}", u, target_host),
            _ => target_host.to_string(),
        };
        cmd.arg(dest);
    }
    cmd
}

fn run_sftp_batch(target: &SftpTarget, batch_commands: &str) -> Result<Vec<u8>, String> {
    let mut cmd = build_sftp_cmd(target);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start sftp: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(batch_commands.as_bytes())
            .map_err(|e| format!("Failed to send sftp command: {}", e))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("sftp execution failed: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "SFTP 操作失败".to_string()
        } else {
            stderr
        });
    }

    Ok(output.stdout)
}

fn run_ssh_exec(target: &SftpTarget, remote_cmd: &str) -> Result<Vec<u8>, String> {
    let mut cmd = build_ssh_cmd(target);
    cmd.arg(remote_cmd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = cmd
        .output()
        .map_err(|e| format!("ssh execution failed: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "远程命令执行失败，请确认终端已成功连接".to_string()
        } else {
            stderr
        });
    }

    Ok(output.stdout)
}

fn quote_sftp_arg(path: &str) -> String {
    let escaped = path.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{}\"", escaped)
}

fn quote_sh_arg(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

pub fn get_home_dir(target: &SftpTarget) -> Result<String, String> {
    if let Ok(out) = run_sftp_batch(target, "pwd\n") {
        let text = String::from_utf8_lossy(&out);
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("Remote working directory:") {
                return Ok(rest.trim().to_string());
            }
        }
    }

    // Fallback to raw SSH channel if SFTP subsystem is unavailable
    let out = run_ssh_exec(target, "pwd")?;
    let text = String::from_utf8_lossy(&out);
    for line in text.lines().rev() {
        let t = line.trim();
        if t.starts_with('/') {
            return Ok(t.to_string());
        }
    }
    Ok("/".to_string())
}

pub fn list_dir(target: &SftpTarget, dir_path: &str) -> Result<Vec<RemoteFileEntry>, String> {
    let normalized = if dir_path.trim().is_empty() {
        "/"
    } else {
        dir_path.trim()
    };

    let batch = format!("ls -la {}\n", quote_sftp_arg(normalized));
    let raw_out = match run_sftp_batch(target, &batch) {
        Ok(out) => out,
        Err(_) => {
            // Fallback to SSH `LC_ALL=C ls -la` so column layout matches POSIX standard
            let cmd = format!("LC_ALL=C ls -la -- {}", quote_sh_arg(normalized));
            run_ssh_exec(target, &cmd)?
        }
    };

    let (text, _) = detect_and_decode_file(&raw_out);

    let mut entries = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("sftp>")
            || trimmed.starts_with("total ")
        {
            continue;
        }
        if let Some(entry) = parse_ls_line(trimmed, normalized) {
            if entry.name == "." || entry.name == ".." {
                continue;
            }
            entries.push(entry);
        }
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

fn parse_ls_line(line: &str, parent_dir: &str) -> Option<RemoteFileEntry> {
    let mut parts = line.split_whitespace();
    let perms = parts.next()?;
    if perms.len() < 10 {
        return None;
    }
    let first_ch = perms.chars().next()?;
    if !matches!(first_ch, '-' | 'd' | 'l' | 'c' | 'b' | 'p' | 's') {
        return None;
    }

    let _links = parts.next()?;
    let _owner = parts.next()?;
    let _group = parts.next()?;
    let size_str = parts.next()?;
    let size = size_str.parse::<u64>().unwrap_or(0);
    let mon = parts.next()?;
    let day = parts.next()?;
    let time_or_year = parts.next()?;

    let mut rest = line;
    for token in [perms, _links, _owner, _group, size_str, mon, day, time_or_year] {
        if let Some(pos) = rest.find(token) {
            rest = &rest[pos + token.len()..];
        }
    }
    let raw_name = rest.trim_start();
    if raw_name.is_empty() {
        return None;
    }

    let is_symlink = first_ch == 'l';
    let name = if is_symlink {
        raw_name
            .split(" -> ")
            .next()
            .unwrap_or(raw_name)
            .to_string()
    } else {
        raw_name.to_string()
    };

    let full_path = if parent_dir == "/" {
        format!("/{}", name)
    } else {
        format!("{}/{}", parent_dir.trim_end_matches('/'), name)
    };

    Some(RemoteFileEntry {
        name,
        path: full_path,
        is_dir: first_ch == 'd',
        is_symlink,
        size,
        permissions: perms.to_string(),
        modified: format!("{} {} {}", mon, day, time_or_year),
    })
}

pub fn upload_file(
    app: &AppHandle,
    target: &SftpTarget,
    local_path: &str,
    remote_dir: &str,
    transfer_id: &str,
) -> Result<String, String> {
    let file_name = Path::new(local_path)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid local file path".to_string())?
        .to_string();
    let remote_dest = if remote_dir == "/" {
        format!("/{}", file_name)
    } else {
        format!("{}/{}", remote_dir.trim_end_matches('/'), file_name)
    };

    let mut file = File::open(local_path).map_err(|e| format!("无法打开本地文件: {}", e))?;
    let total_bytes = file.metadata().map(|m| m.len()).unwrap_or(0);

    let emit_progress = |transferred: u64, speed_bps: f64, done: bool| {
        let _ = app.emit(
            "sftp-transfer-progress",
            SftpTransferProgress {
                transfer_id: transfer_id.to_string(),
                direction: "upload".to_string(),
                file_name: file_name.clone(),
                transferred_bytes: transferred,
                total_bytes,
                speed_bps,
                done,
            },
        );
    };

    emit_progress(0, 0.0, false);

    // Primary path: 64KB chunked streaming over `ssh -T` for exact byte-level progress & speed
    let remote_cmd = format!("cat > {}", quote_sh_arg(&remote_dest));
    let mut cmd = build_ssh_cmd(target);
    cmd.arg(remote_cmd)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    if let Ok(mut child) = cmd.spawn() {
        let mut transferred: u64 = 0;
        let mut write_err: Option<String> = None;
        let start = Instant::now();
        let mut last_tick = start;
        let mut last_bytes: u64 = 0;
        let mut smooth_bps: f64 = 0.0;

        if let Some(mut stdin) = child.stdin.take() {
            let mut buf = [0u8; 65536];
            loop {
                match file.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if let Err(e) = stdin.write_all(&buf[..n]) {
                            write_err = Some(format!("写入远程流失败: {}", e));
                            break;
                        }
                        transferred += n as u64;
                        let now = Instant::now();
                        let dt = now.duration_since(last_tick);
                        if dt >= Duration::from_millis(120) {
                            let inst_bps =
                                (transferred - last_bytes) as f64 / dt.as_secs_f64().max(0.001);
                            smooth_bps = if smooth_bps == 0.0 {
                                inst_bps
                            } else {
                                smooth_bps * 0.6 + inst_bps * 0.4
                            };
                            emit_progress(transferred, smooth_bps, false);
                            last_tick = now;
                            last_bytes = transferred;
                        }
                    }
                    Err(e) => {
                        write_err = Some(format!("读取本地文件失败: {}", e));
                        break;
                    }
                }
            }
            let _ = stdin.flush();
        }

        if let Ok(output) = child.wait_with_output() {
            if write_err.is_none() && output.status.success() {
                let elapsed = start.elapsed().as_secs_f64().max(0.001);
                let avg_bps = transferred as f64 / elapsed;
                emit_progress(total_bytes.max(transferred), avg_bps, true);
                return Ok(remote_dest);
            }
            if transferred > 0 {
                emit_progress(transferred, 0.0, true);
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(write_err.unwrap_or_else(|| {
                    if stderr.is_empty() {
                        "上传文件失败".to_string()
                    } else {
                        stderr
                    }
                }));
            }
        }
    }

    // Fallback for SFTP-only servers (no shell `cat`): use sftp batch
    let batch = format!(
        "put {} {}\n",
        quote_sftp_arg(local_path),
        quote_sftp_arg(&remote_dest)
    );
    let start = Instant::now();
    let res = run_sftp_batch(target, &batch);
    let elapsed = start.elapsed().as_secs_f64().max(0.001);
    emit_progress(total_bytes, total_bytes as f64 / elapsed, true);
    res?;
    Ok(remote_dest)
}

pub fn download_file(
    app: &AppHandle,
    target: &SftpTarget,
    remote_path: &str,
    local_path: &str,
    expected_size: Option<u64>,
    transfer_id: &str,
) -> Result<(), String> {
    let file_name = Path::new(remote_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(remote_path)
        .to_string();
    let total_bytes = expected_size.unwrap_or(0);

    let emit_progress = |transferred: u64, speed_bps: f64, done: bool| {
        let _ = app.emit(
            "sftp-transfer-progress",
            SftpTransferProgress {
                transfer_id: transfer_id.to_string(),
                direction: "download".to_string(),
                file_name: file_name.clone(),
                transferred_bytes: transferred,
                total_bytes,
                speed_bps,
                done,
            },
        );
    };

    emit_progress(0, 0.0, false);

    // Primary path: 64KB chunked streaming over `ssh -T` for exact byte-level progress & speed
    let remote_cmd = format!("cat -- {}", quote_sh_arg(remote_path));
    let mut cmd = build_ssh_cmd(target);
    cmd.arg(remote_cmd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Ok(mut child) = cmd.spawn() {
        let mut file =
            File::create(local_path).map_err(|e| format!("无法创建本地文件: {}", e))?;
        let mut transferred: u64 = 0;
        let mut io_err: Option<String> = None;
        let start = Instant::now();
        let mut last_tick = start;
        let mut last_bytes: u64 = 0;
        let mut smooth_bps: f64 = 0.0;

        if let Some(mut stdout) = child.stdout.take() {
            let mut buf = [0u8; 65536];
            loop {
                match stdout.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if let Err(e) = file.write_all(&buf[..n]) {
                            io_err = Some(format!("写入本地文件失败: {}", e));
                            break;
                        }
                        transferred += n as u64;
                        let now = Instant::now();
                        let dt = now.duration_since(last_tick);
                        if dt >= Duration::from_millis(120) {
                            let inst_bps =
                                (transferred - last_bytes) as f64 / dt.as_secs_f64().max(0.001);
                            smooth_bps = if smooth_bps == 0.0 {
                                inst_bps
                            } else {
                                smooth_bps * 0.6 + inst_bps * 0.4
                            };
                            emit_progress(transferred, smooth_bps, false);
                            last_tick = now;
                            last_bytes = transferred;
                        }
                    }
                    Err(e) => {
                        io_err = Some(format!("读取远程流失败: {}", e));
                        break;
                    }
                }
            }
            let _ = file.flush();
        }
        drop(file);

        if let Ok(output) = child.wait_with_output() {
            if io_err.is_none() && output.status.success() {
                let elapsed = start.elapsed().as_secs_f64().max(0.001);
                let avg_bps = transferred as f64 / elapsed;
                emit_progress(transferred, avg_bps, true);
                return Ok(());
            }
            if transferred > 0 {
                emit_progress(transferred, 0.0, true);
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(io_err.unwrap_or_else(|| {
                    if stderr.is_empty() {
                        "下载文件失败".to_string()
                    } else {
                        stderr
                    }
                }));
            }
        }
    }

    // Fallback for SFTP-only servers
    let batch = format!(
        "get {} {}\n",
        quote_sftp_arg(remote_path),
        quote_sftp_arg(local_path)
    );
    let start = Instant::now();
    let res = run_sftp_batch(target, &batch);
    let elapsed = start.elapsed().as_secs_f64().max(0.001);
    let final_size = std::fs::metadata(local_path)
        .map(|m| m.len())
        .unwrap_or(total_bytes);
    emit_progress(final_size, final_size as f64 / elapsed, true);
    res?;
    Ok(())
}

pub fn mkdir(target: &SftpTarget, remote_path: &str) -> Result<(), String> {
    let batch = format!("mkdir {}\n", quote_sftp_arg(remote_path));
    if run_sftp_batch(target, &batch).is_ok() {
        return Ok(());
    }
    let remote_cmd = format!("mkdir -p -- {}", quote_sh_arg(remote_path));
    run_ssh_exec(target, &remote_cmd)?;
    Ok(())
}

pub fn delete_entry(target: &SftpTarget, remote_path: &str, is_dir: bool) -> Result<(), String> {
    let op = if is_dir { "rmdir" } else { "rm" };
    let batch = format!("{} {}\n", op, quote_sftp_arg(remote_path));
    if run_sftp_batch(target, &batch).is_ok() {
        return Ok(());
    }
    let remote_cmd = if is_dir {
        format!("rmdir -- {}", quote_sh_arg(remote_path))
    } else {
        format!("rm -f -- {}", quote_sh_arg(remote_path))
    };
    run_ssh_exec(target, &remote_cmd)?;
    Ok(())
}

/// Non-intrusive remote (via ControlMaster) or local shell Tab-completion
/// for the BroadcastBar command input. Supports commands, paths, `~`, and GBK filenames.
pub fn complete_command_token(
    target: Option<&SftpTarget>,
    cwd: Option<&str>,
    token: &str,
    is_first_word: bool,
) -> Result<Vec<String>, String> {
    let cwd_str = cwd.unwrap_or("~");
    let bash_script = if is_first_word && !token.contains('/') {
        "compgen -c -- \"$2\" 2>/dev/null | sort -u | head -n 40"
    } else {
        "d=\"$1\"; [ \"$d\" = \"~\" ] && d=\"$HOME\"; [ \"${d#~/}\" != \"$d\" ] && d=\"$HOME/${d#~/}\"; [ -n \"$d\" ] && cd \"$d\" 2>/dev/null; t=\"$2\"; tilde=0; if [ \"$t\" = \"~\" ] || [ \"${t#~/}\" != \"$t\" ]; then tilde=1; t=\"$HOME${t#\\~}\"; fi; compgen -f -- \"$t\" 2>/dev/null | sort -u | head -n 40 | while IFS= read -r p; do out=\"$p\"; [ \"$tilde\" = \"1\" ] && out=\"~${p#\"$HOME\"}\"; if [ -d \"$p\" ]; then printf \"%s/\\n\" \"$out\"; else printf \"%s\\n\" \"$out\"; fi; done"
    };

    let raw_bytes = match target {
        Some(ssh_target) => {
            let remote_cmd = format!(
                "bash -c {} _ {} {}",
                quote_sh_arg(bash_script),
                quote_sh_arg(cwd_str),
                quote_sh_arg(token)
            );
            let mut cmd = build_ssh_cmd(ssh_target);
            cmd.arg(remote_cmd);
            let output = cmd
                .output()
                .map_err(|e| format!("补全查询失败: {}", e))?;
            output.stdout
        }
        None => {
            let output = Command::new("/bin/bash")
                .args(["-c", bash_script, "_", cwd_str, token])
                .output()
                .map_err(|e| format!("本机补全失败: {}", e))?;
            output.stdout
        }
    };

    let (decoded, _) = detect_and_decode_file(&raw_bytes);
    let results: Vec<String> = decoded
        .lines()
        .map(|l| l.trim_end_matches('\r').to_string())
        .filter(|l| !l.is_empty())
        .collect();
    Ok(results)
}

/// Runs a validated read-only diagnostic command over the shared SSH ControlMaster
/// (or locally when `target` is `None`), returning UTF-8 decoded output (auto-detecting GBK).
pub fn run_readonly_command(
    target: Option<&SftpTarget>,
    cwd: Option<&str>,
    shell_cmd: &str,
) -> Result<String, String> {
    let wrapped = if let Some(dir) = cwd {
        let trimmed = dir.trim();
        if !trimmed.is_empty() && trimmed != "~" {
            format!("cd {} 2>/dev/null; {}", quote_sh_arg(trimmed), shell_cmd)
        } else {
            shell_cmd.to_string()
        }
    } else {
        shell_cmd.to_string()
    };

    let output = match target {
        Some(ssh_target) => {
            let mut cmd = build_ssh_cmd(ssh_target);
            cmd.arg(&wrapped)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            cmd.output()
                .map_err(|e| format!("远程只读探针执行失败: {}", e))?
        }
        None => Command::new("/bin/sh")
            .args(["-c", &wrapped])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| format!("本机只读探针执行失败: {}", e))?,
    };

    let mut combined = output.stdout;
    if !output.stderr.is_empty() {
        if !combined.is_empty() && !combined.ends_with(b"\n") {
            combined.push(b'\n');
        }
        combined.extend_from_slice(&output.stderr);
    }

    // Hard cap at 16KB to protect terminal & LLM context
    const MAX_BYTES: usize = 16384;
    let truncated = combined.len() > MAX_BYTES;
    if truncated {
        combined.truncate(MAX_BYTES);
    }

    let (mut decoded, _) = detect_and_decode_file(&combined);
    if truncated {
        decoded.push_str("\n... [输出已截断至 16KB 上限]");
    }
    Ok(decoded)
}
