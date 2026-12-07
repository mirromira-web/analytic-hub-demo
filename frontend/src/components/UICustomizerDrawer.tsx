"use client";

import React, { useState } from "react";
import { History, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { useUIConfig } from "@/context/UIConfigContext";

const QUICK_PROMPTS = [
  "Светлая тема Analytic HUB с синим акцентом #2563EB",
  "Тёплая песочная тема Sand с оранжевым акцентом",
  "Высококонтрастная светлая тема для презентации",
  "Светлая компактная тема с изумрудным акцентом и виджет рисков",
  "Сделай ночную тёмную тему с индиго акцентом",
];

export function UICustomizerDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { config, activeMeta, history, loading, sendChatCommand, rollbackVersion, resetConfig } =
    useUIConfig();
  const [input, setInput] = useState("");
  const [lastFeedback, setLastFeedback] = useState("");

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || loading) return;
    const prompt = input.trim();
    setInput("");
    const res = await sendChatCommand(prompt);
    setLastFeedback(`v${res.version}: ${res.explanation}`);
  }

  async function handleQuick(p: string) {
    if (loading) return;
    const res = await sendChatCommand(p);
    setLastFeedback(`v${res.version}: ${res.explanation}`);
  }

  return (
    <div className="fixed inset-0 z-[92] flex justify-end bg-black/25 backdrop-blur-[1px]">
      <div className="w-full max-w-md bg-white border-l border-[#E5E7EB] h-full flex flex-col shadow-2xl text-[#111827]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#2563EB]" />
            <h2 className="font-bold text-sm text-[#111827]">UI в чате (5 пресетов)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-4 bg-[#F8F9FB]">
          <div className="p-3 rounded-xl bg-white border border-[#E5E7EB] text-xs space-y-1 shadow-sm">
            <div className="font-bold text-[#111827]">
              Активный профиль: v{activeMeta?.version || 1} ({config.theme.preset} · {config.theme.density})
            </div>
            <div className="text-[#6B7280]">{activeMeta?.explanation || "Светлая тема по умолчанию"}</div>
            {lastFeedback && <div className="text-[#059669] font-semibold pt-1">✓ {lastFeedback}</div>}
          </div>

          <div>
            <div className="text-xs font-bold text-[#6B7280] uppercase mb-2">Пресеты и быстрые команды:</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleQuick(q)}
                  disabled={loading}
                  className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#EFF6FF] hover:border-[#93C5FD] border border-[#E5E7EB] text-[#111827] font-medium transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#6B7280] uppercase">
                <History className="w-3.5 h-3.5" />
                История версий UI
              </div>
              <button
                type="button"
                onClick={resetConfig}
                disabled={loading}
                className="flex items-center gap-1 text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
              >
                <RotateCcw className="w-3 h-3" />
                Сбросить
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {history.map((h) => (
                <div
                  key={h.version_id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-[#E5E7EB] text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#111827] truncate">
                      v{h.version}: {h.prompt}
                    </div>
                    <div className="text-[#6B7280] truncate">{h.explanation}</div>
                  </div>
                  {h.is_active ? (
                    <span className="shrink-0 px-2 py-0.5 rounded text-[10px] bg-[#DBEAFE] text-[#1D4ED8] font-bold">
                      Активна
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => rollbackVersion(h.version_id)}
                      className="shrink-0 px-2.5 py-1 rounded-md border border-[#D1D5DB] bg-[#F9FAFB] hover:bg-[#2563EB] hover:text-white text-[11px] font-semibold transition"
                    >
                      Откатить
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-3 border-t border-[#E5E7EB] bg-white flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Например: сделай песочную тему с синим акцентом..."
            className="flex-1 bg-[#F9FAFB] border border-[#D1D5DB] rounded-lg px-3 py-2 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#2563EB]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-3 py-2 rounded-lg text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
