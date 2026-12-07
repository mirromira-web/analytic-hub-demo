"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  ActionProposalItem,
  DocumentItem,
  EventParagraph,
  IncomingEventItem,
  ProjectItem,
  SourceScrollMemory,
} from "@/lib/types";
import { getEventMeta, getProposalToolInfo } from "@/lib/v10Helpers";

export function EventDetailView({
  project,
  event,
  documents,
  proposals,
  memory,
  onUpdateMemory,
  onMarkUnread,
  onGoHome,
  onOpenAllEvents,
  onOpenDocPage,
  onOpenTask,
}: {
  project: ProjectItem;
  event: IncomingEventItem;
  documents: DocumentItem[];
  proposals: ActionProposalItem[];
  memory: SourceScrollMemory;
  onUpdateMemory: (eventId: number, patch: Partial<SourceScrollMemory>) => void;
  onMarkUnread: (eventId: number) => void;
  onGoHome: () => void;
  onOpenAllEvents: () => void;
  onOpenDocPage: (projectCode: string, docId: number) => void;
  onOpenTask: (prop: ActionProposalItem) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [restoredFlash, setRestoredFlash] = useState(false);

  const meta = getEventMeta(event);
  const paragraphs: EventParagraph[] =
    event.metadata?.paragraphs && event.metadata.paragraphs.length > 0
      ? event.metadata.paragraphs
      : event.raw_text
          .split(/\n{2,}|\n/)
          .filter((t) => t.trim().length > 0)
          .map((t) => ({ text: t.trim() }));

  const conclusions =
    event.metadata?.conclusions && event.metadata.conclusions.length > 0
      ? event.metadata.conclusions
      : [event.processed_summary || "Источник обработан и проиндексирован в контексте проекта."];

  const impactedPages = documents.filter((doc) =>
    (doc.blocks || []).some((b) => b.type === "suggest" && b.sourceEventId === event.id)
  );

  const spawnedTasks = proposals.filter((p) => {
    const citMatch = (p.citations || []).includes(`ev:${event.id}`);
    const seedKey = event.metadata?.seed_key;
    const seedMatch = seedKey && (p.citations || []).includes(seedKey);
    return citMatch || seedMatch;
  });

  useEffect(() => {
    if (!memory.collapsed && scrollRef.current) {
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = memory.scrollTop || 0;
        }
      });
    }
  }, [event.id, memory.collapsed]);

  const handleToggleCollapse = () => {
    const nextCollapsed = !memory.collapsed;
    onUpdateMemory(event.id, { collapsed: nextCollapsed });
    if (!nextCollapsed) {
      setRestoredFlash(true);
      setTimeout(() => setRestoredFlash(false), 950);
    }
  };

  const handleScroll = () => {
    const box = scrollRef.current;
    if (!box) return;
    const boxTop = box.getBoundingClientRect().top;
    const paraEls = box.querySelectorAll<HTMLElement>("[data-para-idx]");
    let closestIdx = 0;
    let minDiff = Infinity;
    paraEls.forEach((pEl) => {
      const diff = Math.abs(pEl.getBoundingClientRect().top - boxTop);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = Number(pEl.getAttribute("data-para-idx") || 0);
      }
    });
    onUpdateMemory(event.id, { scrollTop: box.scrollTop, anchorIndex: closestIdx });
  };

  const anchorDisplay = Math.min(paragraphs.length, (memory.anchorIndex || 0) + 1);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <button
            type="button"
            onClick={onOpenAllEvents}
            className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] font-semibold text-[#2563EB]"
          >
            Полная лента {project.code}
          </button>
          <span className="text-[#6B7280]">/</span>
          <span className="font-bold text-[#1D4ED8]">
            {meta.icon} {meta.kind} · {event.sender || "Источник"}
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          <span className="text-[#6B7280]">Получено: {meta.timeLabel}</span>
          <button
            type="button"
            onClick={() => onMarkUnread(event.id)}
            className="px-2.5 py-1 rounded-md border border-[#D1D5DB] bg-white hover:bg-[#EFF6FF] text-[#374151] font-semibold"
          >
            Отметить как новое
          </button>
        </div>
      </div>

      {/* 1. SOURCE TEXT BLOCK */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 bg-[#F9FAFB] border-b border-[#E5E7EB] flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#6B7280] uppercase tracking-wider">1. Текст источника</div>
            <h2 className="text-sm sm:text-base font-bold text-[#111827] truncate">{event.title}</h2>
          </div>
          <button
            type="button"
            data-toggle-source={event.id}
            onClick={handleToggleCollapse}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] shrink-0"
          >
            {memory.collapsed ? `Развернуть с абзаца #${anchorDisplay} ▾` : "Свернуть текст ▲"}
          </button>
        </div>

        {memory.collapsed ? (
          <div className="px-4 py-2.5 bg-white flex items-center justify-between gap-3 text-xs text-[#4B5563]">
            <span className="truncate">
              Текст свёрнут на{" "}
              <strong className="text-[#111827]">
                абзаце #{anchorDisplay} из {paragraphs.length}
              </strong>
              : «{(paragraphs[memory.anchorIndex] || paragraphs[0])?.text.slice(0, 85)}…»
            </span>
            <button
              type="button"
              onClick={handleToggleCollapse}
              className="text-[#2563EB] font-semibold hover:underline shrink-0"
            >
              Вернуться к месту чтения
            </button>
          </div>
        ) : (
          <>
            <div
              id="source-scroll-box"
              ref={scrollRef}
              onScroll={handleScroll}
              className="max-h-[320px] overflow-y-auto px-5 py-4 space-y-3 text-sm leading-relaxed text-[#1F2937]"
            >
              {paragraphs.map((p, idx) => {
                const isRestored = restoredFlash && memory.anchorIndex === idx;
                return (
                  <p
                    key={idx}
                    data-para-idx={idx}
                    className={`rounded-md px-2.5 py-1.5 transition ${
                      isRestored ? "para-flash border-l-4 border-[#2563EB]" : "border-l-2 border-transparent"
                    }`}
                  >
                    <span className="text-xs font-mono text-[#9CA3AF] mr-2 select-none">#{idx + 1}</span>
                    {p.highlight ? (
                      <>
                        <mark className="bg-[#FEF3C7] text-[#111827] px-1 py-0.5 rounded">{p.text}</mark>
                        <span className="ml-1.5 text-xs font-bold text-[#B45309]">[{p.highlight}]</span>
                      </>
                    ) : (
                      p.text
                    )}
                  </p>
                );
              })}
            </div>
            <div className="px-4 py-2 bg-[#F9FAFB] border-t border-[#E5E7EB] flex items-center justify-between text-xs text-[#6B7280]">
              <span>
                Текущая позиция: абзац #{anchorDisplay} из {paragraphs.length}
              </span>
              <button
                type="button"
                onClick={handleToggleCollapse}
                className="px-2.5 py-1 rounded border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
              >
                Свернуть и запомнить место ▲
              </button>
            </div>
          </>
        )}
      </section>

      {/* 2. AGENT ANALYSIS & PROPOSALS (no OpenMetadata tags, no "Как агент переварил источник" subtitle) */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4 shadow-sm">
        <div className="border-b border-[#E5E7EB] pb-2.5">
          <div className="text-xs font-bold text-[#2563EB] uppercase tracking-wider">
            2. Анализ источника и предложения
          </div>
        </div>

        <p className="text-sm text-[#1F2937] leading-relaxed bg-[#F8FAFC] border border-[#E5E7EB] rounded-lg p-3.5">
          {event.processed_summary}
        </p>

        <div className="space-y-2">
          <div className="text-xs font-bold text-[#6B7280] uppercase">Ключевые выводы</div>
          <ul className="space-y-2">
            {conclusions.map((c, idx) => (
              <li key={idx} className="text-sm text-[#111827] pl-3 border-l-2 border-[#2563EB] py-0.5">
                {c}
              </li>
            ))}
          </ul>
        </div>

        {impactedPages.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[#E5E7EB]">
            <div className="text-xs font-bold text-[#6B7280] uppercase">
              Затронутые страницы Confluence ({impactedPages.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {impactedPages.map((p) => {
                const pend = (p.blocks || []).filter((b) => b.type === "suggest" && !b.decision).length;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-open-doc-page={`${project.code}:${p.id}`}
                    onClick={() => onOpenDocPage(project.code, p.id)}
                    className="text-left px-3 py-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 hover:bg-[#EFF6FF] hover:border-[#2563EB] flex items-center justify-between gap-2 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#111827] truncate">📝 {p.title}</div>
                      <div className="text-[11px] text-[#6B7280] truncate">
                        {p.confluence_space_key} / {p.folder_name} / {p.title}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${
                        pend > 0
                          ? "bg-white text-[#1D4ED8] border-[#93C5FD]"
                          : "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]"
                      }`}
                    >
                      {pend > 0 ? `${pend} прав. →` : "✓ Принято"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {spawnedTasks.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[#E5E7EB]">
            <div className="text-xs font-bold text-[#6B7280] uppercase">Предложенные действия и задачи</div>
            <div className="space-y-2">
              {spawnedTasks.map((t) => {
                const done = t.status !== "pending";
                const info = getProposalToolInfo(t);
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-open-task={t.id}
                    onClick={() => onOpenTask(t)}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg border border-[#D1D5DB] bg-white hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 flex items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0">
                      <div className={`text-sm font-bold text-[#111827] ${done ? "line-through opacity-60" : ""}`}>
                        {done ? "✓ " : ""}
                        {t.title}
                      </div>
                      <div className="text-xs text-[#6B7280]">
                        {project.code} · {info.hint}
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold shrink-0">
                      {info.buttonText} →
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
