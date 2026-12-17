/// Tracks the remote shell's current working directory from PTY output streams
/// without running any intrusive commands in the user's shell.
///
/// Detection priority:
/// 1. OSC 7 (`\x1b]7;file://host/path\x07`)
/// 2. OSC 0 / OSC 2 window title (`\x1b]0;user@host:/path\x07` or `user@host:~/path`)
/// 3. Visible shell prompt with full/home path (`user@host:/path$ `)
/// 4. Echoed `cd <dir>` commands (works even with Tab-completion!)
pub struct CwdTracker {
    current: Option<String>,
    previous: Option<String>,
    line_buf: String,
    osc_buf: String,
    in_osc: bool,
    saw_esc: bool,
}

impl CwdTracker {
    pub fn new() -> Self {
        Self {
            current: None,
            previous: None,
            line_buf: String::new(),
            osc_buf: String::new(),
            in_osc: false,
            saw_esc: false,
        }
    }

    /// Feed decoded UTF-8 terminal output and return `Some(new_cwd)` when changed.
    pub fn feed(&mut self, text: &str) -> Option<String> {
        let mut changed = None;

        for ch in text.chars() {
            if self.in_osc {
                if ch == '\x07' {
                    self.in_osc = false;
                    self.saw_esc = false;
                    let osc = std::mem::take(&mut self.osc_buf);
                    if let Some(p) = parse_osc_path(&osc) {
                        if self.update_cwd(p) {
                            changed = self.current.clone();
                        }
                    }
                } else if self.saw_esc && ch == '\\' {
                    self.in_osc = false;
                    self.saw_esc = false;
                    // Remove trailing ESC we didn't push
                    let osc = std::mem::take(&mut self.osc_buf);
                    if let Some(p) = parse_osc_path(&osc) {
                        if self.update_cwd(p) {
                            changed = self.current.clone();
                        }
                    }
                } else if ch == '\x1b' {
                    self.saw_esc = true;
                } else {
                    if self.saw_esc {
                        self.osc_buf.push('\x1b');
                        self.saw_esc = false;
                    }
                    if self.osc_buf.len() < 1024 {
                        self.osc_buf.push(ch);
                    }
                }
                continue;
            }

            if self.saw_esc {
                self.saw_esc = false;
                if ch == ']' {
                    self.in_osc = true;
                    self.osc_buf.clear();
                    continue;
                }
                // Not OSC, ignore ESC
            }

            if ch == '\x1b' {
                self.saw_esc = true;
                continue;
            }

            if ch == '\n' || ch == '\r' {
                if !self.line_buf.is_empty() {
                    let line = std::mem::take(&mut self.line_buf);
                    if let Some(p) = self.inspect_completed_line(&line) {
                        if self.update_cwd(p) {
                            changed = self.current.clone();
                        }
                    }
                }
            } else if ch == '\x08' || ch == '\x7f' {
                self.line_buf.pop();
            } else if !ch.is_control() && self.line_buf.len() < 1024 {
                self.line_buf.push(ch);
            }
        }

        // Also check current partial line for a prompt (e.g., `apps@host:/home/apps/appuser$ `)
        if !self.line_buf.is_empty() {
            let stripped = strip_ansi_csi(&self.line_buf);
            if let Some(p) = parse_prompt_path(&stripped) {
                if self.update_cwd(p) {
                    changed = self.current.clone();
                }
            }
        }

        changed
    }

    fn update_cwd(&mut self, new_path: String) -> bool {
        let normalized = normalize_path(&new_path);
        if self.current.as_deref() == Some(normalized.as_str()) {
            return false;
        }
        self.previous = self.current.clone();
        self.current = Some(normalized);
        true
    }

    fn inspect_completed_line(&self, raw_line: &str) -> Option<String> {
        let line = strip_ansi_csi(raw_line);
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }

        // Extract command after prompt marker `$ ` or `# ` (or bare `cd ...`)
        let cmd_part = if let Some(idx) = trimmed.find("$ ") {
            trimmed[idx + 2..].trim()
        } else if let Some(idx) = trimmed.find("# ") {
            trimmed[idx + 2..].trim()
        } else {
            trimmed
        };

        // Handle chained commands like `cd /home/apps/appuser && ls`
        let first_cmd = cmd_part
            .split("&&")
            .next()
            .unwrap_or(cmd_part)
            .split(';')
            .next()
            .unwrap_or(cmd_part)
            .trim();

        if first_cmd == "cd" {
            return Some("~".to_string());
        }

        if let Some(rest) = first_cmd.strip_prefix("cd ") {
            let arg = rest.trim();
            if arg.is_empty() || arg == "~" {
                return Some("~".to_string());
            }
            if arg == "-" {
                return self.previous.clone();
            }
            let unquoted = arg
                .trim_matches('"')
                .trim_matches('\'')
                .trim();
            if unquoted.is_empty() || unquoted.contains('$') || unquoted.contains('`') {
                return None;
            }
            return Some(resolve_relative(self.current.as_deref(), unquoted));
        }

        None
    }
}

fn parse_osc_path(osc: &str) -> Option<String> {
    // OSC 7: `7;file://hostname/path/to/dir`
    if let Some(rest) = osc.strip_prefix("7;") {
        if let Some(after_scheme) = rest.strip_prefix("file://") {
            if let Some(slash_idx) = after_scheme.find('/') {
                let raw_path = &after_scheme[slash_idx..];
                return Some(percent_decode(raw_path));
            }
        }
        return None;
    }

    // OSC 0 / OSC 2: `0;user@host:/home/apps/appuser` or `2;user@host:~/appuser`
    let payload = osc.strip_prefix("0;").or_else(|| osc.strip_prefix("2;"))?;
    if let Some(colon_idx) = payload.find(':') {
        let candidate = payload[colon_idx + 1..].trim();
        if candidate.starts_with('/') || candidate == "~" || candidate.starts_with("~/") {
            return Some(candidate.to_string());
        }
    }
    None
}

fn parse_prompt_path(line: &str) -> Option<String> {
    let trimmed = line.trim_end();
    if !(trimmed.ends_with('$') || trimmed.ends_with('#')) {
        return None;
    }
    let body = trimmed[..trimmed.len() - 1].trim_end();

    // Pattern 1: `user@host:/home/apps/appuser` or `user@host:~/appuser`
    if let Some(at_idx) = body.find('@') {
        let after_at = &body[at_idx + 1..];
        if let Some(colon_idx) = after_at.find(':') {
            let candidate = after_at[colon_idx + 1..].trim().trim_end_matches(']');
            if candidate.starts_with('/') || candidate == "~" || candidate.starts_with("~/") {
                return Some(candidate.to_string());
            }
        }
        // Pattern 2: `[user@host /home/apps/appuser]`
        if let Some(space_idx) = after_at.find(' ') {
            let candidate = after_at[space_idx + 1..].trim().trim_end_matches(']');
            if candidate.starts_with('/') || candidate == "~" || candidate.starts_with("~/") {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn strip_ansi_csi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '[' {
            // Check if this looks like a leftover CSI sequence `[01;32m`
            let mut lookahead = chars.clone();
            let mut is_csi = false;
            let mut count = 0;
            while let Some(nc) = lookahead.next() {
                count += 1;
                if nc.is_ascii_digit() || nc == ';' || nc == '?' {
                    if count > 16 {
                        break;
                    }
                    continue;
                }
                if nc.is_ascii_alphabetic() && count > 1 {
                    is_csi = true;
                }
                break;
            }
            if is_csi {
                for _ in 0..count {
                    chars.next();
                }
                continue;
            }
        }
        out.push(c);
    }
    out
}

fn resolve_relative(current: Option<&str>, target: &str) -> String {
    if target.starts_with('/') || target == "~" || target.starts_with("~/") {
        return normalize_path(target);
    }
    let base = current.unwrap_or("~");
    let combined = if base == "/" {
        format!("/{}", target)
    } else {
        format!("{}/{}", base.trim_end_matches('/'), target)
    };
    normalize_path(&combined)
}

fn normalize_path(path: &str) -> String {
    let trimmed = path.trim();
    if trimmed == "/" || trimmed == "~" {
        return trimmed.to_string();
    }

    let is_abs = trimmed.starts_with('/');
    let is_tilde = trimmed.starts_with("~/");

    let mut stack: Vec<&str> = Vec::new();
    let iter_str = if is_tilde { &trimmed[2..] } else { trimmed };

    for seg in iter_str.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if !stack.is_empty() {
                    stack.pop();
                }
            }
            other => stack.push(other),
        }
    }

    if is_tilde {
        if stack.is_empty() {
            "~".to_string()
        } else {
            format!("~/{}", stack.join("/"))
        }
    } else if is_abs {
        if stack.is_empty() {
            "/".to_string()
        } else {
            format!("/{}", stack.join("/"))
        }
    } else {
        stack.join("/")
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_osc0_title_tracking() {
        let mut tracker = CwdTracker::new();
        let cwd = tracker.feed("\x1b]0;apps@node01:/home/apps/appuser\x07[apps@node01 appuser]$ ");
        assert_eq!(cwd.as_deref(), Some("/home/apps/appuser"));
    }

    #[test]
    fn test_osc7_tracking() {
        let mut tracker = CwdTracker::new();
        let cwd = tracker.feed("\x1b]7;file://myhost/home/apps/appuser\x07");
        assert_eq!(cwd.as_deref(), Some("/home/apps/appuser"));
    }

    #[test]
    fn test_cd_command_tracking() {
        let mut tracker = CwdTracker::new();
        let c1 = tracker.feed("[apps@node01 ~]$ cd /home/apps/appuser/\r\n");
        assert_eq!(c1.as_deref(), Some("/home/apps/appuser"));

        let c2 = tracker.feed("[apps@node01 appuser]$ cd logs\r\n");
        assert_eq!(c2.as_deref(), Some("/home/apps/appuser/logs"));

        let c3 = tracker.feed("[apps@node01 logs]$ cd ..\r\n");
        assert_eq!(c3.as_deref(), Some("/home/apps/appuser"));
    }

    #[test]
    fn test_prompt_path_tracking() {
        let mut tracker = CwdTracker::new();
        let cwd = tracker.feed("apps@srv:/home/apps/appuser$ ");
        assert_eq!(cwd.as_deref(), Some("/home/apps/appuser"));
    }
}
