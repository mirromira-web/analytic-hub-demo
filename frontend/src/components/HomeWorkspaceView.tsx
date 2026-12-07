"use client";

import React, { useState } from "react";
import type {
  ActionProposalItem,
  DocumentItem,
  IncomingEventItem,
  OntologyNodeItem,
  ProjectItem,
} from "@/lib/types";
import { getEventMeta, getProposalToolInfo } from "@/lib/v10Helpers";

export function HomeWorkspaceView({
  projects,
  eventsByProject,
  proposalsByProject,
  homeMode,
  setHomeMode,
  onOpenProject,
  onOpenAllEvents,
  onOpenAllTasks,
  onOpenTask,
}: {
  projects: ProjectItem[];
  eventsByProject: Record<string, IncomingEventItem[]>;
  proposalsByProject: Record<string, ActionProposalItem[]>;
  homeMode: "cards" | "tasks";
  setHomeMode: (m: "cards" | "tasks") => void;
  onOpenProject: (code: string) => void;
  onOpenAllEvents: (code: string, page?: number, initialFilter?: string) => void;
  onOpenAllTasks: (code: string, page?: number, initialFilter?: string) => void;
  onOpenTask: (code: string, prop: ActionProposalItem) => void;
}) {
  const [taskSearch, setTaskSearch] = useState("");
  const [taskStatusFilter, setTaskStatusFilter] = useState<"open" | "all" | "done">("open");
  const [taskProjectFilter, setTaskProjectFilter] = useState<string>("all");
  const [taskToolFilter, setTaskToolFilter] = useState<string>("all");

  const totalTodo = projects.reduce(
    (sum, p) => sum + (proposalsByProject[p.code] || []).filter((t) => t.status === "pending").length,
    0
  );
  const isCards = homeMode === "cards";

  const toolLabels: Record<string, string> = {
    all: "Все инструменты",
    editor: "📝 Редактор",
    diagram: "❖ Схемы",
    meeting: "📅 Слоты",
    ontology: "🕸 Онтология",
    grilling: "🎯 Гриллинг",
  };
  const statusLabels: Record<"open" | "all" | "done", string> = {
    open: "Только открытые",
    all: "Все",
    done: "Выполненные",
  };

  const q = taskSearch.trim().toLowerCase();
  const filteredProjects = projects.filter(
    (pr) => taskProjectFilter === "all" || pr.code === taskProjectFilter
  );

  let totalMatchedTasks = 0;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Minimal Header + Mode Switcher */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-[#111827]">{isCards ? "Проекты" : "Задачи"}</h1>

        <div
          className="inline-flex p-1 rounded-xl bg-[#EEF2F6] border border-[#E5E7EB] gap-1"
          role="tablist"
          aria-label="Режим основного окна"
        >
          <button
            type="button"
            data-home-mode="cards"
            onClick={() => setHomeMode("cards")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              isCards
                ? "bg-white text-[#111827] shadow-sm border border-[#D1D5DB]"
                : "text-[#6B7280] hover:text-[#111827]"
            }`}
          >
            ▦ Проекты
          </button>
          <button
            type="button"
            data-home-mode="tasks"
            onClick={() => setHomeMode("tasks")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
              !isCards
                ? "bg-white text-[#111827] shadow-sm border border-[#D1D5DB]"
                : "text-[#6B7280] hover:text-[#111827]"
            }`}
          >
            <span>☑ Задачи</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                !isCards ? "bg-[#2563EB] text-white" : "bg-[#E5E7EB] text-[#374151]"
              }`}
            >
              {totalTodo}
            </span>
          </button>
        </div>
      </div>

      {isCards ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {projects.map((pr) => {
            const evs = eventsByProject[pr.code] || [];
            const newCnt = evs.filter((e) => !e.is_read).length;
            const todo = (proposalsByProject[pr.code] || []).filter((t) => t.status === "pending").length;

            return (
              <section
                key={pr.code}
                className="bg-white border border-[#E5E7EB] rounded-2xl p-5 hover:border-[#93C5FD] hover:shadow-sm transition"
              >
                <button
                  type="button"
                  data-open-project={pr.code}
                  onClick={() => onOpenProject(pr.code)}
                  className="w-full text-left flex items-center justify-between gap-2 group"
                  title="Открыть инструменты проекта"
                >
                  <div className="min-w-0">
                    <div className="text-base font-bold text-[#111827] truncate group-hover:text-[#2563EB] transition">
                      {pr.name}
                    </div>
                  </div>
                  <span className="text-sm text-[#9CA3AF] group-hover:text-[#2563EB] shrink-0 transition">→</span>
                </button>

                <div className="grid grid-cols-2 gap-3 mt-4">
                  <button
                    type="button"
                    data-nav-tool={`all_events_unread:${pr.code}`}
                    onClick={() => onOpenAllEvents(pr.code, 1, newCnt > 0 ? "unread" : "all")}
                    className={`text-left px-3.5 py-3 rounded-xl border transition ${
                      newCnt > 0
                        ? "bg-[#EFF6FF] border-[#BFDBFE] hover:border-[#2563EB]"
                        : "bg-[#F9FAFB] border-[#E5E7EB] hover:border-[#9CA3AF]"
                    }`}
                  >
                    <div className="text-xs font-medium text-[#6B7280]">Новые события</div>
                    <div
                      className={`text-2xl font-bold tabular-nums mt-1 ${
                        newCnt > 0 ? "text-[#2563EB]" : "text-[#9CA3AF]"
                      }`}
                    >
                      {newCnt > 0 ? `+${newCnt}` : "0"}
                    </div>
                  </button>

                  <button
                    type="button"
                    data-nav-tool={`all_tasks_open:${pr.code}`}
                    onClick={() => onOpenAllTasks(pr.code, 1, todo > 0 ? "open" : "all")}
                    className="text-left px-3.5 py-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] hover:border-[#2563EB] hover:bg-white transition"
                  >
                    <div className="text-xs font-medium text-[#6B7280]">Задачи</div>
                    <div
                      className={`text-2xl font-bold tabular-nums mt-1 ${
                        todo > 0 ? "text-[#111827]" : "text-[#059669]"
                      }`}
                    >
                      {todo}
                    </div>
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="Поиск по всем задачам проектов..."
                className="w-full sm:w-80 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] focus:bg-white focus:border-[#2563EB] focus:outline-none px-3 py-1.5 text-xs text-[#111827]"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {(["open", "all", "done"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setTaskStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                      taskStatusFilter === st
                        ? "bg-[#2563EB] text-white border-[#2563EB]"
                        : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    {statusLabels[st]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-[#6B7280] uppercase mr-1">Проект:</span>
                {["all", ...projects.map((p) => p.code)].map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setTaskProjectFilter(code)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                      taskProjectFilter === code
                        ? "bg-[#111827] text-white border-[#111827]"
                        : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    {code === "all" ? "Все проекты" : code}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-[#6B7280] uppercase mr-1">Инструмент:</span>
                {Object.keys(toolLabels).map((tk) => (
                  <button
                    key={tk}
                    type="button"
                    onClick={() => setTaskToolFilter(tk)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                      taskToolFilter === tk
                        ? "bg-[#EEF2FF] text-[#3730A3] border-[#6366F1]"
                        : "bg-[#F9FAFB] text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    {toolLabels[tk]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredProjects.map((pr) => {
            const prTasks = proposalsByProject[pr.code] || [];
            const matching = prTasks.filter((t) => {
              const done = t.status !== "pending";
              const info = getProposalToolInfo(t);
              if (taskStatusFilter === "open" && done) return false;
              if (taskStatusFilter === "done" && !done) return false;
              if (taskToolFilter !== "all" && info.tool !== taskToolFilter) return false;
              if (q && !`${t.title} ${info.hint} ${info.buttonText} ${t.rationale}`.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            });
            const sorted = [...matching].sort(
              (a, b) => (a.status !== "pending" ? 1 : 0) - (b.status !== "pending" ? 1 : 0)
            );
            totalMatchedTasks += sorted.length;
            if (sorted.length === 0) return null;

            const slice = sorted.slice(0, 15);
            const openCnt = prTasks.filter((t) => t.status === "pending").length;
            const dotColor = pr.health === "red" ? "#DC2626" : pr.health === "yellow" ? "#D97706" : "#059669";

            return (
              <section key={pr.code} className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 bg-[#F9FAFB] border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                    <span className="px-2 py-0.5 rounded bg-white border border-[#D1D5DB] text-xs font-bold text-[#111827]">
                      {pr.code}
                    </span>
                    <span className="text-sm font-bold text-[#111827] truncate">{pr.name}</span>
                    <span className="text-xs text-[#6B7280]">
                      ({openCnt} открытых · показано {slice.length} из {sorted.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAllTasks(pr.code, 1, "all")}
                    className="text-xs font-bold text-[#2563EB] hover:underline"
                  >
                    Полный список (по 30) ↗
                  </button>
                </div>

                <div className="p-3 space-y-2">
                  {slice.map((t) => {
                    const done = t.status !== "pending";
                    const info = getProposalToolInfo(t);
                    const toolBadge =
                      info.tool === "editor"
                        ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
                        : info.tool === "diagram"
                        ? "bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]"
                        : info.tool === "meeting"
                        ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
                        : info.tool === "ontology"
                        ? "bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]"
                        : "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]";

                    return (
                      <div
                        key={t.id}
                        data-open-task={t.id}
                        onClick={() => onOpenTask(pr.code, t)}
                        className={`px-3.5 py-2.5 rounded-xl border border-[#E5E7EB] bg-white hover:border-[#2563EB] hover:bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 cursor-pointer transition ${
                          done ? "opacity-60" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span
                            className={`w-5 h-5 rounded-full border flex items-center justify-center text-xs font-bold shrink-0 ${
                              done
                                ? "bg-[#ECFDF5] border-[#86EFAC] text-[#059669]"
                                : "bg-[#EFF6FF] border-[#93C5FD] text-[#2563EB]"
                            }`}
                          >
                            {done ? "✓" : "•"}
                          </span>
                          <div className="min-w-0">
                            <div className={`text-sm font-bold text-[#111827] truncate ${done ? "line-through" : ""}`}>
                              {t.title}
                            </div>
                            <div className="text-xs text-[#6B7280] flex items-center gap-2 mt-0.5">
                              <span>{info.hint}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${toolBadge}`}>
                            {info.buttonText}
                          </span>
                          <span className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold">
                            Открыть инструмент →
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {totalMatchedTasks === 0 && (
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-8 text-center text-xs text-[#6B7280]">
              По выбранным фильтрам задач не найдено.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ProjectWorkspaceView({
  project,
  events,
  proposals,
  documents,
  ontologyNodes,
  onGoHome,
  onNavTool,
}: {
  project: ProjectItem;
  events: IncomingEventItem[];
  proposals: ActionProposalItem[];
  documents: DocumentItem[];
  ontologyNodes: OntologyNodeItem[];
  onGoHome: () => void;
  onNavTool: (nav: string) => void;
}) {
  const newCnt = events.filter((e) => !e.is_read).length;
  const todo = proposals.filter((t) => t.status === "pending").length;
  const wdCount = events.filter((e) => getEventMeta(e).typeKey === "watchdog").length;
  const impactedPagesCount = documents.filter(
    (d) =>
      d.pending_edits_count > 0 ||
      (d.blocks || []).some((b) => b.type === "suggest") ||
      (d.inserted_diagrams || []).length > 0
  ).length;

  const tools = [
    { nav: `diagram:${project.code}`, icon: "❖", title: "Схемы BPMN 2.0 / UML", sub: "4 нотации", accent: true },
    {
      nav: `confluence:${project.code}`,
      icon: "📝",
      title: "Редактор Confluence",
      sub: `${documents.length} стр. · ${impactedPagesCount} с правками`,
      accent: false,
    },
    {
      nav: `ontology:${project.code}`,
      icon: "🕸",
      title: "Онтология OpenMetadata",
      sub: `${ontologyNodes.length || project.metrics.ontology_nodes} узлов`,
      accent: false,
    },
    { nav: `grilling:${project.code}`, icon: "🎯", title: "Гриллинг / Интервью", sub: "Вопросы по AC", accent: false },
    { nav: `watchdog:${project.code}`, icon: "⚡", title: "Watchdog", sub: `${wdCount} сигналов`, accent: false },
    { nav: `all_events:${project.code}`, icon: "📬", title: `Все события (${events.length})`, sub: `${newCnt} новых`, accent: false },
    { nav: `all_tasks:${project.code}`, icon: "☑", title: `Все задачи (${proposals.length})`, sub: `${todo} открытых`, accent: false },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="bg-white border border-[#E5E7EB] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <h2 className="text-lg font-bold text-[#111827]">{project.name}</h2>
          <span className="text-xs font-semibold text-[#6B7280]">{project.code}</span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span
            className={`px-2.5 py-1 rounded-lg border font-bold tabular-nums ${
              newCnt > 0
                ? "bg-[#DBEAFE] text-[#1D4ED8] border-[#60A5FA]"
                : "bg-[#F3F4F6] text-[#6B7280] border-[#E5E7EB]"
            }`}
          >
            {newCnt > 0 ? `+${newCnt} новых` : "0 новых"}
          </span>
          <span className="px-2.5 py-1 rounded-lg border border-[#D1D5DB] bg-white text-[#111827] font-bold tabular-nums">
            {todo} задач
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {tools.map((t) => (
          <button
            key={t.nav}
            type="button"
            data-nav-tool={t.nav}
            onClick={() => onNavTool(t.nav)}
            className={`text-left p-4 rounded-xl border transition flex items-center justify-between gap-3 ${
              t.accent
                ? "bg-[#EEF2FF] border-[#818CF8] hover:border-[#4F46E5] text-[#312E81]"
                : "bg-white border-[#E5E7EB] hover:border-[#2563EB] text-[#111827]"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-base shrink-0">{t.icon}</span>
              <div className="min-w-0">
                <div className="font-bold text-sm truncate">{t.title}</div>
                <div className="text-[11px] opacity-70 truncate">{t.sub}</div>
              </div>
            </div>
            <span className="text-xs font-bold opacity-70 shrink-0">→</span>
          </button>
        ))}
      </div>
    </div>
  );
}
