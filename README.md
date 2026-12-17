# MySSH

面向 macOS 的原生桌面 SSH 终端工具，基于 **Tauri v2 (Rust) + React 18 + TypeScript + Tailwind CSS + xterm.js** 构建。

针对多服务器日常运维、老旧 GBK/GB18030 编码生产环境、多终端协同以及生产故障安全排查等场景设计。

## 核心特性

### 1. 服务器管理与 `~/.ssh/config` 双向同步
- 自动读取并同步本机 `~/.ssh/config`，无需维护两套配置。
- 支持主机分组（默认折叠）、常用收藏、备注、别名、自定义用户、跳板机（`ProxyJump`）与私钥文件选择器。
- 内置连接测试与本机 SSH 公钥查看/一键复制窗口，方便快速配置免密登录。
- 复用 SSH `ControlMaster` 连接，并在退出应用或终端 `exit` 时自动清理子进程与复用通道，避免远端残留。

### 2. 自适应 UTF-8 / GBK (GB18030) 编码
- 连接时自动探测远端 `locale`，无需修改生产服务器（如老旧 Java 服务）的系统编码即可正常显示与编辑中文。
- 支持终端内嵌套 `ssh` 跳转时的实时编码流切换、双向输入转码（UTF-8 ↔ GBK）以及状态栏手动强制覆盖。

### 3. 本机终端、自由分屏与多端群发
- 支持一键打开 macOS 本机终端（`⌘T`）。
- 终端标签页支持上下左右拖拽自由分屏，独立保留各自的滚动历史。
- **多端群发（`⌘⇧B`）**：支持指定目标终端批量执行命令、实时按键同步、命令历史以及基于 `ControlMaster` 的远端/本地 `Tab` 自动补全。
- 状态栏实时展示按键到回显的端到端延迟（区分网络延迟与终端本地耗时），便于快速定位卡顿来源。

### 4. 可拖拽调节宽度的右侧浮岛抽屉
右侧辅助面板不参与终端分屏，且均支持拖动左边缘调节宽度（自动记忆，双击重置）：
- **SFTP 文件传输**：自动定位到当前终端所在目录（CWD），支持目录浏览、上传、下载、新建目录、删除，并提供实时进度条、传输速率与剩余时间显示。
- **快捷命令片段**：按分类管理常用运维命令（默认折叠），支持一键插入或执行。
- **AI 排查助手**：接入兼容 OpenAI 协议的网关（如 `new-api`），同时支持公网模型与手动填写的本地部署模型。
  - **严格只读安全边界**：禁止自动执行任何写操作，AI 建议的命令仅支持复制或插入终端（不自动回车）。
  - **Rust 侧分级脱敏**：自动脱敏密码、Token、私钥、JDBC 凭据、手机号/身份证号及自定义敏感词；公网模型额外启用可逆 IP 占位符映射（`<IP_1>`），避免暴露内网拓扑。
  - **按需只读探针**：默认关闭，开启后仅允许白名单内的只读诊断命令（系统负载、Java 进程/GC/线程、网络状态、日志尾行/检索），每次执行前展示实际命令并等待人工确认。
  - **可观测与会话管理**：支持 Markdown 渲染、实时 `tok/s` 与首字延迟（TTFT）统计、上下文窗口占用环图及「压缩并开新会话」。

### 5. 视觉与交互
- 跟随 macOS 系统浅色/深色模式，也支持手动切换。
- 支持选中文本右键直接复制、终端字号调节与搜索。

## 技术栈

- **桌面框架**：Tauri v2 (`src-tauri/`)
- **后端核心**：Rust（`portable-pty`、`encoding_rs`、`serde`）
- **前端界面**：React 18、TypeScript、Vite、Tailwind CSS、`lucide-react`
- **终端引擎**：`xterm.js`（`@xterm/addon-webgl`、`@xterm/addon-fit`、`@xterm/addon-search`、`@xterm/addon-web-links`）

## 目录结构

```text
myssh/
├── src/                        # React + TypeScript 前端
│   ├── components/
│   │   ├── Sidebar.tsx         # 左侧主机树与工具栏
│   │   ├── DockLayout.tsx      # 递归拖拽分屏布局
│   │   ├── TerminalPane.tsx    # xterm.js 终端与 WebGL 渲染
│   │   ├── StatusBar.tsx       # 状态栏（编码、延迟、抽屉开关）
│   │   ├── BroadcastBar.tsx    # 多端群发与 Tab 补全
│   │   ├── SftpPanel.tsx       # SFTP 文件传输抽屉
│   │   ├── SnippetsPanel.tsx   # 快捷命令片段抽屉
│   │   ├── AiPanel.tsx         # AI 排查助手抽屉
│   │   ├── HostModal.tsx       # 新增/编辑主机弹窗
│   │   └── PublicKeysModal.tsx # 本机 SSH 公钥查看弹窗
│   ├── latencyStore.ts         # 终端延迟外部状态存储
│   └── App.tsx
└── src-tauri/                  # Rust 后端
    └── src/
        ├── lib.rs              # Tauri 异步命令注册
        ├── pty_manager.rs      # PTY 会话管理、编码转换、延迟统计
        ├── ssh_config.rs       # ~/.ssh/config 与元数据读写
        ├── sftp_manager.rs     # 流式 SFTP 传输、Tab 补全、只读命令执行
        ├── ai_assistant.rs     # LLM 流式请求、分级脱敏、白名单只读探针
        ├── encoding.rs         # UTF-8 / GB18030 自适应解码
        └── cwd_tracker.rs      # 终端当前工作目录追踪
```

## 开发与构建

### 环境要求
- macOS（Apple Silicon 或 Intel）
- Node.js 18+
- Rust 工具链（`rustc` / `cargo`）与 Xcode Command Line Tools

### 本地开发

```bash
npm install
npm run tauri dev
```

### 运行后端单元测试

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

### 打包 macOS 应用

```bash
npx tauri build --bundles app
```

构建产物位于 `src-tauri/target/release/bundle/macos/MySSH.app`，可复制到 `/Applications/` 使用。

### GitHub Actions 自动编译与在线更新

项目已配置 `.github/workflows/release.yml` 与 Tauri v2 Updater：
1. 在 GitHub 仓库 `Settings → Secrets and variables → Actions` 中配置 `TAURI_SIGNING_PRIVATE_KEY`（对应 `tauri.conf.json` 中公钥的私钥内容）。
2. 更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 中的版本号并提交。
3. 推送版本标签即可自动编译 macOS 安装包并发布 Release（含 `latest.json` 与签名文件）：
   ```bash
   git tag v0.1.1 && git push origin v0.1.1
   ```
4. 客户端启动后会自动静默检查更新，也可在「偏好设置 → 软件更新」中手动检查并一键更新重启。

## 本地配置文件位置

MySSH 不会在项目目录内保存任何服务器凭据或 API Key，所有用户数据均保存在本机：
- SSH 主机配置：`~/.ssh/config`
- 分组/备注/收藏：`~/Library/Application Support/myssh/metadata.json`
- 快捷命令片段：`~/Library/Application Support/myssh/snippets.json`
- AI 网关配置：`~/Library/Application Support/myssh/ai_config.json`（文件权限 `0600`）
