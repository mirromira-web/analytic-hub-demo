"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import type { ActionProposalItem, ProjectItem } from "@/lib/types";
import { getProposalToolInfo } from "@/lib/v10Helpers";

export function TaskToolView({
  project,
  proposal,
  onGoHome,
  onOpenOntology,
  onOpenDiagram,
  onRefresh,
}: {
  project: ProjectItem;
  proposal: ActionProposalItem;
  onGoHome: () => void;
  onOpenOntology: () => void;
  onOpenDiagram: () => void;
  onRefresh: () => Promise<void>;
}) {
  const info = getProposalToolInfo(proposal);
  const done = proposal.status !== "pending";
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(
    Number(proposal.payload?.selected_slot_index ?? 0)
  );
  const [grillingReply, setGrillingReply] = useState<string>(
    proposal.payload?.suggestedAnswer || ""
  );
  const [busy, setBusy] = useState(false);

  const halfColor = (h: string) =>
    h === "free" ? "#10B981" : h === "partial" ? "#F59E0B" : "#EF4444";
  const pillStyle = (st: string) =>
    st === "free"
      ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
      : st === "partial"
      ? "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]"
      : "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]";
  const badgeStyle = (st: string) =>
    st === "full"
      ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
      : st === "partial"
      ? "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]"
      : "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]";

  const handleConfirm = async () => {
    if (done || busy) return;
    setBusy(true);
    try {
      const overrides: Record<string, any> = {};
      if (proposal.proposal_type === "schedule_meeting") {
        overrides.selected_slot_index = selectedSlotIdx;
      } else if (info.tool === "grilling") {
        overrides.answer = grillingReply;
      }
      await api.approveProposal(proposal.id, overrides, "Подтверждено аналитиком");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const slots: any[] = proposal.payload?.slots || [];
  const participants: string[] = proposal.payload?.participants || [];
  const agenda: string = proposal.payload?.agenda || proposal.rationale || "";

  return (
    <div className="max-w-4xl mx-auto bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
      <div className="px-4 py-3 bg-[#F9FAFB] border-b border-[#E5E7EB] flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <span className="px-2.5 py-1 rounded-md bg-white border border-[#E5E7EB] text-xs font-bold">
            {project.code}
          </span>
          <span className="text-sm font-bold text-[#111827]">{proposal.title}</span>
        </div>
        <button
          type="button"
          disabled={done || busy}
          onClick={handleConfirm}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold text-white ${
            done ? "bg-[#059669]" : "bg-[#2563EB] hover:opacity-95"
          }`}
        >
          {done ? "✓ Выполнено" : "Подтвердить и закрыть"}
        </button>
      </div>

      <div className="p-5">
        {info.tool === "meeting" ? (
          <div className="space-y-4">
            <div className="text-sm text-[#374151]">
              <strong>Участники:</strong> {participants.join(", ") || "Команда проекта"}
            </div>
            {agenda && (
              <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded-lg p-3 text-xs whitespace-pre-line leading-relaxed text-[#1F2937]">
                {agenda}
              </div>
            )}
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#6B7280] uppercase">
                Слоты с учётом полной / частичной доступности участников:
              </div>
              {slots.map((s, idx) => {
                const halves: string[] = s.halves || ["free", "free"];
                const availability: { name: string; state: string; text: string }[] = s.availability || [];
                const status = s.status || "full";
                const badge = s.badge || "Все свободны";
                return (
                  <button
                    key={s.slot_id || idx}
                    type="button"
                    onClick={() => setSelectedSlotIdx(idx)}
                    className={`w-full text-left px-4 py-3 rounded-xl border transition space-y-2 ${
                      selectedSlotIdx === idx
                        ? "border-[#2563EB] bg-[#EFF6FF]/60 ring-2 ring-[#2563EB]/20"
                        : "border-[#E5E7EB] bg-white hover:bg-[#F9FAFB]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="text-sm font-bold text-[#111827]">
                          {selectedSlotIdx === idx ? "● " : "○ "}
                          {s.label}
                        </span>
                        <span
                          className="inline-flex items-center gap-0.5"
                          title="Доступность в 1-ю и 2-ю половину встречи"
                        >
                          <span
                            className="w-5 h-2 rounded-l"
                            style={{ backgroundColor: halfColor(halves[0] || "free") }}
                          />
                          <span
                            className="w-5 h-2 rounded-r"
                            style={{ backgroundColor: halfColor(halves[1] || "free") }}
                          />
                        </span>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${badgeStyle(status)}`}>
                        {badge}
                      </span>
                    </div>

                    {availability.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {availability.map((a, aIdx) => (
                          <span
                            key={aIdx}
                            className={`px-2 py-0.5 rounded-md border text-[11.5px] ${pillStyle(a.state)}`}
                          >
                            <strong>{a.name}:</strong> {a.text}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : info.tool === "ontology" ? (
          <div className="space-y-4">
            <p className="text-xs text-[#6B7280]">{proposal.rationale}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(proposal.payload?.nodes || [
                {
                  title: proposal.payload?.title || proposal.title,
                  status: proposal.payload?.status || "Кандидат в OpenMetadata",
                },
              ]).map((n: any, idx: number) => (
                <div key={idx} className="bg-[#F8FAFC] border border-[#2563EB] rounded-lg p-3">
                  <div className="text-xs font-bold text-[#2563EB]">{n.status}</div>
                  <div className="text-sm font-bold text-[#111827] mt-1">{n.title}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E7EB]">
              <button
                type="button"
                onClick={onOpenOntology}
                className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
              >
                Открыть полную онтологию {project.code} →
              </button>
              <button
                type="button"
                onClick={onOpenDiagram}
                className="px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] text-xs font-semibold text-[#3730A3]"
              >
                ❖ Открыть в редакторе UML / BPMN →
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-lg p-3.5 text-sm leading-relaxed text-[#1F2937]">
              <div className="text-xs font-bold text-[#6B7280] mb-1">
                {proposal.payload?.persona || "Техлид / Архитектор"}
              </div>
              {proposal.payload?.question || proposal.rationale}
            </div>
            <textarea
              rows={3}
              value={grillingReply}
              onChange={(e) => setGrillingReply(e.target.value)}
              className="w-full border border-[#D1D5DB] rounded-lg p-3 text-sm text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}
