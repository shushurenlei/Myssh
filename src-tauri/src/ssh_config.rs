use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EncodingPreference {
    Auto,
    Utf8,
    Gbk,
}

impl Default for EncodingPreference {
    fn default() -> Self {
        EncodingPreference::Auto
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostConfig {
    /// Primary SSH Host alias (first token after `Host `)
    pub host: String,
    /// Additional aliases on the same `Host` line, if any
    pub aliases: Vec<String>,
    pub host_name: String,
    pub user: String,
    pub port: u16,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
    /// True if imported from ~/.ssh/config, false if custom-added in MySSH
    pub from_ssh_config: bool,
    // User metadata merged from local store
    pub display_name: Option<String>,
    pub group: String,
    pub notes: String,
    pub encoding: EncodingPreference,
    pub favorite: bool,
    pub last_connected: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostMetadata {
    pub display_name: Option<String>,
    pub group: Option<String>,
    pub notes: Option<String>,
    pub encoding: Option<EncodingPreference>,
    pub favorite: Option<bool>,
    pub last_connected: Option<String>,
    pub user: Option<String>,
    pub identity_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomHostEntry {
    pub host: String,
    pub host_name: String,
    pub user: String,
    pub port: u16,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MetadataStore {
    pub hosts: HashMap<String, HostMetadata>,
    pub custom_hosts: Vec<CustomHostEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandSnippet {
    pub id: String,
    pub title: String,
    pub category: String,
    pub command: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshPublicKeyInfo {
    pub name: String,
    pub path: String,
    pub key_type: String,
    pub public_key: String,
}

pub fn config_dir() -> PathBuf {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("myssh");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn ssh_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".ssh")
        .join("config")
}

fn metadata_path() -> PathBuf {
    config_dir().join("metadata.json")
}

fn snippets_path() -> PathBuf {
    config_dir().join("snippets.json")
}

pub fn load_metadata() -> MetadataStore {
    let path = metadata_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(store) = serde_json::from_str::<MetadataStore>(&content) {
            return store;
        }
    }
    MetadataStore::default()
}

pub fn save_metadata(store: &MetadataStore) -> Result<(), String> {
    let path = metadata_path();
    let json = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Failed to write metadata: {}", e))
}

/// Parse `~/.ssh/config` content into a list of raw host entries.
pub fn parse_ssh_config_str(content: &str) -> Vec<SshHostConfig> {
    let mut results = Vec::new();
    let mut current: Option<SshHostConfig> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        // Split key and value (supports whitespace or '=' separator)
        let (key, val) = if let Some(idx) = line.find(|c: char| c.is_whitespace() || c == '=') {
            let k = &line[..idx];
            let v = line[idx..].trim_start_matches(|c: char| c.is_whitespace() || c == '=');
            (k.to_lowercase(), v.trim().to_string())
        } else {
            continue;
        };

        if key == "host" {
            if let Some(prev) = current.take() {
                results.push(prev);
            }
            let tokens: Vec<String> = val
                .split_whitespace()
                .map(|s| s.to_string())
                .collect();
            if tokens.is_empty() {
                continue;
            }
            // Skip wildcard-only blocks like `Host *`
            if tokens.iter().all(|t| t.contains('*') || t.contains('?')) {
                continue;
            }
            let primary = tokens[0].clone();
            let aliases = tokens[1..].to_vec();
            let default_group = infer_group(&primary);
            current = Some(SshHostConfig {
                host: primary.clone(),
                aliases,
                host_name: primary,
                user: "root".to_string(),
                port: 22,
                identity_file: None,
                proxy_jump: None,
                from_ssh_config: true,
                display_name: None,
                group: default_group,
                notes: String::new(),
                encoding: EncodingPreference::Auto,
                favorite: false,
                last_connected: None,
            });
        } else if let Some(ref mut entry) = current {
            match key.as_str() {
                "hostname" => {
                    entry.host_name = unquote(&val);
                    if entry.group == "未分组" {
                        entry.group = infer_group(&entry.host_name);
                    }
                }
                "user" => entry.user = unquote(&val),
                "port" => {
                    if let Ok(p) = val.parse::<u16>() {
                        entry.port = p;
                    }
                }
                "identityfile" => entry.identity_file = Some(unquote(&val)),
                "proxyjump" => entry.proxy_jump = Some(unquote(&val)),
                _ => {}
            }
        }
    }

    if let Some(last) = current.take() {
        results.push(last);
    }

    results
}

fn unquote(s: &str) -> String {
    let trimmed = s.trim();
    if (trimmed.starts_with('"') && trimmed.ends_with('"'))
        || (trimmed.starts_with('\'') && trimmed.ends_with('\''))
    {
        if trimmed.len() >= 2 {
            return trimmed[1..trimmed.len() - 1].to_string();
        }
    }
    trimmed.to_string()
}

/// Automatically group IPs by subnet prefix so 20+ servers are immediately tidy.
fn infer_group(host_or_ip: &str) -> String {
    let parts: Vec<&str> = host_or_ip.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok()) {
        if parts[0] == "10" || parts[0] == "192" || parts[0] == "172" {
            return format!("内网 {}.{}.{}.x", parts[0], parts[1], parts[2]);
        }
        return "公网服务器".to_string();
    }
    "未分组".to_string()
}

pub fn load_all_hosts() -> Result<Vec<SshHostConfig>, String> {
    let meta_store = load_metadata();
    let ssh_path = ssh_config_path();
    let mut hosts = if let Ok(content) = fs::read_to_string(&ssh_path) {
        parse_ssh_config_str(&content)
    } else {
        Vec::new()
    };

    // Append custom hosts not present in ~/.ssh/config
    for custom in &meta_store.custom_hosts {
        if !hosts.iter().any(|h| h.host == custom.host) {
            hosts.push(SshHostConfig {
                host: custom.host.clone(),
                aliases: vec![],
                host_name: custom.host_name.clone(),
                user: custom.user.clone(),
                port: custom.port,
                identity_file: custom.identity_file.clone(),
                proxy_jump: custom.proxy_jump.clone(),
                from_ssh_config: false,
                display_name: None,
                group: infer_group(&custom.host_name),
                notes: String::new(),
                encoding: EncodingPreference::Auto,
                favorite: false,
                last_connected: None,
            });
        }
    }

    // Merge local metadata overrides
    for host in &mut hosts {
        if let Some(meta) = meta_store.hosts.get(&host.host) {
            if let Some(ref dn) = meta.display_name {
                if !dn.trim().is_empty() {
                    host.display_name = Some(dn.clone());
                }
            }
            if let Some(ref g) = meta.group {
                if !g.trim().is_empty() {
                    host.group = g.clone();
                }
            }
            if let Some(ref n) = meta.notes {
                host.notes = n.clone();
            }
            if let Some(ref enc) = meta.encoding {
                host.encoding = enc.clone();
            }
            if let Some(fav) = meta.favorite {
                host.favorite = fav;
            }
            if let Some(ref lc) = meta.last_connected {
                host.last_connected = Some(lc.clone());
            }
            if let Some(ref u) = meta.user {
                if !u.trim().is_empty() {
                    host.user = u.trim().to_string();
                }
            }
            if let Some(ref key) = meta.identity_file {
                if !key.trim().is_empty() {
                    host.identity_file = Some(key.trim().to_string());
                }
            }
        }
    }

    Ok(hosts)
}

pub fn update_host_metadata(host: String, meta: HostMetadata) -> Result<Vec<SshHostConfig>, String> {
    let mut store = load_metadata();
    let host_key = host.clone();
    let entry = store.hosts.entry(host).or_default();
    if meta.display_name.is_some() {
        entry.display_name = meta.display_name;
    }
    if meta.group.is_some() {
        entry.group = meta.group;
    }
    if meta.notes.is_some() {
        entry.notes = meta.notes;
    }
    if meta.encoding.is_some() {
        entry.encoding = meta.encoding;
    }
    if meta.favorite.is_some() {
        entry.favorite = meta.favorite;
    }
    if meta.last_connected.is_some() {
        entry.last_connected = meta.last_connected;
    }
    if meta.user.is_some() {
        entry.user = meta.user.clone();
    }
    if meta.identity_file.is_some() {
        entry.identity_file = meta.identity_file.clone();
    }
    // Also keep custom_hosts entry in sync if this host was custom-added
    if let Some(custom) = store.custom_hosts.iter_mut().find(|c| c.host == host_key) {
        if let Some(ref u) = meta.user {
            if !u.trim().is_empty() {
                custom.user = u.trim().to_string();
            }
        }
        if let Some(ref key) = meta.identity_file {
            custom.identity_file = if key.trim().is_empty() {
                None
            } else {
                Some(key.trim().to_string())
            };
        }
    }
    save_metadata(&store)?;
    load_all_hosts()
}

pub fn mark_host_connected(host: &str) {
    let mut store = load_metadata();
    let entry = store.hosts.entry(host.to_string()).or_default();
    entry.last_connected = Some(chrono::Local::now().format("%Y-%m-%d %H:%M").to_string());
    let _ = save_metadata(&store);
}

pub fn add_custom_host(entry: CustomHostEntry, meta: Option<HostMetadata>) -> Result<Vec<SshHostConfig>, String> {
    let ssh_path = ssh_config_path();
    let existing_content = fs::read_to_string(&ssh_path).unwrap_or_default();
    let existing_hosts = parse_ssh_config_str(&existing_content);

    // Choose a clean ~/.ssh/config Host alias:
    // Use `host_name` directly if unused (so `ssh 192.0.2.20` / `scp ... 192.0.2.20:...` works!),
    // otherwise fall back to `<host_name>-<user>` (or `<host_name>-<user>-<port>`).
    let base_alias = entry.host_name.trim().to_string();
    let alias = if !existing_hosts.iter().any(|h| h.host == base_alias) {
        base_alias
    } else {
        let user_alias = format!("{}-{}", entry.host_name.trim(), entry.user.trim());
        if !existing_hosts.iter().any(|h| h.host == user_alias) {
            user_alias
        } else {
            format!("{}-{}-{}", entry.host_name.trim(), entry.user.trim(), entry.port)
        }
    };

    let block = format_ssh_config_block(&alias, &entry);
    let mut updated = existing_content;
    if !updated.is_empty() && !updated.ends_with('\n') {
        updated.push('\n');
    }
    if !updated.is_empty() {
        updated.push('\n');
    }
    updated.push_str(&block);

    if let Some(parent) = ssh_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&ssh_path, updated)
        .map_err(|e| format!("Failed to write ~/.ssh/config: {}", e))?;

    let mut store = load_metadata();
    store.custom_hosts.retain(|h| h.host != entry.host && h.host != alias);
    if let Some(m) = meta {
        store.hosts.insert(alias, m);
    }
    save_metadata(&store)?;
    load_all_hosts()
}

pub fn format_ssh_config_block(alias: &str, entry: &CustomHostEntry) -> String {
    let mut lines = vec![
        format!("Host {}", alias),
        format!("    HostName {}", entry.host_name.trim()),
        format!("    User {}", entry.user.trim()),
        format!("    Port {}", entry.port),
    ];
    if let Some(ref pj) = entry.proxy_jump {
        if !pj.trim().is_empty() {
            lines.push(format!("    ProxyJump {}", pj.trim()));
        }
    }
    if let Some(ref key) = entry.identity_file {
        if !key.trim().is_empty() {
            lines.push(format!("    IdentityFile {}", key.trim()));
        }
    }
    lines.push("    PubkeyAcceptedAlgorithms +ssh-rsa".to_string());
    lines.push("    HostKeyAlgorithms +ssh-rsa".to_string());
    lines.push("    ServerAliveInterval 60".to_string());
    lines.push("    ServerAliveCountMax 3".to_string());
    format!("{}\n", lines.join("\n"))
}

pub fn delete_host(host: &str) -> Result<Vec<SshHostConfig>, String> {
    let mut store = load_metadata();
    store.custom_hosts.retain(|h| h.host != host);
    store.hosts.remove(host);
    save_metadata(&store)?;

    // Also remove matching Host block from ~/.ssh/config if present
    let ssh_path = ssh_config_path();
    if let Ok(content) = fs::read_to_string(&ssh_path) {
        let updated = remove_host_from_ssh_config_str(&content, host);
        if updated != content {
            fs::write(&ssh_path, updated)
                .map_err(|e| format!("Failed to update ~/.ssh/config: {}", e))?;
        }
    }

    load_all_hosts()
}

/// Safely removes the `Host` block whose primary alias matches `target_host`,
/// leaving all other blocks and comments intact.
pub fn remove_host_from_ssh_config_str(content: &str, target_host: &str) -> String {
    let mut out_lines: Vec<&str> = Vec::new();
    let mut skipping = false;

    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        let is_host_header = if let Some(idx) =
            trimmed.find(|c: char| c.is_whitespace() || c == '=')
        {
            trimmed[..idx].eq_ignore_ascii_case("host")
        } else {
            false
        };

        if is_host_header {
            let val = trimmed
                .find(|c: char| c.is_whitespace() || c == '=')
                .map(|idx| {
                    trimmed[idx..]
                        .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
                        .trim()
                })
                .unwrap_or("");
            let first_token = val.split_whitespace().next().unwrap_or("");
            if first_token == target_host {
                skipping = true;
                // Trim redundant trailing blank lines right before the removed block
                while matches!(out_lines.last(), Some(&"")) {
                    out_lines.pop();
                }
                continue;
            } else {
                if skipping && !out_lines.is_empty() {
                    out_lines.push("");
                }
                skipping = false;
            }
        }

        if !skipping {
            out_lines.push(raw_line);
        }
    }

    let mut result = out_lines.join("\n");
    if content.ends_with('\n') && !result.is_empty() {
        result.push('\n');
    }
    result
}

pub fn default_snippets() -> Vec<CommandSnippet> {
    vec![
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "查看当前编码环境".into(),
            category: "系统诊断".into(),
            command: "locale && echo \"LANG=$LANG\"".into(),
            description: "检查当前服务器终端语言和字符集 (UTF-8 / GBK)".into(),
        },
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "查看 Java 进程".into(),
            category: "Java 运维".into(),
            command: "ps -ef | grep java | grep -v grep".into(),
            description: "列出所有正在运行的 Java 服务进程及启动参数".into(),
        },
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "JVM 进程简表 (jps)".into(),
            category: "Java 运维".into(),
            command: "jps -lmv".into(),
            description: "快速查看 JVM PID、主类与参数".into(),
        },
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "磁盘与内存使用".into(),
            category: "系统诊断".into(),
            command: "df -h && echo '---' && free -m".into(),
            description: "检查磁盘空间和内存占用情况".into(),
        },
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "查看监听端口".into(),
            category: "网络排查".into(),
            command: "ss -tulpn 2>/dev/null || netstat -tulpn".into(),
            description: "列出当前服务器所有 TCP/UDP 监听端口".into(),
        },
        CommandSnippet {
            id: Uuid::new_v4().to_string(),
            title: "实时追踪日志 (200行)".into(),
            category: "Java 运维".into(),
            command: "tail -n 200 -f ".into(),
            description: "输入日志文件路径后实时查看输出（点击“插入”即可补全路径）".into(),
        },
    ]
}

pub fn load_snippets() -> Vec<CommandSnippet> {
    let path = snippets_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(list) = serde_json::from_str::<Vec<CommandSnippet>>(&content) {
            return list;
        }
    }
    let defaults = default_snippets();
    let _ = save_snippets(&defaults);
    defaults
}

pub fn save_snippets(snippets: &[CommandSnippet]) -> Result<(), String> {
    let path = snippets_path();
    let json = serde_json::to_string_pretty(snippets).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Failed to save snippets: {}", e))
}

/// Discovers SSH public keys from `~/.ssh/*.pub` and every `IdentityFile`
/// referenced in `~/.ssh/config` / custom hosts (falling back to `ssh-keygen -y`
/// when only the private key exists).
pub fn list_public_keys() -> Vec<SshPublicKeyInfo> {
    use std::collections::HashSet;
    use std::path::Path;
    use std::process::{Command, Stdio};

    let mut results = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut candidate_files: Vec<PathBuf> = Vec::new();

    // 1. Collect IdentityFile paths from loaded hosts first (most relevant to user's servers)
    if let Ok(hosts) = load_all_hosts() {
        for h in hosts {
            if let Some(ref key_path) = h.identity_file {
                let expanded = if let Some(rest) = key_path.strip_prefix("~/") {
                    dirs::home_dir()
                        .unwrap_or_else(|| PathBuf::from("."))
                        .join(rest)
                } else {
                    PathBuf::from(key_path)
                };
                if !candidate_files.contains(&expanded) {
                    candidate_files.push(expanded);
                }
            }
        }
    }

    // 2. Collect ~/.ssh/*.pub
    if let Some(home) = dirs::home_dir() {
        let ssh_dir = home.join(".ssh");
        if let Ok(entries) = fs::read_dir(&ssh_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("pub")
                    && !candidate_files.contains(&p)
                {
                    candidate_files.push(p);
                }
            }
        }
    }

    for path in candidate_files {
        let pub_line: Option<(String, PathBuf)> = if path
            .extension()
            .and_then(|e| e.to_str())
            == Some("pub")
        {
            fs::read_to_string(&path)
                .ok()
                .and_then(|s| s.lines().find(|l| !l.trim().is_empty()).map(|l| (l.trim().to_string(), path.clone())))
        } else {
            // Check sibling `<key>.pub` first
            let sibling_pub = PathBuf::from(format!("{}.pub", path.to_string_lossy()));
            if sibling_pub.exists() {
                fs::read_to_string(&sibling_pub)
                    .ok()
                    .and_then(|s| {
                        s.lines()
                            .find(|l| !l.trim().is_empty())
                            .map(|l| (l.trim().to_string(), sibling_pub))
                    })
            } else if path.exists() {
                // Derive public key from private key without prompting for passphrase
                Command::new("/usr/bin/ssh-keygen")
                    .args(["-y", "-P", "", "-f"])
                    .arg(&path)
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null())
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| {
                        let s = String::from_utf8_lossy(&o.stdout);
                        s.lines()
                            .find(|l| !l.trim().is_empty())
                            .map(|l| (l.trim().to_string(), path.clone()))
                    })
            } else {
                None
            }
        };

        if let Some((public_key, resolved_path)) = pub_line {
            let key_type = public_key
                .split_whitespace()
                .next()
                .unwrap_or("ssh-key")
                .to_string();
            // Deduplicate by key body (type + base64)
            let dedup_id: String = public_key
                .split_whitespace()
                .take(2)
                .collect::<Vec<_>>()
                .join(" ");
            if seen_keys.insert(dedup_id) {
                let name = Path::new(&resolved_path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("id_rsa.pub")
                    .to_string();
                results.push(SshPublicKeyInfo {
                    name,
                    path: resolved_path.to_string_lossy().to_string(),
                    key_type,
                    public_key,
                });
            }
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ssh_config() {
        let sample = r#"
Host 192.0.2.1
    HostName 192.0.2.1
    User root
    Port 22
    IdentityFile /Users/demo/.ssh/id_ed25519
    PubkeyAcceptedAlgorithms +ssh-rsa

Host 198.51.100.42 myserver
    HostName 198.51.100.42
    User root
    Port 2222

Host 192.0.2.10
    HostName 192.0.2.10
    User apps
    ProxyJump 192.0.2.1
"#;
        let hosts = parse_ssh_config_str(sample);
        assert_eq!(hosts.len(), 3);
        assert_eq!(hosts[0].host, "192.0.2.1");
        assert_eq!(
            hosts[0].identity_file.as_deref(),
            Some("/Users/demo/.ssh/id_ed25519")
        );
        assert_eq!(hosts[1].aliases, vec!["myserver"]);
        assert_eq!(hosts[1].port, 2222);
        assert_eq!(hosts[2].proxy_jump.as_deref(), Some("192.0.2.1"));
        assert_eq!(hosts[2].user, "apps");

        let removed = remove_host_from_ssh_config_str(sample, "198.51.100.42");
        let after = parse_ssh_config_str(&removed);
        assert_eq!(after.len(), 2);
        assert_eq!(after[0].host, "192.0.2.1");
        assert_eq!(after[1].host, "192.0.2.10");
    }
}
