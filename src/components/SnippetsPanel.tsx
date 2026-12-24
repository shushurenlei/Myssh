import React, { useMemo, useState } from "react";
import { confirm as confirmDialog } from "@tauri-apps/plugin-dialog";
import {
  Code2,
  Play,
  CornerDownLeft,
  Plus,
  Trash2,
  Pencil,
  X,
  Search,
  ChevronRight,
  Check,
} from "lucide-react";
import type { CommandSnippet } from "../types";
import { CustomSelect } from "./CustomSelect";

interface SnippetsPanelProps {
  snippets: CommandSnippet[];
  onSaveSnippets: (snippets: CommandSnippet[]) => void;
  onRunCommand: (command: string, execute: boolean) => void;
  onClose: () => void;
}

export const SnippetsPanel: React.FC<SnippetsPanelProps> = ({
  snippets,
  onSaveSnippets,
  onRunCommand,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<
    Record<string, boolean>
  >({});
  const [editing, setEditing] = useState<CommandSnippet | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [feedback, setFeedback] = useState<{
    id: string;
    type: "run" | "insert";
  } | null>(null);

  const triggerCommand = (snippet: CommandSnippet, execute: boolean) => {
    onRunCommand(snippet.command, execute);
    setFeedback({ id: snippet.id, type: execute ? "run" : "insert" });
    setTimeout(() => {
      setFeedback((curr) => (curr?.id === snippet.id ? null : curr));
    }, 1100);
  };

  const existingCategories = useMemo(
    () =>
      Array.from(
        new Set(snippets.map((s) => s.category?.trim() || "通用"))
      ).sort((a, b) => a.localeCompare(b, "zh-CN")),
    [snippets]
  );

  const filtered = snippets.filter((s) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      s.command.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
    );
  });

  const categories = Array.from(
    new Set(filtered.map((s) => s.category || "通用"))
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));

  const toggleCategory = (cat: string) => {
    setExpandedCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  const handleOpenNew = () => {
    const defaultCat = existingCategories[0] || "Java 运维";
    setIsNew(true);
    setIsCustomCategory(existingCategories.length === 0);
    setEditing({
      id: crypto.randomUUID(),
      title: "",
      category: defaultCat,
      command: "",
      description: "",
    });
  };

  const handleOpenEdit = (snippet: CommandSnippet) => {
    const cat = snippet.category?.trim() || "通用";
    setIsNew(false);
    setIsCustomCategory(
      existingCategories.length > 0 && !existingCategories.includes(cat)
    );
    setEditing({ ...snippet, category: cat });
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.title.trim() || !editing.command.trim()) return;
    const normalized: CommandSnippet = {
      ...editing,
      category: editing.category.trim() || "通用",
    };
    if (isNew) {
      onSaveSnippets([...snippets, normalized]);
    } else {
      onSaveSnippets(
        snippets.map((s) => (s.id === normalized.id ? normalized : s))
      );
    }
    setExpandedCategories((prev) => ({
      ...prev,
      [normalized.category]: true,
    }));
    setEditing(null);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await confirmDialog("确定删除这条快捷命令吗？", {
      title: "确认删除",
      kind: "warning",
      okLabel: "删除",
      cancelLabel: "取消",
    });
    if (!confirmed) return;
    onSaveSnippets(snippets.filter((s) => s.id !== id));
  };

  return (
    <div className="animate-drawer-in flex flex-col w-full h-full bg-white dark:bg-[#121722] min-w-0">
      <div className="flex items-center justify-between h-10 px-3.5 border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29] shrink-0">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            常用代码片段
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={handleOpenNew}
            className="btn-press flex items-center gap-1 px-2.5 py-1 rounded-[7px] bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold shrink-0"
          >
            <Plus className="w-3 h-3" />
            新建
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
            title="关闭快捷命令"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {editing ? (
        <form onSubmit={handleSaveEdit} className="p-3 space-y-2.5 text-xs">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              名称
            </label>
            <input
              required
              value={editing.title}
              onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              placeholder="例如：重启订单服务"
              className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-[#0c1018] border border-slate-300 dark:border-slate-700 focus:border-violet-500 outline-none text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              分类
            </label>
            {isCustomCategory || existingCategories.length === 0 ? (
              <div className="flex items-center gap-1">
                <input
                  autoFocus={isCustomCategory}
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({ ...editing, category: e.target.value })
                  }
                  placeholder="输入新分类名称"
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-[#0c1018] border border-slate-300 dark:border-slate-700 focus:border-violet-500 outline-none text-slate-900 dark:text-slate-100"
                />
                {existingCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomCategory(false);
                      setEditing({
                        ...editing,
                        category: existingCategories[0],
                      });
                    }}
                    className="px-2 py-1.5 rounded bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 shrink-0"
                    title="返回选择已有分类"
                  >
                    选择
                  </button>
                )}
              </div>
            ) : (
              <CustomSelect
                value={editing.category}
                options={existingCategories.map((cat) => ({
                  value: cat,
                  label: cat,
                }))}
                onChange={(val) => setEditing({ ...editing, category: val })}
                footerAction={{
                  label: "新建分类...",
                  onClick: () => {
                    setIsCustomCategory(true);
                    setEditing({ ...editing, category: "" });
                  },
                }}
              />
            )}
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              命令内容
            </label>
            <textarea
              required
              rows={3}
              value={editing.command}
              onChange={(e) =>
                setEditing({ ...editing, command: e.target.value })
              }
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="tail -n 200 -f /data/logs/app.log"
              className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-[#0c1018] border border-slate-300 dark:border-slate-700 focus:border-violet-500 outline-none font-mono text-slate-900 dark:text-slate-100 resize-none"
            />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              说明（可选）
            </label>
            <input
              value={editing.description}
              onChange={(e) =>
                setEditing({ ...editing, description: e.target.value })
              }
              className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-[#0c1018] border border-slate-300 dark:border-slate-700 focus:border-violet-500 outline-none text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-3 py-1 rounded bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-3 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white font-medium"
            >
              保存
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="p-2 border-b border-slate-200 dark:border-slate-800/70">
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-white dark:bg-[#0c1018] border border-slate-200 dark:border-slate-800">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索命令..."
                className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {categories.map((cat) => {
              const items = filtered.filter(
                (s) => (s.category || "通用") === cat
              );
              const isSearching = query.trim().length > 0;
              const expanded = isSearching || !!expandedCategories[cat];

              return (
                <div key={cat}>
                  <button
                    onClick={() => toggleCategory(cat)}
                    className="flex items-center justify-between w-full px-2 py-1.5 rounded-md text-[11px] font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                          expanded ? "rotate-90 text-violet-600 dark:text-violet-400" : ""
                        }`}
                      />
                      <span className="truncate">{cat}</span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                      {items.length}
                    </span>
                  </button>

                  {expanded && (
                    <div className="space-y-1.5 mt-1 mb-2">
                      {items.map((snippet) => (
                        <div
                          key={snippet.id}
                          className="group rounded-lg bg-white dark:bg-[#161b29] border border-slate-200 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700 p-2.5 transition-colors shadow-sm dark:shadow-none"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                              {snippet.title}
                            </span>
                            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                onClick={() => handleOpenEdit(snippet)}
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
                                title="编辑"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => handleDelete(snippet.id)}
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                                title="删除"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <pre className="text-[11px] font-mono text-sky-700 dark:text-sky-300/90 bg-slate-50 dark:bg-[#0d111a] border border-slate-100 dark:border-transparent rounded px-2 py-1 overflow-x-auto mb-1.5">
                            {snippet.command}
                          </pre>

                          {snippet.description && (
                            <p className="text-[10px] text-slate-500 mb-2">
                              {snippet.description}
                            </p>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => triggerCommand(snippet, true)}
                              className="btn-press flex-1 flex items-center justify-center gap-1 py-1 rounded bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium"
                            >
                              {feedback?.id === snippet.id &&
                              feedback.type === "run" ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  已执行
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3" />
                                  直接执行
                                </>
                              )}
                            </button>
                            <button
                              onClick={() => triggerCommand(snippet, false)}
                              className="btn-press flex-1 flex items-center justify-center gap-1 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px]"
                            >
                              {feedback?.id === snippet.id &&
                              feedback.type === "insert" ? (
                                <>
                                  <Check className="w-3 h-3 text-sky-500" />
                                  已插入
                                </>
                              ) : (
                                <>
                                  <CornerDownLeft className="w-3 h-3" />
                                  仅插入
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {categories.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-500">
                没有匹配的快捷命令
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
