import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  mono?: boolean;
}

interface CustomSelectProps {
  value: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "md";
  icon?: React.ReactNode;
  footerAction?: {
    label: string;
    onClick: () => void;
  };
  align?: "left" | "right";
  direction?: "down" | "up";
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = "请选择...",
  disabled = false,
  className = "",
  size = "md",
  icon,
  footerAction,
  align = "left",
  direction = "down",
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const heightClass = size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 rounded-[9px] border transition-all duration-150 select-none ${heightClass} ${
          disabled
            ? "opacity-50 cursor-not-allowed bg-slate-100 dark:bg-[#0F141E] border-slate-200 dark:border-[#222C3E]"
            : open
            ? "bg-white dark:bg-[#131924] border-blue-600 dark:border-blue-500 ring-2 ring-blue-500/15 dark:ring-blue-500/20 text-slate-900 dark:text-slate-100"
            : "bg-[#F8FAFC] dark:bg-[#0F141E] border-[#CBD5E1] dark:border-[#253046] hover:border-slate-400 dark:hover:border-slate-600 text-slate-800 dark:text-slate-100"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-blue-600 dark:text-blue-400">{icon}</span>}
          <span
            className={`truncate ${
              selected?.mono ? "font-mono" : ""
            } ${selected ? "" : "text-slate-400 dark:text-slate-500"}`}
          >
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            open
              ? "rotate-180 text-blue-600 dark:text-blue-400"
              : "text-slate-400 dark:text-slate-500"
          }`}
        />
      </button>

      {open && (
        <div
          className={`animate-pop-in absolute z-50 min-w-full w-max max-w-[320px] p-[5px] rounded-[11px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_12px_32px_rgba(15,23,42,0.14)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.55)] ${
            align === "right" ? "right-0" : "left-0"
          } ${direction === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
        >
          <div className="max-h-60 overflow-y-auto space-y-0.5">
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-[7px] text-left transition-colors ${
                    isSelected
                      ? "bg-[#EFF6FF] dark:bg-blue-500/15 text-[#1D4ED8] dark:text-blue-300"
                      : "text-slate-700 dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-[#1B2436]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs truncate ${
                          isSelected ? "font-semibold" : "font-normal"
                        } ${opt.mono ? "font-mono" : ""}`}
                      >
                        {opt.label}
                      </span>
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-slate-100 dark:bg-[#1E293B] text-slate-500 dark:text-slate-400 shrink-0">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    {opt.description && (
                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  )}
                </button>
              );
            })}
          </div>

          {footerAction && (
            <>
              <div className="my-1 border-t border-[#E2E8F0] dark:border-[#1F293B]" />
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  footerAction.onClick();
                }}
                className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-[#EFF6FF] dark:hover:bg-blue-500/15 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{footerAction.label}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
