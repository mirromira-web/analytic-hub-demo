"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import type { IncomingEventItem, ProjectItem, WatchdogAlertItem, WatchedDependencyItem } from "@/lib/types";
import { getEventMeta } from "@/lib/v10Helpers";

export function WatchdogView({
  project,
  events = [],
  dependencies,
  alerts,
  onRefresh,
  onGoHome,
  onOpenEvent,
  onOpenConfluence,
  onOpenOntology,
  onOpenDiagram,
}: {
  project: ProjectItem | null;
  events?: IncomingEventItem[];
  dependencies: WatchedDependencyItem[];
  alerts: WatchdogAlertItem[];
  onRefresh: () => Promise<void>;
  onGoHome?: () => void;
  onOpenEvent?: (ev: IncomingEventItem) => void;
  onOpenConfluence?: () => void;
  onOpenOntology?: () => void;
  onOpenDiagram?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const wdEvents = events.filter((e) => getEventMeta(e).typeKey === "watchdog");

  const handleRunCheck = async () => {
    setBusy(true);
    try {
      const res = await api.runWatchdogCheck();
      await onRefresh();
      setStatusMsg(`Проверка завершена. Новых алертов: ${res.alerts_created?.length || 0}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateBreaking = async () => {
    setBusy(true);
    try {
      const res = await api.triggerSimulator("watchdog_breaking_change");
      await onRefresh();
      setStatusMsg(
        `Смоделирован Breaking Change в AUTH-CORE! Алертов Watchdog: ${res.alerts_created?.length || 0}.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async (alertId: number) => {
    await api.resolveWatchdogAlert(alertId);
    await onRefresh();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4">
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
          <h2 className="text-base font-bold text-[#111827]">Watchdog · Сигналы Lineage и Blast Radius</h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={busy}
            onClick={handleRunCheck}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
          >
            ↻ Проверить зависимости ({dependencies.length})
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleSimulateBreaking}
            className="px-3 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-bold text-[#991B1B]"
          >
            ⚡ Симулировать Breaking Change
          </button>
          {onOpenDiagram && (
            <button
              type="button"
              onClick={onOpenDiagram}
              className="px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] text-xs font-bold text-[#3730A3]"
            >
              ❖ Проверить схемы проекта →
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-2.5 text-xs text-[#92400E] font-medium">
          {statusMsg}
        </div>
      )}

      {/* Watchdog Signal Events */}
      <div className="space-y-3">
        {wdEvents.map((ev) => {
          const meta = getEventMeta(ev);
          return (
            <div key={ev.id} className="bg-white border border-[#FDE68A] rounded-xl p-4 space-y-2.5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] text-xs font-bold">
                    ⚡ {ev.sender}
                  </span>
                  <span className="text-sm font-bold text-[#111827]">{meta.shortTitle}</span>
                </div>
                <span className="text-xs text-[#6B7280]">{meta.timeLabel}</span>
              </div>
              <p className="text-xs text-[#374151] leading-relaxed">{ev.processed_summary}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onOpenEvent && (
                  <button
                    type="button"
                    onClick={() => onOpenEvent(ev)}
                    className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
                  >
                    Открыть источник →
                  </button>
                )}
                {onOpenConfluence && (
                  <button
                    type="button"
                    onClick={onOpenConfluence}
                    className="px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-xs font-semibold text-[#1D4ED8]"
                  >
                    📝 Открыть правку в Confluence
                  </button>
                )}
                {onOpenOntology && (
                  <button
                    type="button"
                    onClick={onOpenOntology}
                    className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] text-xs font-semibold text-[#374151]"
                  >
                    🕸 Узлы OpenMetadata
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {alerts.map((al) => (
          <div key={al.id} className="bg-white border border-[#FECACA] rounded-xl p-4 space-y-2 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA] text-xs font-bold uppercase">
                  {al.severity}
                </span>
                <span className="text-sm font-bold text-[#111827]">{al.title}</span>
              </div>
              {al.status === "open" ? (
                <button
                  type="button"
                  onClick={() => handleResolve(al.id)}
                  className="px-2.5 py-1 rounded-md border border-[#86EFAC] bg-[#ECFDF5] text-xs font-bold text-[#065F46]"
                >
                  ✓ Закрыть алерт
                </button>
              ) : (
                <span className="text-xs font-bold text-[#059669]">✓ Закрыт</span>
              )}
            </div>
            <p className="text-xs text-[#374151]">{al.summary}</p>
          </div>
        ))}

        {wdEvents.length === 0 && alerts.length === 0 && (
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-8 text-center text-xs text-[#6B7280]">
            Для проекта {project?.code} пока нет активных сигналов Watchdog.
          </div>
        )}
      </div>
    </div>
  );
}
