"use client";

import React from "react";
import type { ActionProposalItem, IncomingEventItem, ProjectItem, WorkspaceView } from "@/lib/types";
import { getEventMeta, getProposalToolInfo, matchesEventQueryAndType } from "@/lib/v10Helpers";

export function LeftProjectsPanel({
  projects,
  eventsByProject,
  proposalsByProject,
  eventOrderByProject,
  expandedProjects,
  onToggleProject,
  panelPinned,
  panelHoverOpen,
  onTogglePin,
  onCloseHover,
  onPanelMouseEnter,
  onPanelMouseLeave,
  eventSearchQuery,
  setEventSearchQuery,
  eventTypeFilter,
  setEventTypeFilter,
  view,
  onOpenEvent,
  onOpenTask,
  onOpenAllEvents,
  onOpenAllTasks,
}: {
  projects: ProjectItem[];
  eventsByProject: Record<string, IncomingEventItem[]>;
  proposalsByProject: Record<string, ActionProposalItem[]>;
  eventOrderByProject: Record<string, number[]>;
  expandedProjects: Set<string>;
  onToggleProject: (code: string) => void;
  panelPinned: boolean;
  panelHoverOpen: boolean;
  onTogglePin: () => void;
  onCloseHover: () => void;
  onPanelMouseEnter: () => void;
  onPanelMouseLeave: () => void;
  eventSearchQuery: string;
  setEventSearchQuery: (q: string) => void;
  eventTypeFilter: string;
  setEventTypeFilter: (f: string) => void;
  view: WorkspaceView;
  onOpenEvent: (projectCode: string, ev: IncomingEventItem) => void;
  onOpenTask: (projectCode: string, prop: ActionProposalItem) => void;
  onOpenAllEvents: (projectCode: string, page?: number, filter?: string) => void;
  onOpenAllTasks: (projectCode: string, page?: number, filter?: string) => void;
}) {
  const allEvents = projects.flatMap((p) => eventsByProject[p.code] || []);
  const totalNew = allEvents.filter((e) => !e.is_read).length;

  const counts = {
    all: allEvents.length,
    unread: totalNew,
    email: allEvents.filter((e) => getEventMeta(e).typeKey === "email").length,
    meeting: allEvents.filter((e) => getEventMeta(e).typeKey === "meeting").length,
    watchdog: allEvents.filter((e) => getEventMeta(e).typeKey === "watchdog").length,
  };

  const chips = [
    { k: "all", label: `Все (${counts.all})` },
    { k: "unread", label: `Новые (${counts.unread})` },
    { k: "email", label: `✉ Письма (${counts.email})` },
    { k: "meeting", label: `🎙 Встречи (${counts.meeting})` },
    { k: "watchdog", label: `⚡ Watchdog (${counts.watchdog})` },
  ];

  const hasActiveSearchOrFilter = eventSearchQuery.trim().length > 0 || eventTypeFilter !== "all";

  const panelClass = panelPinned
    ? "drawer-slide w-[420px] max-w-[94vw] h-full overflow-hidden bg-white border-r border-[#E5E7EB] flex flex-col shrink-0 z-40 relative translate-x-0"
    : `drawer-slide w-[420px] max-w-[94vw] h-full overflow-hidden bg-white border-r border-[#E5E7EB] flex flex-col shrink-0 z-40 absolute left-0 top-0 bottom-0 ${
        panelHoverOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full pointer-events-none"
      }`;

  const renderedProjects = projects.map((pr) => {
    const rawEvents = eventsByProject[pr.code] || [];
    const order = eventOrderByProject[pr.code];
    let orderedEvents = rawEvents;
    if (order && order.length > 0) {
      const byId = new Map(rawEvents.map((e) => [e.id, e]));
      const ordered = order.map((id) => byId.get(id)).filter((x): x is IncomingEventItem => Boolean(x));
      const knownIds = new Set(ordered.map((e) => e.id));
      const extras = rawEvents.filter((e) => !knownIds.has(e.id));
      orderedEvents = [...extras, ...ordered];
    }

    const filteredEvents = orderedEvents.filter((ev) =>
      matchesEventQueryAndType(ev, eventSearchQuery, eventTypeFilter)
    );
    if (hasActiveSearchOrFilter && filteredEvents.length === 0) return null;

    const isOpen = hasActiveSearchOrFilter ? true : expandedProjects.has(pr.code);
    const newCnt = rawEvents.filter((e) => !e.is_read).length;
    const prTasks = proposalsByProject[pr.code] || [];
    const openTasksList = prTasks.filter((t) => t.status === "pending");
    const todo = openTasksList.length;
    const dotColor = pr.health === "red" ? "#DC2626" : pr.health === "yellow" ? "#D97706" : "#059669";

    const previewEvents = filteredEvents.slice(0, 5);
    const previewTasks = (openTasksList.length > 0 ? openTasksList : prTasks).slice(0, 4);

    return (
      <section
        key={pr.code}
        className={`bg-white border ${isOpen ? "border-[#2563EB]" : "border-[#E5E7EB]"} rounded-xl overflow-hidden shadow-sm`}
      >
        <div
          data-toggle-proj={pr.code}
          onClick={() => onToggleProject(pr.code)}
          className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer ${
            isOpen ? "bg-[#F8FAFC]" : "bg-white hover:bg-[#F9FAFB]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="flex items-center gap-1 shrink-0">
              <span
                title="Новых событий"
                className={`min-w-[30px] text-center px-1.5 py-0.5 rounded border text-xs font-bold tabular-nums transition ${
                  newCnt > 0
                    ? "bg-[#DBEAFE] text-[#1D4ED8] border-[#60A5FA]"
                    : "bg-[#F3F4F6] text-[#6B7280] border-[#E5E7EB]"
                }`}
              >
                {newCnt > 0 ? `+${newCnt}` : "0"}
              </span>
              <span
                title="Незавершённых задач"
                className={`min-w-[26px] text-center px-1.5 py-0.5 rounded border text-xs font-bold tabular-nums ${
                  todo > 0
                    ? "bg-[#F3F4F6] text-[#111827] border-[#D1D5DB]"
                    : "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
                }`}
              >
                {todo}
              </span>
            </div>
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
            <span className="text-xs sm:text-[13px] font-bold text-[#111827] truncate">
              {pr.code} · {pr.name}
            </span>
          </div>
          <span className="text-xs text-[#6B7280] shrink-0">{isOpen ? "▲" : "▾"}</span>
        </div>

        {isOpen && (
          <div className="border-t border-[#E5E7EB] p-2.5 space-y-3 bg-[#F8FAFC]">
            {/* Distinct Sub-Block 1: ЛЕНТА СОБЫТИЙ */}
            <div className="border border-[#CBD5E1] rounded-lg overflow-hidden bg-white">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenAllEvents(pr.code, 1, "all");
                }}
                className="w-full px-3 py-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] border-b border-[#CBD5E1] flex items-center justify-between gap-2 text-left transition"
                title="Открыть полную ленту событий (пагинация по 30)"
              >
                <span className="text-xs font-bold text-[#0F172A] tracking-wide uppercase flex items-center gap-1.5">
                  <span>📬 Лента событий ({filteredEvents.length})</span>
                </span>
                <span className="text-[11px] font-bold text-[#2563EB] shrink-0">Все (по 30) ↗</span>
              </button>

              <div className="p-2 space-y-1.5">
                {previewEvents.length === 0 ? (
                  <div className="text-xs text-[#6B7280] py-2 px-1">Подходящих событий нет</div>
                ) : (
                  previewEvents.map((ev) => {
                    const isNew = !ev.is_read;
                    const isSel = view.kind === "event" && view.eventId === ev.id;
                    const meta = getEventMeta(ev);
                    const rowStyle = isNew
                      ? "bg-[#DBEAFE] border-[#60A5FA] border-l-4 border-l-[#2563EB] text-[#0F172A] font-semibold hover:bg-[#BFDBFE]/80"
                      : "bg-white border-[#E5E7EB] text-[#6B7280] font-normal hover:bg-[#F9FAFB]";
                    const activeRing = isSel ? "ring-2 ring-[#2563EB]/35 border-[#2563EB]" : "";

                    return (
                      <button
                        key={ev.id}
                        type="button"
                        data-open-event={ev.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenEvent(pr.code, ev);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition ${rowStyle} ${activeRing}`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="shrink-0">{meta.icon}</span>
                          <span className="truncate">
                            {meta.kind}: {ev.sender} — {meta.shortTitle}
                          </span>
                        </span>
                        <span className={`shrink-0 ${isNew ? "text-[#1D4ED8] font-bold" : "text-[#9CA3AF]"}`}>
                          {meta.timeLabel}
                        </span>
                      </button>
                    );
                  })
                )}

                {filteredEvents.length > 5 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAllEvents(pr.code, 1, "all");
                    }}
                    className="w-full py-1.5 rounded-md bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] text-xs font-semibold text-[#2563EB] transition"
                  >
                    Показать все {filteredEvents.length} событий (по 30 на стр.) →
                  </button>
                )}
              </div>
            </div>

            {/* Distinct Sub-Block 2: ЗАДАЧИ */}
            {!hasActiveSearchOrFilter && (
              <div className="border border-[#CBD5E1] rounded-lg overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAllTasks(pr.code, 1, "all");
                  }}
                  className="w-full px-3 py-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] border-b border-[#CBD5E1] flex items-center justify-between gap-2 text-left transition"
                  title="Открыть все задачи проекта (пагинация по 30)"
                >
                  <span className="text-xs font-bold text-[#0F172A] tracking-wide uppercase flex items-center gap-1.5">
                    <span>
                      ☑ Задачи ({todo} откр. / {prTasks.length})
                    </span>
                  </span>
                  <span className="text-[11px] font-bold text-[#2563EB] shrink-0">Все (по 30) ↗</span>
                </button>

                <div className="p-2 space-y-1.5">
                  {previewTasks.length === 0 ? (
                    <div className="text-xs text-[#6B7280] py-2 px-1">Открытых задач нет</div>
                  ) : (
                    previewTasks.map((t) => {
                      const done = t.status !== "pending";
                      const info = getProposalToolInfo(t);
                      const isSel = view.kind === "task" && view.proposalId === t.id;
                      return (
                        <div
                          key={t.id}
                          data-open-task={t.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenTask(pr.code, t);
                          }}
                          className={`px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                            isSel ? "border-[#2563EB] bg-[#EFF6FF]" : "border-[#E5E7EB] bg-white hover:bg-[#F9FAFB]"
                          } ${done ? "opacity-55" : ""}`}
                        >
                          <span className={`truncate font-semibold text-[#111827] ${done ? "line-through" : ""}`}>
                            <span className={`mr-1 ${done ? "text-[#059669]" : "text-[#2563EB]"}`}>
                              {done ? "✓" : "•"}
                            </span>
                            {t.title}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F3F4F6] border border-[#D1D5DB] font-semibold text-[#111827] shrink-0">
                            {info.buttonText} →
                          </span>
                        </div>
                      );
                    })
                  )}
                  {prTasks.length > previewTasks.length && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAllTasks(pr.code, 1, "all");
                      }}
                      className="w-full py-1.5 rounded-md bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] text-xs font-semibold text-[#2563EB] transition"
                    >
                      Показать все {prTasks.length} задач (по 30 на стр.) →
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    );
  });

  const nonEmptyCount = renderedProjects.filter(Boolean).length;

  return (
    <aside
      id="projects-panel"
      onMouseEnter={onPanelMouseEnter}
      onMouseLeave={onPanelMouseLeave}
      className={panelClass}
    >
      <div className="shrink-0 px-3.5 py-2.5 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-[#374151] uppercase tracking-wide truncate">
            Проекты и события
          </span>
          <span
            title="Новых непрочитанных событий"
            className={`px-2 py-0.5 rounded-md border text-xs font-bold tabular-nums shrink-0 transition ${
              totalNew > 0
                ? "bg-[#DBEAFE] text-[#1D4ED8] border-[#60A5FA]"
                : "bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]"
            }`}
          >
            {totalNew > 0 ? `+${totalNew} новых` : "0 новых"}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onTogglePin}
            className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
              panelPinned
                ? "bg-white border-[#D1D5DB] text-[#374151] hover:bg-[#F3F4F6]"
                : "bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]"
            }`}
          >
            {panelPinned ? "Скрыть (авто-выезд)" : "Закрепить"}
          </button>
          {!panelPinned && (
            <button
              type="button"
              onClick={onCloseHover}
              className="px-2 py-1 rounded-md border border-[#D1D5DB] bg-white text-xs text-[#6B7280] hover:text-[#111827]"
              title="Скрыть"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 p-3 border-b border-[#E5E7EB] bg-white space-y-2.5">
        <div className="relative">
          <input
            type="text"
            value={eventSearchQuery}
            onChange={(e) => setEventSearchQuery(e.target.value)}
            placeholder="Поиск по событиям (тема, автор, текст)..."
            className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] focus:bg-white focus:border-[#2563EB] focus:outline-none pl-3 pr-8 py-1.5 text-xs text-[#111827] placeholder:text-[#9CA3AF]"
          />
          {eventSearchQuery && (
            <button
              type="button"
              onClick={() => setEventSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-[#6B7280] hover:text-[#111827] px-1"
              title="Очистить поиск"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => {
            const active = eventTypeFilter === c.k;
            return (
              <button
                key={c.k}
                type="button"
                onClick={() => setEventTypeFilter(c.k)}
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                  active
                    ? "bg-[#2563EB] text-white border-[#2563EB]"
                    : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      <div id="projects-list-container" className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-[#F8F9FB]">
        {hasActiveSearchOrFilter && nonEmptyCount === 0 ? (
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 text-center text-xs text-[#6B7280]">
            По текущему поиску или фильтру событий не найдено.
          </div>
        ) : (
          renderedProjects
        )}
      </div>
    </aside>
  );
}
