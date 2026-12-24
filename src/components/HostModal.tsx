import React, { useState } from "react";
import {
  confirm as confirmDialog,
  open as openDialog,
} from "@tauri-apps/plugin-dialog";
import {
  X,
  Server,
  Trash2,
  FolderOpen,
  KeyRound,
  PlugZap,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api } from "../api";
import { CustomSelect } from "./CustomSelect";
import type {
  CustomHostEntry,
  EncodingPreference,
  HostMetadata,
  SshHostConfig,
} from "../types";

interface HostModalProps {
  mode: "edit" | "add";
  host?: SshHostConfig;
  existingGroups: string[];
  existingKeys: string[];
  onClose: () => void;
  onSaveMetadata: (hostKey: string, meta: HostMetadata) => void;
  onAddCustom: (entry: CustomHostEntry, meta: HostMetadata) => void;
  onDeleteCustom?: (hostKey: string) => void;
}

export const HostModal: React.FC<HostModalProps> = ({
  mode,
  host,
  existingGroups,
  existingKeys,
  onClose,
  onSaveMetadata,
  onAddCustom,
  onDeleteCustom,
}) => {
  const [hostKey, setHostKey] = useState(host?.host ?? "");
  const [hostName, setHostName] = useState(host?.hostName ?? "");
  const [user, setUser] = useState(host?.user ?? "root");
  const [port, setPort] = useState(String(host?.port ?? 22));
  const [identityFile, setIdentityFile] = useState(host?.identityFile ?? "");
  const [proxyJump, setProxyJump] = useState(host?.proxyJump ?? "");

  const [displayName, setDisplayName] = useState(host?.displayName ?? "");
  const initialGroup = host?.group ?? existingGroups[0] ?? "常用服务器";
  const [group, setGroup] = useState(initialGroup);
  const [isCustomGroup, setIsCustomGroup] = useState(
    existingGroups.length > 0 && !existingGroups.includes(initialGroup)
  );
  const [notes, setNotes] = useState(host?.notes ?? "");
  const [encoding, setEncoding] = useState<EncodingPreference>(
    host?.encoding ?? "auto"
  );
  const [favorite, setFavorite] = useState(host?.favorite ?? false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleTestConnection = async () => {
    const cleanHostName = hostName.trim();
    if (mode === "add" && !cleanHostName) {
      setTestResult({ ok: false, message: "请先填写 IP / 主机名" });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await api.testSshConnection({
        host: mode === "edit" && host ? host.host : cleanHostName,
        hostName: cleanHostName || host?.hostName || null,
        user: user.trim() || "root",
        port: Number(port) || 22,
        identityFile: identityFile.trim() || null,
        proxyJump: proxyJump.trim() || null,
        fromSshConfig: mode === "edit" && Boolean(host?.fromSshConfig),
      });
      setTestResult({ ok: true, message: msg });
    } catch (err) {
      setTestResult({ ok: false, message: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handlePickKeyFile = async () => {
    try {
      const selected = await openDialog({
        multiple: false,
        title: "选择 SSH 私钥文件",
      });
      if (selected && typeof selected === "string") {
        setIdentityFile(selected);
      }
    } catch (err) {
      console.error("Failed to pick identity file:", err);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const meta: HostMetadata = {
      displayName: displayName.trim() || null,
      group: group.trim() || "未分组",
      notes: notes.trim(),
      encoding,
      favorite,
      user: user.trim() || "root",
      identityFile: identityFile.trim() || null,
    };

    if (mode === "edit" && host) {
      onSaveMetadata(host.host, meta);
    } else {
      const cleanHostName = hostName.trim();
      if (!cleanHostName) return;
      const cleanUser = user.trim() || "root";
      const cleanPort = Number(port) || 22;
      const uniqueKey = `${cleanUser}@${cleanHostName}:${cleanPort}`;
      onAddCustom(
        {
          host: uniqueKey,
          hostName: cleanHostName,
          user: cleanUser,
          port: cleanPort,
          identityFile: identityFile.trim() || null,
          proxyJump: proxyJump.trim() || null,
        },
        meta
      );
    }
    onClose();
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/35 dark:bg-black/60 backdrop-blur-sm p-4">
      <div className="animate-modal-in w-full max-w-md rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between px-4 py-3 rounded-t-[14px] border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29]">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {mode === "edit"
                ? `编辑服务器信息 · ${host?.host}`
                : "添加新服务器"}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              显示名称 / 别名（方便记忆，不用背 IP）
            </label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="例如：生产-订单Java服务01"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none text-slate-900 dark:text-slate-100"
            />
          </div>

          {mode === "edit" && (
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">
                登录用户名（可覆盖 ~/.ssh/config 默认用户）
              </label>
              <input
                value={user}
                onChange={(e) => setUser(e.target.value)}
                placeholder="root / apps"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {mode === "add" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">
                    IP / 主机名 *
                  </label>
                  <input
                    required
                    value={hostName}
                    onChange={(e) => {
                      setHostName(e.target.value);
                      if (!hostKey) setHostKey(e.target.value);
                    }}
                    placeholder="192.168.1.10"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">
                    端口
                  </label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">
                    用户名
                  </label>
                  <input
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">
                    跳板机 (可选)
                  </label>
                  <input
                    value={proxyJump}
                    onChange={(e) => setProxyJump(e.target.value)}
                    placeholder="bastion.example.com"
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">
                  私钥路径 (可选)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    value={identityFile}
                    onChange={(e) => setIdentityFile(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handlePickKeyFile}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shrink-0"
                    title="从访达选择私钥文件"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>选择文件</span>
                  </button>
                </div>
                {existingKeys.length > 0 && (
                  <div className="flex items-center flex-wrap gap-1 mt-1.5">
                    <span className="text-[10px] text-slate-400">常用私钥:</span>
                    {existingKeys.map((k) => {
                      const shortName = k.split("/").pop() || k;
                      const active = identityFile === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setIdentityFile(k)}
                          title={k}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                            active
                              ? "bg-sky-50 dark:bg-sky-500/20 border-sky-300 dark:border-sky-500/50 text-sky-700 dark:text-sky-300"
                              : "bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                          }`}
                        >
                          <KeyRound className="w-2.5 h-2.5" />
                          <span>{shortName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {mode === "edit" && (
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">
                私钥路径 (可选)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  value={identityFile}
                  onChange={(e) => setIdentityFile(e.target.value)}
                  placeholder="~/.ssh/id_ed25519"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handlePickKeyFile}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shrink-0"
                  title="从访达选择私钥文件"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>选择文件</span>
                </button>
              </div>
              {existingKeys.length > 0 && (
                <div className="flex items-center flex-wrap gap-1 mt-1.5">
                  <span className="text-[10px] text-slate-400">常用私钥:</span>
                  {existingKeys.map((k) => {
                    const shortName = k.split("/").pop() || k;
                    const active = identityFile === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setIdentityFile(k)}
                        title={k}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                          active
                            ? "bg-sky-50 dark:bg-sky-500/20 border-sky-300 dark:border-sky-500/50 text-sky-700 dark:text-sky-300"
                            : "bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                        }`}
                      >
                        <KeyRound className="w-2.5 h-2.5" />
                        <span>{shortName}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">
                分组
              </label>
              {isCustomGroup || existingGroups.length === 0 ? (
                <div className="flex items-center gap-1">
                  <input
                    autoFocus={isCustomGroup}
                    value={group}
                    onChange={(e) => setGroup(e.target.value)}
                    placeholder="输入新分组名称"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none text-slate-900 dark:text-slate-100"
                  />
                  {existingGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCustomGroup(false);
                        setGroup(existingGroups[0]);
                      }}
                      className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0"
                      title="返回选择已有分组"
                    >
                      选择
                    </button>
                  )}
                </div>
              ) : (
                <CustomSelect
                  value={group}
                  options={existingGroups.map((g) => ({
                    value: g,
                    label: g,
                  }))}
                  onChange={(val) => setGroup(val)}
                  footerAction={{
                    label: "新建自定义分组...",
                    onClick: () => {
                      setIsCustomGroup(true);
                      setGroup("");
                    },
                  }}
                />
              )}
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">
                默认终端编码
              </label>
              <CustomSelect
                value={encoding}
                options={[
                  { value: "auto", label: "自适应 (UTF-8 / GBK)" },
                  { value: "utf8", label: "UTF-8" },
                  { value: "gbk", label: "GBK / GB18030" },
                ]}
                onChange={(val) => setEncoding(val as EncodingPreference)}
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              备注说明
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="例如：旧版账务核心 Java 节点，系统编码为 GBK"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0d111a] border border-slate-300 dark:border-slate-700 focus:border-sky-500 outline-none text-slate-900 dark:text-slate-100 resize-none"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={favorite}
              onChange={(e) => setFavorite(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sky-600"
            />
            <span>置顶到「常用收藏」</span>
          </label>

          {testResult && (
            <div
              className={`flex items-start gap-2 px-3 py-2 rounded-lg border text-[11px] leading-relaxed ${
                testResult.ok
                  ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200"
                  : "bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              )}
              <span className="break-all font-mono">{testResult.message}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={testing}
                onClick={handleTestConnection}
                className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                )}
                <span>{testing ? "测试中..." : "测试连接"}</span>
              </button>

              {mode === "edit" && host && onDeleteCustom && (
                <button
                  type="button"
                  onClick={async () => {
                    const msg = host.fromSshConfig
                      ? `确定要删除服务器 ${host.displayName || host.host} 吗？（将同时从 ~/.ssh/config 中移除该配置）`
                      : `确定要删除服务器 ${host.displayName || host.host} 吗？`;
                    const confirmed = await confirmDialog(msg, {
                      title: "确认删除服务器",
                      kind: "warning",
                      okLabel: "删除",
                      cancelLabel: "取消",
                    });
                    if (confirmed) {
                      onDeleteCustom(host.host);
                      onClose();
                    }
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  删除
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium"
              >
                保存
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
