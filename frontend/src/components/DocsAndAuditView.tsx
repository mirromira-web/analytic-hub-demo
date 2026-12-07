"use client";

import React, { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api, CONFLUENCE_URL } from "@/lib/api";
import type { DocumentFinding, DocumentItem, ProjectItem } from "@/lib/types";

export function DocsAndAuditView({
  project,
  documents,
  onRefresh,
  onGoToProposals,
}: {
  project: ProjectItem | null;
  documents: DocumentItem[];
  onRefresh: () => Promise<void>;
  onGoToProposals: () => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(documents[0]?.id ?? null);
  const [title, setTitle] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const [docType, setDocType] = useState("FRD");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState("");

  const activeDoc = documents.find((d) => d.id === selectedId) || documents[0] || null;

  useEffect(() => {
    if (activeDoc) {
      setSelectedId(activeDoc.id);
      setTitle(activeDoc.title);
      setContentMd(activeDoc.content_md);
    }
  }, [activeDoc?.id, activeDoc?.version, activeDoc?.confluence_version]);

  async function handleGenerate() {
    if (!project || busy) return;
    setBusy(true);
    try {
      const created = await api.generateDraft({
        project_id: project.id,
        doc_type: docType,
        instructions: instructions.trim(),
      });
      await onRefresh();
      setSelectedId(created.id);
      setTitle(created.title);
      setContentMd(created.content_md);
      setBanner("Черновик сгенерирован в приложении по онтологии и RAG.");
    } finally {
      setBusy(false);
    }
  }

  async function handleNewBlankDraft() {
    if (!project || busy) return;
    setBusy(true);
    try {
      const created = await api.createDocument({
        project_id: project.id,
        doc_type: docType,
        title: `${project.code} — Новый черновик ${docType}`,
        content_md: `# ${project.code} — Новый черновик ${docType}\n\n## Цель\nОпишите требования...\n`,
        confluence_space_key: project.confluence_space_key,
      });
      await onRefresh();
      setSelectedId(created.id);
      setBanner("Создан локальный черновик. После готовности отправьте его на аппрув в Confluence.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveLocal() {
    if (!activeDoc || busy) return;
    setBusy(true);
    try {
      await api.updateDocument(activeDoc.id, { title, content_md: contentMd });
      await onRefresh();
      setBanner("Локальный черновик сохранён.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAudit() {
    if (!activeDoc || busy) return;
    setBusy(true);
    try {
      await api.auditDocument(activeDoc.id, contentMd);
      await onRefresh();
      setBanner("Проверка на контекст (онтология + RAG + Confluence) завершена.");
    } finally {
      setBusy(false);
    }
  }

  async function handleProposePublish() {
    if (!activeDoc || busy) return;
    setBusy(true);
    try {
      await api.updateDocument(activeDoc.id, { title, content_md: contentMd });
      const res = await api.proposePublishDocument(activeDoc.id, project?.confluence_space_key);
      await onRefresh();
      setBanner(`Создано предложение #${res.proposal_id} на публикацию в Confluence. Подтвердите его в «Центре потоков».`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncConfluence() {
    if (!project || busy) return;
    setBusy(true);
    try {
      const res = await api.syncConfluence(project.id);
      await onRefresh();
      setBanner(`Синхронизировано страниц из Confluence (${project.confluence_space_key}): ${res.synced_count}.`);
    } catch (e: any) {
      setBanner(`Не удалось подключиться к Confluence (${CONFLUENCE_URL}): ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  function applyFindingLocally(f: DocumentFinding) {
    let next = contentMd;
    if (f.quote && next.includes(f.quote)) {
      next = next.replace(f.quote, f.suggested_replacement);
    } else {
      next = `${next.trimEnd()}\n\n## ${f.section_heading || "Уточнение"}\n${f.suggested_replacement}`;
    }
    setContentMd(next);
    setBanner("Правка применена в локальном редакторе. Сохраните или отправьте на аппрув в Confluence.");
  }

  async function proposeFindingToConfluence(f: DocumentFinding) {
    if (!activeDoc || busy) return;
    setBusy(true);
    try {
      const res = await api.proposeDocChange(activeDoc.id, {
        section_heading: f.section_heading || "Актуализация требований",
        before_snippet: f.quote,
        after_snippet: f.suggested_replacement,
        reason: f.issue,
        citations: [f.source_citation],
      });
      await onRefresh();
      setBanner(`Предложение правки #${res.proposal_id} создано — после аппрува агент сам обновит страницу в Confluence.`);
    } finally {
      setBusy(false);
    }
  }

  const findings = activeDoc?.latest_review?.findings || [];

  return (
    <div className="space-y-3">
      {banner && (
        <div className="p-2.5 rounded-ui bg-accent/15 border border-accent/40 text-xs flex items-center justify-between gap-2">
          <span>{banner}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button onClick={onGoToProposals} className="text-accent font-semibold hover:underline">
              Перейти к аппрувам →
            </button>
            <button onClick={() => setBanner("")} className="text-muted hover:text-primary">
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Documents & Generators */}
        <div className="lg:col-span-3 space-y-3">
          <div className="ui-card space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm">Документы проекта</h3>
              <button
                onClick={handleSyncConfluence}
                disabled={busy}
                title="Синхронизировать страницы из Confluence"
                className="p-1.5 rounded bg-elevated hover:opacity-90 text-xs flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                Sync
              </button>
            </div>

            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {documents.map((d) => (
                <button
                  key={d.id}
                  onClick={() => setSelectedId(d.id)}
                  className={`w-full text-left p-2 rounded-lg border text-xs transition ${
                    activeDoc?.id === d.id
                      ? "border-accent bg-accent/15"
                      : "border-subtle bg-elevated/40 hover:bg-elevated"
                  }`}
                >
                  <div className="font-medium truncate">{d.title}</div>
                  <div className="flex items-center justify-between mt-1 text-[10px] text-muted">
                    <span>{d.doc_type} · v{d.version}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded ${
                        d.status === "published"
                          ? "bg-emerald-500/20 text-emerald-400"
                          : d.status === "pending_approval"
                          ? "bg-amber-500/20 text-amber-300"
                          : d.status === "outdated"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-slate-500/20 text-slate-300"
                      }`}
                    >
                      {d.status === "published"
                        ? `Confluence v${d.confluence_version || d.version}`
                        : d.status === "pending_approval"
                        ? "Ждёт аппрува"
                        : d.status === "outdated"
                        ? "Устарело"
                        : "Черновик"}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="ui-card space-y-2">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-accent" />
              Новый черновик (в приложении)
            </div>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="w-full bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="FRD">ТЗ / FRD</option>
              <option value="BRD">BRD (Бизнес-требования)</option>
              <option value="USER_STORIES">User Stories & AC</option>
              <option value="PROTOCOL">Протокол / Decision Log</option>
            </select>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={2}
              placeholder="Доп. акценты (опционально)..."
              className="w-full bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={handleGenerate}
                disabled={busy}
                className="px-2.5 py-1.5 rounded-lg text-white text-xs font-medium flex items-center justify-center gap-1"
                style={{ backgroundColor: "var(--accent)" }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                AI-черновик
              </button>
              <button
                onClick={handleNewBlankDraft}
                disabled={busy}
                className="px-2.5 py-1.5 rounded-lg bg-elevated text-xs flex items-center justify-center gap-1"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Пустой
              </button>
            </div>
          </div>
        </div>

        {/* Center: Markdown Editor */}
        <div className="lg:col-span-5 ui-card flex flex-col space-y-2.5">
          {activeDoc ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="flex-1 min-w-[200px] bg-elevated border border-subtle rounded-lg px-3 py-1.5 text-sm font-semibold"
                />
                {activeDoc.confluence_url && (
                  <a
                    href={activeDoc.confluence_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs px-2.5 py-1.5 rounded-lg bg-elevated text-accent hover:underline flex items-center gap-1"
                  >
                    Confluence #{activeDoc.confluence_page_id} <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={handleSaveLocal}
                  disabled={busy}
                  className="px-2.5 py-1.5 rounded-lg bg-elevated hover:opacity-90 text-xs flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" /> Сохранить черновик
                </button>
                <button
                  onClick={handleAudit}
                  disabled={busy}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 text-xs flex items-center gap-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Проверить на контекст
                </button>
                <button
                  onClick={handleProposePublish}
                  disabled={busy}
                  className="px-2.5 py-1.5 rounded-lg text-white text-xs flex items-center gap-1 font-medium"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Send className="w-3.5 h-3.5" /> На аппрув в Confluence
                </button>
                <button
                  onClick={() => setPreviewMode(!previewMode)}
                  className="ml-auto px-2 py-1 rounded bg-elevated text-[11px] text-muted"
                >
                  {previewMode ? "Редактор" : "Превью"}
                </button>
              </div>

              {previewMode ? (
                <div className="flex-1 min-h-[430px] max-h-[540px] overflow-y-auto p-3 rounded-lg bg-elevated/30 border border-subtle prose-ui text-xs">
                  <ReactMarkdown>{contentMd}</ReactMarkdown>
                </div>
              ) : (
                <textarea
                  value={contentMd}
                  onChange={(e) => setContentMd(e.target.value)}
                  className="flex-1 min-h-[430px] bg-elevated/40 border border-subtle rounded-lg p-3 text-xs font-mono leading-relaxed focus:outline-none focus:ring-1 focus:ring-accent"
                />
              )}
            </>
          ) : (
            <div className="text-xs text-muted py-12 text-center">
              Выберите документ слева или создайте новый черновик.
            </div>
          )}
        </div>

        {/* Right: Context Audit */}
        <div className="lg:col-span-4 ui-card space-y-3 max-h-[600px] overflow-y-auto">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-sm flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-accent" />
              Аудит контекста
            </h3>
            {activeDoc?.latest_review && (
              <span className="text-xs font-bold px-2 py-0.5 rounded bg-elevated">
                Оценка: {activeDoc.latest_review.score}/100
              </span>
            )}
          </div>

          {!activeDoc?.latest_review ? (
            <div className="text-xs text-muted py-6 text-center">
              Нажмите «Проверить на контекст», чтобы агент сверил черновик с письмами, созвонами и онтологией проекта.
            </div>
          ) : (
            <>
              <div className="text-xs p-2.5 rounded-lg bg-elevated/50 border border-subtle">
                {activeDoc.latest_review.summary}
              </div>
              {findings.length === 0 ? (
                <div className="text-xs text-emerald-400 flex items-center gap-2 p-3 rounded bg-emerald-500/10">
                  <CheckCircle2 className="w-4 h-4" /> Расхождений с контекстом не обнаружено.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {findings.map((f) => (
                    <div key={f.id} className="p-2.5 rounded-lg bg-elevated/50 border border-subtle space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1 text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {f.category}
                        </span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                          {f.severity}
                        </span>
                      </div>
                      <p className="text-primary/90">{f.issue}</p>
                      {f.quote && (
                        <div className="text-[11px] text-rose-300 bg-rose-500/10 p-1.5 rounded">
                          В тексте: «{f.quote}»
                        </div>
                      )}
                      <div className="text-[11px] text-emerald-300 bg-emerald-500/10 p-1.5 rounded">
                        Рекомендация: {f.suggested_replacement}
                      </div>
                      <div className="text-[10px] text-muted">Источник: {f.source_citation}</div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          onClick={() => applyFindingLocally(f)}
                          className="px-2 py-1 rounded bg-elevated hover:bg-accent hover:text-white text-[11px]"
                        >
                          В черновик
                        </button>
                        <button
                          onClick={() => proposeFindingToConfluence(f)}
                          className="px-2 py-1 rounded bg-accent/20 text-accent hover:bg-accent hover:text-white text-[11px]"
                        >
                          Предложить правку в Confluence
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
