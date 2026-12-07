"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import type { ActionProposalItem, GrillingSessionItem, ProjectItem } from "@/lib/types";

const PERSONAS = [
  { key: "tech_lead", label: "Техлид / Архитектор" },
  { key: "security_auditor", label: "ИБ-аудитор" },
  { key: "business_owner", label: "Product Owner" },
] as const;

export function GrillingAndInterviewView({
  project,
  proposals = [],
  onRefresh,
  onGoHome,
}: {
  project: ProjectItem | null;
  proposals?: ActionProposalItem[];
  onRefresh: () => Promise<void>;
  onGoHome?: () => void;
}) {
  const [personaKey, setPersonaKey] = useState<(typeof PERSONAS)[number]["key"]>("tech_lead");
  const [replyByProp, setReplyByProp] = useState<Record<number, string>>({});
  const [session, setSession] = useState<GrillingSessionItem | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [busy, setBusy] = useState(false);

  const personaLabel = PERSONAS.find((p) => p.key === personaKey)?.label || "Техлид / Архитектор";
  const grillTasks = proposals.filter((p) => p.proposal_type === "grilling_ac");

  const handleSolveTask = async (prop: ActionProposalItem) => {
    if (prop.status !== "pending" || busy) return;
    setBusy(true);
    try {
      const answer = replyByProp[prop.id] ?? prop.payload?.suggestedAnswer ?? "";
      await api.approveProposal(prop.id, { answer }, "Зафиксировано в AC");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleStartSession = async () => {
    if (!project || busy) return;
    setBusy(true);
    try {
      const sess = await api.startGrilling({ project_id: project.id, mode: "chat", persona: personaKey });
      setSession(sess);
    } finally {
      setBusy(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !chatInput.trim() || busy) return;
    const text = chatInput.trim();
    setChatInput("");
    setBusy(true);
    try {
      const updated = await api.sendGrillingMessage(session.id, text);
      setSession(updated);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2.5 flex-wrap">
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
            >
              ← В основное окно
            </button>
          )}
          <span className="px-2.5 py-1 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] text-xs font-bold">
            {project?.code || "PROJECT"}
          </span>
          <h2 className="text-base font-bold text-[#111827]">Гриллинг / Интервью требований</h2>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {PERSONAS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPersonaKey(p.key)}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                personaKey === p.key
                  ? "bg-[#2563EB] text-white border-[#2563EB]"
                  : "bg-white text-[#374151] border-[#D1D5DB]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* AC Grilling Tasks */}
      <div className="space-y-3">
        {grillTasks.map((t) => {
          const done = t.status !== "pending";
          const reply = replyByProp[t.id] ?? t.payload?.suggestedAnswer ?? "";
          return (
            <div key={t.id} className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-[#D97706] uppercase">{personaLabel}</span>
                  <h3 className="text-sm font-bold text-[#111827]">{t.title}</h3>
                </div>
                <button
                  type="button"
                  disabled={done || busy}
                  onClick={() => handleSolveTask(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold text-white ${
                    done ? "bg-[#059669]" : "bg-[#2563EB]"
                  }`}
                >
                  {done ? "✓ Зафиксировано в AC" : "Зафиксировать в AC"}
                </button>
              </div>
              <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-lg p-3 text-sm text-[#1F2937]">
                {t.payload?.question || t.rationale}
              </div>
              <textarea
                rows={2}
                value={reply}
                onChange={(e) => setReplyByProp((prev) => ({ ...prev, [t.id]: e.target.value }))}
                className="w-full border border-[#D1D5DB] rounded-lg p-2.5 text-sm text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          );
        })}
      </div>

      {/* Live AI Grilling Chat */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-[#2563EB] uppercase">AI-интервьюер ({personaLabel})</div>
            <div className="text-sm font-bold text-[#111827]">
              Интерактивный гриллинг требований {session ? `· Покрытие AC ${session.coverage_pct}%` : ""}
            </div>
          </div>
          <button
            type="button"
            disabled={busy || !project}
            onClick={handleStartSession}
            className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:opacity-95"
          >
            {session ? "Начать заново" : "Запустить AI-гриллинг"}
          </button>
        </div>

        {session && (
          <div className="space-y-3 pt-2 border-t border-[#E5E7EB]">
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {session.turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`p-3 rounded-lg border text-xs ${
                    turn.role === "agent"
                      ? "bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]"
                      : "bg-[#F9FAFB] border-[#E5E7EB] text-[#111827]"
                  }`}
                >
                  <div className="font-bold mb-1">{turn.speaker || turn.role}</div>
                  <div className="whitespace-pre-wrap leading-relaxed">{turn.content}</div>
                </div>
              ))}
            </div>
            <form onSubmit={handleSendChat} className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ваш ответ по требованиям, edge-cases или SLA..."
                className="flex-1 rounded-lg border border-[#D1D5DB] px-3 py-2 text-xs text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !chatInput.trim()}
                className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-bold disabled:opacity-50"
              >
                Отправить
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
