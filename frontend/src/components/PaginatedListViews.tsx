"use client";

import React, { useState } from "react";
import type { ActionProposalItem, IncomingEventItem, ProjectItem } from "@/lib/types";
import { getEventMeta, getProposalToolInfo, matchesEventQueryAndType, PAGE_SIZE } from "@/lib/v10Helpers";

function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  startIdx,
  endIdx,
  onPageChange,
}: {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startIdx: number;
  endIdx: number;
  onPageChange: (pg: number) => void;
}) {
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1);
  return (
    <div className="px-4 py-2.5 bg-[#F9FAFB] border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="text-[#6B7280]">
        Показано <strong className="text-[#111827]">{totalItems === 0 ? 0 : startIdx + 1}–{endIdx}</strong> из{" "}
        <strong className="text-[#111827]">{totalItems}</strong> (шаг: {PAGE_SIZE})
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
          className="px-2.5 py-1 rounded border border-[#D1D5DB] bg-white font-semibold disabled:opacity-40 hover:bg-[#F3F4F6]"
        >
          ← Назад
        </button>
        {pages.map((pg) => (
          <button
            key={pg}
            type="button"
            onClick={() => onPageChange(pg)}
            className={`px-2.5 py-1 rounded border font-bold ${
              pg === currentPage
                ? "bg-[#2563EB] text-white border-[#2563EB]"
                : "bg-white text-[#374151] border-[#D1D5DB] hover:bg-[#F3F4F6]"
            }`}
          >
            {pg}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage >= totalPages}
          className="px-2.5 py-1 rounded border border-[#D1D5DB] bg-white font-semibold disabled:opacity-40 hover:bg-[#F3F4F6]"
        >
          Вперёд →
        </button>
      </div>
    </div>
  );
}

export function AllEventsView({
  project,
  events,
  page,
  initialFilter = "all",
  onPageChange,
  onGoHome,
  onOpenEvent,
  onOpenAllTasks,
}: {
  project: ProjectItem;
  events: IncomingEventItem[];
  page: number;
  initialFilter?: string;
  onPageChange: (pg: number) => void;
  onGoHome: () => void;
  onOpenEvent: (ev: IncomingEventItem) => void;
  onOpenAllTasks: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialFilter);

  const filtered = events.filter((ev) => matchesEventQueryAndType(ev, search, filter));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);
  const end = start + slice.length;

  const filterBtns = [
    { k: "all", l: `Все (${events.length})` },
    { k: "unread", l: `Новые (${events.filter((e) => !e.is_read).length})` },
    { k: "email", l: "✉ Письма" },
    { k: "meeting", l: "🎙 Встречи" },
    { k: "watchdog", l: "⚡ Watchdog" },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <span className="px-2.5 py-1 rounded-md bg-white border border-[#E5E7EB] font-bold">{project.code}</span>
          <span className="text-sm font-bold text-[#111827]">Полная лента событий ({filtered.length})</span>
        </div>
        <button
          type="button"
          onClick={onOpenAllTasks}
          className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#2563EB]"
        >
          Перейти ко всем задачам проекта →
        </button>
      </div>

      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
        <div className="p-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              onPageChange(1);
            }}
            placeholder="Поиск в полной ленте событий..."
            className="w-full sm:w-72 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] focus:bg-white focus:border-[#2563EB] focus:outline-none px-3 py-1.5 text-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {filterBtns.map((b) => (
              <button
                key={b.k}
                type="button"
                onClick={() => {
                  setFilter(b.k);
                  onPageChange(1);
                }}
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                  filter === b.k
                    ? "bg-[#2563EB] text-white border-[#2563EB]"
                    : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                }`}
              >
                {b.l}
              </button>
            ))}
          </div>
        </div>

        <div className="border-b border-[#E5E7EB]">
          <PaginationBar
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={filtered.length}
            startIdx={start}
            endIdx={end}
            onPageChange={onPageChange}
          />
        </div>

        <div className="p-3.5 space-y-1.5">
          {slice.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B7280]">Событий по этому запросу нет</div>
          ) : (
            slice.map((ev) => {
              const isNew = !ev.is_read;
              const meta = getEventMeta(ev);
              return (
                <button
                  key={ev.id}
                  type="button"
                  data-open-event={ev.id}
                  onClick={() => onOpenEvent(ev)}
                  className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition ${
                    isNew
                      ? "bg-[#DBEAFE] border-[#60A5FA] border-l-4 border-l-[#2563EB] text-[#0F172A] font-semibold hover:bg-[#BFDBFE]/80"
                      : "bg-white border-[#E5E7EB] text-[#6B7280] font-normal hover:bg-[#F9FAFB]"
                  }`}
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
        </div>

        <div className="border-t border-[#E5E7EB]">
          <PaginationBar
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={filtered.length}
            startIdx={start}
            endIdx={end}
            onPageChange={onPageChange}
          />
        </div>
      </div>
    </div>
  );
}

export function AllTasksView({
  project,
  proposals,
  page,
  initialFilter = "all",
  onPageChange,
  onGoHome,
  onOpenTask,
  onOpenAllEvents,
}: {
  project: ProjectItem;
  proposals: ActionProposalItem[];
  page: number;
  initialFilter?: string;
  onPageChange: (pg: number) => void;
  onGoHome: () => void;
  onOpenTask: (p: ActionProposalItem) => void;
  onOpenAllEvents: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialFilter);

  const q = search.trim().toLowerCase();
  const filtered = proposals.filter((t) => {
    const done = t.status !== "pending";
    if (filter === "open" && done) return false;
    if (filter === "done" && !done) return false;
    const info = getProposalToolInfo(t);
    if (q && !`${t.title} ${info.hint} ${t.rationale}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const sorted = [...filtered].sort(
    (a, b) => (a.status !== "pending" ? 1 : 0) - (b.status !== "pending" ? 1 : 0)
  );
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * PAGE_SIZE;
  const slice = sorted.slice(start, start + PAGE_SIZE);
  const end = start + slice.length;

  const openCnt = proposals.filter((t) => t.status === "pending").length;
  const filterBtns = [
    { k: "all", l: `Все (${proposals.length})` },
    { k: "open", l: `Открытые (${openCnt})` },
    { k: "done", l: `Выполненные (${proposals.length - openCnt})` },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <span className="px-2.5 py-1 rounded-md bg-white border border-[#E5E7EB] font-bold">{project.code}</span>
          <span className="text-sm font-bold text-[#111827]">
            Все задачи ({openCnt} открытых / {proposals.length} всего)
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenAllEvents}
          className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#2563EB]"
        >
          Перейти к полной ленте событий →
        </button>
      </div>

      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
        <div className="p-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              onPageChange(1);
            }}
            placeholder="Поиск по задачам проекта..."
            className="w-full sm:w-72 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] focus:bg-white focus:border-[#2563EB] focus:outline-none px-3 py-1.5 text-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {filterBtns.map((b) => (
              <button
                key={b.k}
                type="button"
                onClick={() => {
                  setFilter(b.k);
                  onPageChange(1);
                }}
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                  filter === b.k
                    ? "bg-[#2563EB] text-white border-[#2563EB]"
                    : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                }`}
              >
                {b.l}
              </button>
            ))}
          </div>
        </div>

        <div className="border-b border-[#E5E7EB]">
          <PaginationBar
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={sorted.length}
            startIdx={start}
            endIdx={end}
            onPageChange={onPageChange}
          />
        </div>

        <div className="p-3.5 space-y-1.5">
          {slice.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B7280]">Задач по этому запросу нет</div>
          ) : (
            slice.map((t) => {
              const done = t.status !== "pending";
              const info = getProposalToolInfo(t);
              return (
                <div
                  key={t.id}
                  data-open-task={t.id}
                  onClick={() => onOpenTask(t)}
                  className={`px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                    done ? "opacity-55" : ""
                  }`}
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
        </div>

        <div className="border-t border-[#E5E7EB]">
          <PaginationBar
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={sorted.length}
            startIdx={start}
            endIdx={end}
            onPageChange={onPageChange}
          />
        </div>
      </div>
    </div>
  );
}
