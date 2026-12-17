import React, { useEffect, useState } from "react";
import {
  X,
  KeyRound,
  Copy,
  Check,
  Terminal as TerminalIcon,
  RefreshCw,
  Loader2,
  FileCode2,
} from "lucide-react";
import { api } from "../api";
import type { SshPublicKeyInfo } from "../types";

interface PublicKeysModalProps {
  hasActiveTerminal: boolean;
  onSendToTerminal: (command: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

function buildAuthorizedKeysCmd(pubKey: string): string {
  const escaped = pubKey.replace(/'/g, "'\\''");
  return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${escaped}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
}

export const PublicKeysModal: React.FC<PublicKeysModalProps> = ({
  hasActiveTerminal,
  onSendToTerminal,
  onNotify,
  onClose,
}) => {
  const [keys, setKeys] = useState<SshPublicKeyInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadKeys = async () => {
    setLoading(true);
    try {
      const list = await api.listSshPublicKeys();
      setKeys(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, []);

  const copyText = async (id: string, text: string, toastText: string) => {
    try {
      await api.clipboardWrite(text);
    } catch {
      await navigator.clipboard?.writeText(text).catch(() => {});
    }
    setCopiedId(id);
    onNotify(toastText);
    setTimeout(() => {
      setCopiedId((curr) => (curr === id ? null : curr));
    }, 1500);
  };

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/35 dark:bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-xl max-h-[80vh] flex flex-col rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29] shrink-0">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              本机 SSH 公钥管理
            </span>
            <span className="text-[11px] text-slate-500">
              ({keys.length} 个可用公钥)
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={loadKeys}
              className="btn-press p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
              title="重新扫描公钥"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            已自动扫描 <code className="font-mono text-sky-600 dark:text-sky-400">~/.ssh/*.pub</code> 与{" "}
            <code className="font-mono text-sky-600 dark:text-sky-400">~/.ssh/config</code>{" "}
            中引用的密钥（若仅有私钥会自动提取对应公钥）。点击下方按钮可直接复制公钥或一键写入 Linux 服务器的{" "}
            <code className="font-mono">~/.ssh/authorized_keys</code>。
          </p>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>正在扫描本机 SSH 公钥...</span>
            </div>
          ) : keys.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              未检测到可用的 SSH 公钥，可在终端使用{" "}
              <code className="font-mono">ssh-keygen</code> 生成
            </div>
          ) : (
            keys.map((item) => {
              const rawId = `raw-${item.path}`;
              const cmdId = `cmd-${item.path}`;
              const authCmd = buildAuthorizedKeysCmd(item.publicKey);

              return (
                <div
                  key={item.path}
                  className="rounded-xl bg-slate-50/90 dark:bg-[#10141f] border border-slate-200 dark:border-slate-800 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {item.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[10px] shrink-0">
                        {item.keyType}
                      </span>
                    </div>
                  </div>

                  <div
                    className="text-[10px] font-mono text-slate-500 truncate"
                    title={item.path}
                  >
                    {item.path}
                  </div>

                  <div className="p-2 rounded-lg bg-white dark:bg-[#0a0d14] border border-slate-200/80 dark:border-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300 break-all max-h-16 overflow-y-auto select-all">
                    {item.publicKey}
                  </div>

                  <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                    <button
                      onClick={() =>
                        copyText(rawId, item.publicKey, `已复制公钥 ${item.name}`)
                      }
                      className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium"
                    >
                      {copiedId === rawId ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>已复制公钥</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制公钥</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() =>
                        copyText(
                          cmdId,
                          authCmd,
                          `已复制 Linux 一键写入命令 (${item.name})`
                        )
                      }
                      className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium"
                      title="复制可直接粘贴到 Linux 终端执行的一键追加 authorized_keys 命令"
                    >
                      {copiedId === cmdId ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          <span>已复制命令</span>
                        </>
                      ) : (
                        <>
                          <FileCode2 className="w-3.5 h-3.5 text-amber-500" />
                          <span>复制 Linux 写入命令</span>
                        </>
                      )}
                    </button>

                    {hasActiveTerminal && (
                      <button
                        onClick={() => {
                          onSendToTerminal(authCmd);
                          onNotify(`已向当前终端发送写入公钥命令 (${item.name})`);
                          onClose();
                        }}
                        className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium"
                        title="直接在当前打开的 Linux 终端中执行追加到 ~/.ssh/authorized_keys"
                      >
                        <TerminalIcon className="w-3.5 h-3.5" />
                        <span>写入当前终端</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
