"use client";

import React, { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { DocumentItem, ProjectItem } from "@/lib/types";

export function ConfluenceTreeEditor({
  project,
  documents,
  selectedDocId,
  onSelectDocId,
  onGoHome,
  onOpenEvent,
  onOpenDiagramForPage,
  onRefresh,
}: {
  project: ProjectItem;
  documents: DocumentItem[];
  selectedDocId: number | null | undefined;
  onSelectDocId: (docId: number) => void;
  onGoHome: () => void;
  onOpenEvent: (eventId: number) => void;
  onOpenDiagramForPage: (projectCode: string, docId: number) => void;
  onRefresh: () => Promise<void>;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [treeFilter, setTreeFilter] = useState<"all" | "changed">("all");
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [editorMode, setEditorMode] = useState<"suggest" | "clean">("suggest");
  const [markdownDraftByDoc, setMarkdownDraftByDoc] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const sortedDocs = useMemo(
    () => [...documents].sort((a, b) => (a.sort_order - b.sort_order) || (a.id - b.id)),
    [documents]
  );

  const firstImpactedDoc = useMemo(
    () =>
      sortedDocs.find((d) => d.pending_edits_count > 0) ||
      sortedDocs.find(
        (d) =>
          (d.blocks || []).some((b) => b.type === "suggest") ||
          (d.inserted_diagrams || []).length > 0
      ) ||
      sortedDocs[0] ||
      null,
    [sortedDocs]
  );

  const activeDoc =
    sortedDocs.find((d) => d.id === selectedDocId) || firstImpactedDoc || null;

  useEffect(() => {
    if (activeDoc && activeDoc.id !== selectedDocId) {
      onSelectDocId(activeDoc.id);
    }
  }, [activeDoc?.id]);

  const summary = useMemo(() => {
    let pendingEditsCount = 0;
    let impactedPagesCount = 0;
    for (const d of sortedDocs) {
      pendingEditsCount += d.pending_edits_count;
      const hasSuggest = (d.blocks || []).some((b) => b.type === "suggest");
      if (d.pending_edits_count > 0 || hasSuggest || (d.inserted_diagrams || []).length > 0) {
        impactedPagesCount += 1;
      }
    }
    return {
      totalPagesCount: sortedDocs.length,
      impactedPagesCount,
      pendingEditsCount,
    };
  }, [sortedDocs]);

  const folders = useMemo(() => {
    const map = new Map<string, DocumentItem[]>();
    for (const d of sortedDocs) {
      const f = d.folder_name || "Документация";
      if (!map.has(f)) map.set(f, []);
      map.get(f)!.push(d);
    }
    return Array.from(map.entries()).map(([name, pages]) => ({
      name,
      pages,
      pendingCount: pages.reduce((s, p) => s + p.pending_edits_count, 0),
    }));
  }, [sortedDocs]);

  if (!activeDoc) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-[#E5E7EB] rounded-xl p-8 text-center space-y-3">
        <div className="text-sm font-bold text-[#111827]">В проекте {project.code} пока нет страниц Confluence</div>
        <button
          type="button"
          onClick={onGoHome}
          className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
        >
          ← В основное окно
        </button>
      </div>
    );
  }

  const blocks = activeDoc.blocks || [];
  const suggestBlocks = blocks.filter((b) => b.type === "suggest");
  const pagePendingCount = activeDoc.pending_edits_count;
  const insertedDiagrams = activeDoc.inserted_diagrams || [];
  const isPublished = activeDoc.status === "published" && pagePendingCount === 0;
  const nextChangedPage = sortedDocs.find((p) => p.id !== activeDoc.id && p.pending_edits_count > 0);

  const assembledMarkdown =
    markdownDraftByDoc[activeDoc.id] ??
    (blocks.length > 0
      ? blocks
          .map((b) => {
            if (b.type === "plain") return `## ${b.heading}\n${b.text || ""}`;
            const mid = b.decision === "rejected" ? b.delText : b.insText;
            return `## ${b.heading}\n${b.prefix || ""}${mid || ""}${b.suffix || ""}`;
          })
          .join("\n\n") +
        (insertedDiagrams.length > 0
          ? "\n\n## Встроенные архитектурные схемы\n" +
            insertedDiagrams
              .map((d) => `### ${d.title} (${d.notationLabel})\n\`\`\`mermaid\n${d.mermaid}\n\`\`\``)
              .join("\n\n")
          : "")
      : activeDoc.content_md);

  const handleBlockDecision = async (blockId: string, decision: "accepted" | "rejected") => {
    setBusy(true);
    try {
      await api.decideDocBlock(activeDoc.id, blockId, decision);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptPage = async () => {
    setBusy(true);
    try {
      await api.acceptAllDocBlocks(activeDoc.id);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptAllPages = async () => {
    setBusy(true);
    try {
      await api.acceptAllProjectDocBlocks(project.id);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    setBusy(true);
    try {
      const overrideMd =
        editorMode === "clean" && markdownDraftByDoc[activeDoc.id] !== undefined
          ? markdownDraftByDoc[activeDoc.id]
          : undefined;
      await api.publishDocDirect(activeDoc.id, {
        content_md: overrideMd,
        space_key: activeDoc.confluence_space_key,
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1380px] mx-auto bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
      {/* Top Toolbar */}
      <div className="px-4 py-3 bg-[#F9FAFB] border-b border-[#E5E7EB] flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition ${
              sidebarOpen
                ? "border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8]"
                : "border-[#D1D5DB] bg-white text-[#374151] hover:bg-[#F3F4F6]"
            }`}
          >
            ☰ Дерево ({summary.totalPagesCount})
          </button>
          <span className="px-2 py-1 rounded-md bg-white border border-[#E5E7EB] text-xs font-bold text-[#111827]">
            {project.code}
          </span>
          <span className="text-xs text-[#6B7280] truncate hidden sm:inline">
            {activeDoc.confluence_space_key} / {activeDoc.folder_name} /{" "}
            <strong className="text-[#111827]">{activeDoc.title}</strong>
          </span>
          <span className="text-xs text-[#6B7280]">(v{activeDoc.version})</span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {suggestBlocks.length > 0 && (
            <button
              type="button"
              onClick={handleAcceptPage}
              disabled={pagePendingCount === 0 || busy}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
                pagePendingCount > 0
                  ? "border-[#86EFAC] bg-[#ECFDF5] text-[#166534] hover:bg-[#DCFCE7] cursor-pointer"
                  : "border-[#E5E7EB] bg-[#F3F4F6] text-[#059669] cursor-default"
              }`}
            >
              {pagePendingCount > 0 ? `✓ Принять на стр. (${pagePendingCount})` : "✓ Стр. принята"}
            </button>
          )}

          {summary.pendingEditsCount > 1 && (
            <button
              type="button"
              onClick={handleAcceptAllPages}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg border border-[#86EFAC] bg-[#ECFDF5] text-[#166534] hover:bg-[#DCFCE7] text-xs font-bold transition"
            >
              ✓ Принять во всех ({summary.pendingEditsCount})
            </button>
          )}

          <div className="inline-flex border border-[#D1D5DB] rounded-lg overflow-hidden bg-white text-xs">
            <button
              type="button"
              onClick={() => setEditorMode("suggest")}
              className={`px-2.5 py-1.5 font-semibold ${
                editorMode === "suggest" ? "bg-[#EFF6FF] text-[#1D4ED8]" : "text-[#6B7280]"
              }`}
            >
              Правки в тексте
            </button>
            <button
              type="button"
              onClick={() => setEditorMode("clean")}
              className={`px-2.5 py-1.5 font-semibold ${
                editorMode === "clean" ? "bg-[#EFF6FF] text-[#1D4ED8]" : "text-[#6B7280]"
              }`}
            >
              Markdown
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenDiagramForPage(project.code, activeDoc.id)}
            className="px-2.5 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3] text-xs font-semibold hover:bg-[#E0E7FF]"
          >
            ❖ Вставить схему
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={busy}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold text-white ${
              isPublished ? "bg-[#059669]" : "bg-[#2563EB] hover:opacity-95"
            }`}
          >
            {isPublished
              ? "✓ Опубликовано в Confluence"
              : `Опубликовать в Confluence${summary.impactedPagesCount > 1 ? ` (${summary.impactedPagesCount} стр.)` : ""}`}
          </button>
        </div>
      </div>

      {/* 2-Pane Confluence Studio */}
      <div className={`grid grid-cols-1 ${sidebarOpen ? "lg:grid-cols-[295px_1fr]" : ""}`}>
        {sidebarOpen && (
          <aside className="border-b lg:border-b-0 lg:border-r border-[#E5E7EB] bg-white p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#111827] uppercase tracking-wider">
                Confluence · {project.confluence_space_key}
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  summary.pendingEditsCount > 0
                    ? "bg-[#DBEAFE] text-[#1D4ED8]"
                    : "bg-[#ECFDF5] text-[#059669]"
                }`}
              >
                {summary.pendingEditsCount > 0
                  ? `${summary.impactedPagesCount} стр. · ${summary.pendingEditsCount} прав.`
                  : "Все актуальны"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F3F4F6] border border-[#E5E7EB] text-xs">
              <button
                type="button"
                data-doc-tree-filter="all"
                onClick={() => setTreeFilter("all")}
                className={`py-1 rounded-md font-semibold transition ${
                  treeFilter === "all" ? "bg-white text-[#111827] shadow-sm" : "text-[#6B7280]"
                }`}
              >
                Все ({summary.totalPagesCount})
              </button>
              <button
                type="button"
                data-doc-tree-filter="changed"
                onClick={() => setTreeFilter("changed")}
                className={`py-1 rounded-md font-semibold transition ${
                  treeFilter === "changed" ? "bg-white text-[#1D4ED8] shadow-sm" : "text-[#6B7280]"
                }`}
              >
                С правками ({summary.impactedPagesCount})
              </button>
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-0.5">
              {folders.map((folder) => {
                const visibleChildren =
                  treeFilter === "changed"
                    ? folder.pages.filter(
                        (p) =>
                          p.pending_edits_count > 0 ||
                          (p.blocks || []).some((b) => b.type === "suggest") ||
                          (p.inserted_diagrams || []).length > 0
                      )
                    : folder.pages;
                if (visibleChildren.length === 0) return null;
                const isCollapsed = collapsedFolders.has(folder.name);

                return (
                  <div key={folder.name} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedFolders((prev) => {
                          const next = new Set(prev);
                          if (next.has(folder.name)) next.delete(folder.name);
                          else next.add(folder.name);
                          return next;
                        });
                      }}
                      className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-left transition"
                    >
                      <span className="flex items-center gap-1.5 min-w-0 text-xs font-bold text-[#374151]">
                        <span className="text-[10px] text-[#6B7280]">{isCollapsed ? "▸" : "▾"}</span>
                        <span className="truncate">📁 {folder.name}</span>
                      </span>
                      {folder.pendingCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#DBEAFE] text-[#1D4ED8] text-[10px] font-bold tabular-nums shrink-0">
                          {folder.pendingCount}
                        </span>
                      )}
                    </button>

                    {!isCollapsed && (
                      <div className="ml-3 pl-2.5 border-l border-[#E5E7EB] space-y-1">
                        {visibleChildren.map((p) => {
                          const isAct = p.id === activeDoc.id;
                          const pend = p.pending_edits_count;
                          const hasSug = (p.blocks || []).some((b) => b.type === "suggest");
                          const hasDiag = (p.inserted_diagrams || []).length > 0;

                          return (
                            <button
                              key={p.id}
                              type="button"
                              data-doc-page-select={p.id}
                              onClick={() => onSelectDocId(p.id)}
                              className={`w-full px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 text-xs transition ${
                                isAct
                                  ? "bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-bold"
                                  : "bg-white border-transparent hover:bg-[#F9FAFB] hover:border-[#E5E7EB] text-[#374151]"
                              }`}
                            >
                              <span className="truncate">{p.title}</span>
                              <span className="shrink-0">
                                {pend > 0 ? (
                                  <span className="px-1.5 py-0.5 rounded bg-[#DBEAFE] text-[#1D4ED8] text-[10.5px] font-bold tabular-nums">
                                    {pend}
                                  </span>
                                ) : hasSug || hasDiag || p.status === "published" ? (
                                  <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#059669] text-[10.5px] font-bold">
                                    ✓
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#9CA3AF]">—</span>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {nextChangedPage && (
              <button
                type="button"
                onClick={() => onSelectDocId(nextChangedPage.id)}
                className="w-full py-2 px-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-bold text-[#1D4ED8] transition"
              >
                Следующая с правками →
              </button>
            )}
          </aside>
        )}

        {/* Right Pane: Inline-Diff Document Canvas */}
        <div className="bg-[#F3F4F6] p-5 min-w-0">
          <div className="max-w-3xl mx-auto bg-white border border-[#E5E7EB] rounded-xl p-6 sm:p-8 shadow-sm">
            {editorMode === "clean" ? (
              <div className="space-y-2">
                <textarea
                  rows={16}
                  value={assembledMarkdown}
                  onChange={(e) =>
                    setMarkdownDraftByDoc((prev) => ({
                      ...prev,
                      [activeDoc.id]: e.target.value,
                    }))
                  }
                  className="w-full border border-[#D1D5DB] rounded-lg p-3 text-xs sm:text-sm font-mono leading-relaxed text-[#111827] focus:border-[#2563EB] focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handlePublish}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold"
                  >
                    Сохранить и опубликовать Markdown
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="border-b border-[#E5E7EB] pb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#6B7280]">
                      {activeDoc.confluence_space_key} / {activeDoc.folder_name} / {activeDoc.title}
                    </div>
                    <h2 className="text-xl font-bold text-[#111827] mt-0.5">{activeDoc.title}</h2>
                  </div>
                  {suggestBlocks.length === 0 && insertedDiagrams.length === 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-semibold text-[#065F46]">
                      ✓ Страница актуальна
                    </span>
                  )}
                </div>

                {blocks.length === 0 ? (
                  <div className="text-sm text-[#374151] whitespace-pre-wrap leading-relaxed">
                    {activeDoc.content_md}
                  </div>
                ) : (
                  blocks.map((b) => {
                    if (b.type === "plain") {
                      return (
                        <div key={b.id}>
                          <h3 className="text-sm font-bold text-[#111827] mb-1.5">{b.heading}</h3>
                          <p className="text-sm leading-relaxed text-[#374151]">{b.text}</p>
                        </div>
                      );
                    }

                    return (
                      <div key={b.id}>
                        <h3 className="text-sm font-bold text-[#111827] mb-1.5">{b.heading}</h3>
                        <p className="text-sm leading-loose text-[#1F2937]">
                          {b.prefix}
                          {b.decision === "accepted" ? (
                            <>
                              <span className="bg-[#ECFDF5] text-[#065F46] px-1 py-0.5 rounded">{b.insText}</span>{" "}
                              <span className="text-xs font-bold text-[#059669] ml-1">✓ Принято</span>
                            </>
                          ) : b.decision === "rejected" ? (
                            <>
                              <span>{b.delText}</span>{" "}
                              <span className="text-xs text-[#6B7280] ml-1">(отклонено)</span>
                            </>
                          ) : (
                            <>
                              <del className="bg-[#FEE2E2] text-[#991B1B] px-1 py-0.5 rounded line-through">
                                {b.delText}
                              </del>
                              <ins className="bg-[#DCFCE7] text-[#166534] px-1.5 py-0.5 rounded no-underline font-medium ml-1">
                                {b.insText}
                              </ins>
                              <span className="inline-flex items-center gap-1 ml-1.5 align-baseline">
                                <button
                                  type="button"
                                  data-accept-block={b.id}
                                  disabled={busy}
                                  onClick={() => handleBlockDecision(b.id, "accepted")}
                                  className="px-1.5 py-0.5 rounded border border-[#86EFAC] bg-[#ECFDF5] text-[#166534] text-xs font-bold"
                                >
                                  ✓ Принять
                                </button>
                                <button
                                  type="button"
                                  data-reject-block={b.id}
                                  disabled={busy}
                                  onClick={() => handleBlockDecision(b.id, "rejected")}
                                  className="px-1.5 py-0.5 rounded border border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B] text-xs font-bold"
                                >
                                  ✕
                                </button>
                                {b.sourceEventId && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenEvent(b.sourceEventId!)}
                                    className="px-1.5 py-0.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold"
                                  >
                                    {b.sourceLabel || "источник"}
                                  </button>
                                )}
                              </span>
                            </>
                          )}
                          {b.suffix}
                        </p>
                      </div>
                    );
                  })
                )}

                {insertedDiagrams.length > 0 && (
                  <div className="pt-4 border-t border-[#E5E7EB] space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#111827]">
                        Встроенные схемы BPMN 2.0 / UML ({insertedDiagrams.length})
                      </h3>
                      <span className="text-xs text-[#059669] font-semibold">✓ Вставлено на эту страницу</span>
                    </div>
                    {insertedDiagrams.map((d) => (
                      <div key={d.id} className="border border-[#C7D2FE] rounded-xl overflow-hidden bg-[#F8FAFC]">
                        <div className="px-3.5 py-2 bg-[#EEF2FF] border-b border-[#C7D2FE] flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[#312E81]">
                            ❖ {d.title} · {d.notationLabel}
                          </span>
                          <span className="text-[#6B7280]">{d.insertedAt}</span>
                        </div>
                        <div
                          className="p-3 bg-white overflow-x-auto"
                          dangerouslySetInnerHTML={{ __html: d.svgHtml }}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {nextChangedPage && (
                  <div className="pt-4 border-t border-[#E5E7EB] flex items-center justify-between gap-3 text-xs">
                    <span className="text-[#6B7280]">В дереве Confluence есть ещё страницы с правками:</span>
                    <button
                      type="button"
                      onClick={() => onSelectDocId(nextChangedPage.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] font-bold"
                    >
                      Перейти к «{nextChangedPage.title}» →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
