"use client";

import React, { useState } from "react";
import { History, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { useUIConfig } from "@/context/UIConfigContext";

const QUICK_PROMPTS = [
  "Сделай светлую просторную тему с синим акцентом",
  "Тёмная компактная тема с изумрудным акцентом и добавь виджет рисков",
  "Перенеси Watchdog наверх и скрой симулятор",
  "Добавь виджет страниц Confluence и KPI в шапку",
  "Сверни сайдбар и подними предложения наверх",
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
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="w-full max-w-md bg-surface border-l border-subtle h-full flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-subtle">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-accent" />
            <h2 className="font-semibold text-sm">Настройка интерфейса в чате</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-elevated text-muted hover:text-primary"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          <div className="p-3 rounded-ui bg-elevated/60 border border-subtle text-xs space-y-1">
            <div className="font-medium text-primary">
              Активный профиль: v{activeMeta?.version || 1} ({config.theme.preset} ·{" "}
              {config.theme.density})
            </div>
            <div className="text-muted">{activeMeta?.explanation}</div>
            {lastFeedback && <div className="text-emerald-400 pt-1">{lastFeedback}</div>}
          </div>

          <div>
            <div className="text-xs font-medium text-muted mb-2">Быстрые команды:</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  onClick={() => handleQuick(q)}
                  disabled={loading}
                  className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-elevated hover:opacity-90 border border-subtle text-primary transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <History className="w-3.5 h-3.5" />
                История версий UI
              </div>
              <button
                onClick={resetConfig}
                disabled={loading}
                className="flex items-center gap-1 text-xs text-muted hover:text-primary"
              >
                <RotateCcw className="w-3 h-3" />
                Сбросить
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {history.map((h) => (
                <div
                  key={h.version_id}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-elevated/40 border border-subtle text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      v{h.version}: {h.prompt}
                    </div>
                    <div className="text-muted truncate">{h.explanation}</div>
                  </div>
                  {h.is_active ? (
                    <span className="shrink-0 px-2 py-0.5 rounded text-[10px] bg-accent/20 text-accent font-semibold">
                      Активна
                    </span>
                  ) : (
                    <button
                      onClick={() => rollbackVersion(h.version_id)}
                      className="shrink-0 px-2 py-1 rounded bg-elevated hover:bg-accent hover:text-white text-[11px]"
                    >
                      Откатить
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-3 border-t border-subtle flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Например: сделай тёмную компактную тему..."
            className="flex-1 bg-elevated border border-subtle rounded-lg px-3 py-2 text-sm text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-3 py-2 rounded-lg text-white text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
