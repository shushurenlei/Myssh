use encoding_rs::GB18030;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionEncodingMode {
    Auto,
    Utf8,
    Gbk,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EffectiveEncoding {
    Utf8,
    Gbk,
}

/// Streaming adaptive decoder for terminal PTY byte streams.
///
/// Key properties:
/// - Preserves all ASCII & ANSI escape sequences untouched.
/// - Buffers incomplete trailing multi-byte sequences across PTY read boundaries
///   so CJK characters split across packets are never corrupted.
/// - In `Auto` mode, transparently handles both UTF-8 and GBK/GB18030 output,
///   including GBK Java logs viewed on a UTF-8 server or vice versa.
pub struct AdaptiveDecoder {
    pub mode: SessionEncodingMode,
    /// Detected from remote `locale charmap` or stream heuristics.
    pub detected: EffectiveEncoding,
    /// True once remote locale probe explicitly confirmed the encoding.
    pub locale_confirmed: bool,
    pending: Vec<u8>,
}

impl AdaptiveDecoder {
    pub fn new(mode: SessionEncodingMode) -> Self {
        let detected = match mode {
            SessionEncodingMode::Gbk => EffectiveEncoding::Gbk,
            _ => EffectiveEncoding::Utf8,
        };
        Self {
            mode,
            detected,
            locale_confirmed: false,
            pending: Vec::new(),
        }
    }

    pub fn set_mode(&mut self, mode: SessionEncodingMode) {
        self.mode = mode;
        match mode {
            SessionEncodingMode::Utf8 => self.detected = EffectiveEncoding::Utf8,
            SessionEncodingMode::Gbk => self.detected = EffectiveEncoding::Gbk,
            SessionEncodingMode::Auto => {}
        }
    }

    pub fn set_detected_locale(&mut self, enc: EffectiveEncoding) {
        self.detected = enc;
        self.locale_confirmed = true;
    }

    pub fn effective_encoding(&self) -> EffectiveEncoding {
        match self.mode {
            SessionEncodingMode::Utf8 => EffectiveEncoding::Utf8,
            SessionEncodingMode::Gbk => EffectiveEncoding::Gbk,
            SessionEncodingMode::Auto => self.detected,
        }
    }

    /// Encode user keyboard/paste input (UTF-8 from xterm.js) into bytes for the remote PTY.
    pub fn encode_input(&self, text: &str) -> Vec<u8> {
        match self.effective_encoding() {
            EffectiveEncoding::Utf8 => text.as_bytes().to_vec(),
            EffectiveEncoding::Gbk => {
                // ASCII & ANSI escape sequences encode identically in GB18030.
                let (cow, _, _) = GB18030.encode(text);
                cow.into_owned()
            }
        }
    }

    /// Feed raw bytes read from the PTY and return decoded UTF-8 text for xterm.js,
    /// plus an optional `EffectiveEncoding` if auto-detection changed its mind.
    pub fn feed(&mut self, chunk: &[u8]) -> (String, Option<EffectiveEncoding>) {
        if chunk.is_empty() {
            return (String::new(), None);
        }

        let mut buf = Vec::with_capacity(self.pending.len() + chunk.len());
        buf.extend_from_slice(&self.pending);
        buf.extend_from_slice(chunk);
        self.pending.clear();

        // Check for incomplete trailing multi-byte sequence at the end of `buf`
        let split_at = self.find_safe_split(&buf);
        if split_at < buf.len() {
            self.pending.extend_from_slice(&buf[split_at..]);
            buf.truncate(split_at);
        }

        if buf.is_empty() {
            return (String::new(), None);
        }

        match self.mode {
            SessionEncodingMode::Utf8 => (String::from_utf8_lossy(&buf).into_owned(), None),
            SessionEncodingMode::Gbk => {
                let (cow, _, _) = GB18030.decode(&buf);
                (cow.into_owned(), None)
            }
            SessionEncodingMode::Auto => self.decode_auto(&buf),
        }
    }

    /// Split `buf` on control characters (< 0x20, such as ESC, CR, LF, BEL, BS)
    /// so each text run can be decoded independently without ANSI sequences
    /// interfering with UTF-8/GBK detection.
    fn decode_auto(&mut self, buf: &[u8]) -> (String, Option<EffectiveEncoding>) {
        let mut out = String::with_capacity(buf.len());
        let mut gbk_hits = 0usize;
        let mut utf8_cjk_hits = 0usize;

        let mut i = 0;
        while i < buf.len() {
            if buf[i] < 0x20 {
                out.push(buf[i] as char);
                i += 1;
                continue;
            }

            let start = i;
            while i < buf.len() && buf[i] >= 0x20 {
                i += 1;
            }
            let seg = &buf[start..i];

            // Fast path: pure ASCII segment
            if seg.is_ascii() {
                if let Ok(s) = std::str::from_utf8(seg) {
                    out.push_str(s);
                    continue;
                }
            }

            // Non-ASCII segment
            match std::str::from_utf8(seg) {
                Ok(valid_utf8) => {
                    let has_3byte_cjk = contains_cjk(valid_utf8);
                    if self.detected == EffectiveEncoding::Gbk && !has_3byte_cjk {
                        // On a confirmed GBK server, prefer GB18030 unless we see
                        // clear 3-byte UTF-8 CJK characters.
                        let (cow, _, _) = GB18030.decode(seg);
                        out.push_str(&cow);
                        gbk_hits += 1;
                    } else {
                        out.push_str(valid_utf8);
                        if has_3byte_cjk {
                            utf8_cjk_hits += 1;
                        }
                    }
                }
                Err(_) => {
                    // Not valid UTF-8 -> decode with GB18030 (superset of GBK/GB2312)
                    let (cow, _, _) = GB18030.decode(seg);
                    out.push_str(&cow);
                    gbk_hits += 1;
                }
            }
        }

        let mut changed = None;
        // Dynamically adapt effective encoding in Auto mode even across nested `ssh` hops:
        // e.g. UTF-8 bastion -> ssh into GBK server -> exit back to UTF-8 server.
        if gbk_hits > 0 && utf8_cjk_hits == 0 && self.detected != EffectiveEncoding::Gbk {
            self.detected = EffectiveEncoding::Gbk;
            changed = Some(EffectiveEncoding::Gbk);
        } else if utf8_cjk_hits > 0
            && gbk_hits == 0
            && self.detected != EffectiveEncoding::Utf8
        {
            self.detected = EffectiveEncoding::Utf8;
            changed = Some(EffectiveEncoding::Utf8);
        }

        (out, changed)
    }

    /// Find the largest prefix length that doesn't cut a multi-byte UTF-8 or GB18030 character.
    fn find_safe_split(&self, buf: &[u8]) -> usize {
        if buf.is_empty() {
            return 0;
        }
        // If last byte is ASCII (< 0x80), check if it could be part of a GB18030 4-byte or 2-byte
        // sequence: in GB18030, a 2-byte char ends with 0x40..0xFE, and a 4-byte char is
        // (0x81..0xFE)(0x30..0x39)(0x81..0xFE)(0x30..0x39).
        let len = buf.len();
        let last = buf[len - 1];

        // Control chars or spaces are always safe boundaries
        if last < 0x30 {
            return len;
        }

        match self.effective_encoding() {
            EffectiveEncoding::Utf8 if self.mode == SessionEncodingMode::Utf8 => {
                trim_incomplete_utf8(buf)
            }
            EffectiveEncoding::Gbk => trim_incomplete_gb18030(buf),
            EffectiveEncoding::Utf8 => {
                // Auto mode: check if the tail looks like an incomplete UTF-8 sequence.
                // However, if the preceding bytes are already invalid UTF-8, this chunk is
                // actually GBK/GB18030, so use GB18030 boundary detection instead!
                let utf8_split = trim_incomplete_utf8(buf);
                if utf8_split < len {
                    let prefix_start = buf[..utf8_split]
                        .iter()
                        .rposition(|&b| b < 0x20)
                        .map(|p| p + 1)
                        .unwrap_or(0);
                    if std::str::from_utf8(&buf[prefix_start..utf8_split]).is_err() {
                        return trim_incomplete_gb18030(buf);
                    }
                    let tail = &buf[utf8_split..];
                    if tail.len() == 1 {
                        return utf8_split;
                    }
                    if tail.len() == 2
                        && (0xE0..=0xEF).contains(&tail[0])
                        && (0x80..=0xBF).contains(&tail[1])
                    {
                        return utf8_split;
                    }
                }
                len
            }
        }
    }
}

fn contains_cjk(s: &str) -> bool {
    s.chars().any(|c| {
        let u = c as u32;
        (0x4E00..=0x9FFF).contains(&u)
            || (0x3400..=0x4DBF).contains(&u)
            || (0x3000..=0x303F).contains(&u)
            || (0xFF00..=0xFFEF).contains(&u)
    })
}

fn trim_incomplete_utf8(buf: &[u8]) -> usize {
    let len = buf.len();
    let check_start = len.saturating_sub(4);
    for idx in (check_start..len).rev() {
        let b = buf[idx];
        if b < 0x80 {
            return len;
        }
        // Lead byte?
        if b & 0xC0 != 0x80 {
            let expected_len = if b & 0xE0 == 0xC0 {
                2
            } else if b & 0xF0 == 0xE0 {
                3
            } else if b & 0xF8 == 0xF0 {
                4
            } else {
                return len;
            };
            let available = len - idx;
            if available < expected_len {
                return idx;
            } else {
                return len;
            }
        }
    }
    len
}

fn trim_incomplete_gb18030(buf: &[u8]) -> usize {
    // Walk backward from the last ASCII control byte (< 0x30) and simulate GB18030 state machine
    let len = buf.len();
    let scan_start = buf
        .iter()
        .rposition(|&b| b < 0x30)
        .map(|p| p + 1)
        .unwrap_or(0);

    let mut i = scan_start;
    while i < len {
        let b = buf[i];
        if b < 0x80 {
            i += 1;
        } else if (0x81..=0xFE).contains(&b) {
            if i + 1 >= len {
                // Dangling lead byte
                return i;
            }
            let b2 = buf[i + 1];
            if (0x40..=0xFE).contains(&b2) && b2 != 0x7F {
                i += 2;
            } else if (0x30..=0x39).contains(&b2) {
                if i + 3 >= len {
                    // Incomplete 4-byte GB18030 sequence
                    return i;
                }
                i += 4;
            } else {
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    len
}

/// Detect encoding of a file (for SFTP editor) and decode it to UTF-8.
/// Returns `(decoded_text, encoding_name)` where `encoding_name` is `"utf-8"` or `"gbk"`.
pub fn detect_and_decode_file(bytes: &[u8]) -> (String, String) {
    // UTF-8 BOM
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        if let Ok(s) = std::str::from_utf8(&bytes[3..]) {
            return (s.to_string(), "utf-8".to_string());
        }
    }

    if let Ok(s) = std::str::from_utf8(bytes) {
        return (s.to_string(), "utf-8".to_string());
    }

    let (cow, _, _) = GB18030.decode(bytes);
    (cow.into_owned(), "gbk".to_string())
}

/// Encode editor text back to target encoding (`"utf-8"` or `"gbk"`).
#[allow(dead_code)]
pub fn encode_file_content(text: &str, encoding: &str) -> Vec<u8> {
    if encoding.eq_ignore_ascii_case("gbk")
        || encoding.eq_ignore_ascii_case("gb18030")
        || encoding.eq_ignore_ascii_case("gb2312")
    {
        let (cow, _, _) = GB18030.encode(text);
        cow.into_owned()
    } else {
        text.as_bytes().to_vec()
    }
}

/// Parse `locale charmap` or `$LANG` output into an `EffectiveEncoding`.
pub fn parse_remote_locale(output: &str) -> Option<EffectiveEncoding> {
    let upper = output.to_uppercase();
    if upper.contains("GBK")
        || upper.contains("GB18030")
        || upper.contains("GB2312")
        || upper.contains("EUC-CN")
        || upper.contains("EUCCN")
    {
        Some(EffectiveEncoding::Gbk)
    } else if upper.contains("UTF-8") || upper.contains("UTF8") {
        Some(EffectiveEncoding::Utf8)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_auto_decode_gbk_and_utf8_mixed() {
        let mut dec = AdaptiveDecoder::new(SessionEncodingMode::Auto);

        // UTF-8 Chinese text
        let (out1, _) = dec.feed("你好世界\r\n".as_bytes());
        assert_eq!(out1, "你好世界\r\n");

        // GBK encoded Chinese text with ANSI color codes
        let (gbk_bytes, _, _) = GB18030.encode("服务器Java日志启动成功");
        let mut payload = b"\x1b[32m".to_vec();
        payload.extend_from_slice(&gbk_bytes);
        payload.extend_from_slice(b"\x1b[0m\r\n");

        let (out2, changed) = dec.feed(&payload);
        assert_eq!(out2, "\x1b[32m服务器Java日志启动成功\x1b[0m\r\n");
        assert_eq!(changed, Some(EffectiveEncoding::Gbk));
    }

    #[test]
    fn test_split_gbk_char_across_chunks() {
        let mut dec = AdaptiveDecoder::new(SessionEncodingMode::Gbk);
        let (gbk_bytes, _, _) = GB18030.encode("中文测试");
        // Split right in the middle of the second Chinese char (3 bytes + rest)
        let (part1, _) = dec.feed(&gbk_bytes[..3]);
        let (part2, _) = dec.feed(&gbk_bytes[3..]);
        assert_eq!(format!("{}{}", part1, part2), "中文测试");
    }

    #[test]
    fn test_split_utf8_char_across_chunks() {
        let mut dec = AdaptiveDecoder::new(SessionEncodingMode::Auto);
        let bytes = "配置管理".as_bytes();
        // Split inside 3-byte UTF-8 char
        let (p1, _) = dec.feed(&bytes[..4]);
        let (p2, _) = dec.feed(&bytes[4..]);
        assert_eq!(format!("{}{}", p1, p2), "配置管理");
    }

    #[test]
    fn test_file_roundtrip_gbk() {
        let original = "server.name=生产环境应用\napp.desc=测试配置\n";
        let encoded = encode_file_content(original, "gbk");
        assert!(std::str::from_utf8(&encoded).is_err());

        let (decoded, enc) = detect_and_decode_file(&encoded);
        assert_eq!(enc, "gbk");
        assert_eq!(decoded, original);
    }

    #[test]
    fn test_nested_ssh_hop_switches_encoding_dynamically() {
        let mut dec = AdaptiveDecoder::new(SessionEncodingMode::Auto);
        // Initial server confirmed as UTF-8 via locale probe
        dec.set_detected_locale(EffectiveEncoding::Utf8);
        assert_eq!(dec.effective_encoding(), EffectiveEncoding::Utf8);

        // User ssh's into a GBK server -> GBK output appears
        let (gbk_bytes, _, _) = GB18030.encode("欢迎登录生产节点");
        let (out, changed) = dec.feed(&gbk_bytes);
        assert_eq!(out, "欢迎登录生产节点");
        assert_eq!(changed, Some(EffectiveEncoding::Gbk));
        assert_eq!(dec.effective_encoding(), EffectiveEncoding::Gbk);

        // Input typed now encodes as GBK
        let encoded_input = dec.encode_input("测试");
        let (expected_gbk, _, _) = GB18030.encode("测试");
        assert_eq!(encoded_input, expected_gbk.as_ref());

        // User exits back to UTF-8 server -> UTF-8 Chinese output appears
        let (out2, changed2) = dec.feed("已返回跳板机".as_bytes());
        assert_eq!(out2, "已返回跳板机");
        assert_eq!(changed2, Some(EffectiveEncoding::Utf8));
        assert_eq!(dec.effective_encoding(), EffectiveEncoding::Utf8);
    }

    #[test]
    fn test_parse_remote_locale() {
        assert_eq!(parse_remote_locale("GBK\n"), Some(EffectiveEncoding::Gbk));
        assert_eq!(
            parse_remote_locale("zh_CN.GB18030"),
            Some(EffectiveEncoding::Gbk)
        );
        assert_eq!(
            parse_remote_locale("en_US.UTF-8"),
            Some(EffectiveEncoding::Utf8)
        );
        assert_eq!(parse_remote_locale("POSIX"), None);
    }
}
