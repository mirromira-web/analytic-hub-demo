"use client";

import React, { useState } from "react";
import {
  Calendar,
  Check,
  ExternalLink,
  FileEdit,
  FileUp,
  Mail,
  MessageSquare,
  PhoneCall,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ActionProposalItem, IncomingEventItem, ProjectItem } from "@/lib/types";

export function CommandCenterView({
  project,
  events,
  proposals,
  layoutMode,
  onRefresh,
  onOpenDocs,
}: {
  project: ProjectItem | null;
  events: IncomingEventItem[];
  proposals: ActionProposalItem[];
  layoutMode: "split" | "stacked" | "proposals_first";
  onRefresh: () => Promise<void>;
  onOpenDocs: () => void;
}) {
  const [sourceType, setSourceType] = useState("email");
  const [title, setTitle] = useState("");
  const [sender, setSender] = useState("");
  const [rawText, setRawText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [selectedSlots, setSelectedSlots] = useState<Record<number, number>>({});
  const [busyPropId, setBusyPropId] = useState<number | null>(null);
  const [toast, setToast] = useState<string>("");

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !rawText.trim() || submitting) return;
    setSubmitting(true);
    try {
      await api.ingestEvent({
        project_id: project?.id,
        source_type: sourceType,
        title: title.trim(),
        sender: sender.trim(),
        raw_text: rawText.trim(),
      });
      setTitle("");
      setSender("");
      setRawText("");
      setToast("Событие обработано агентом: онтология и предложения обновлены.");
      await onRefresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitting(true);
    try {
      await api.uploadEventFile(file, project?.id);
      setToast(`Файл «${file.name}» распознан и обработан агентом.`);
      await onRefresh();
    } finally {
      setSubmitting(false);
      e.target.value = "";
    }
  }

  async function handleApprove(p: ActionProposalItem) {
    setBusyPropId(p.id);
    try {
      const overrides: Record<string, any> = {};
      if (p.proposal_type === "schedule_meeting") {
        overrides.selected_slot_index = selectedSlots[p.id] ?? p.payload.selected_slot_index ?? 0;
      }
      const res = await api.approveProposal(p.id, overrides);
      if (p.proposal_type === "publish_confluence_page" || p.proposal_type === "update_confluence_page") {
        setToast(
          `Confluence обновлён (стр. #${res.effect?.confluence_page_id || "?"}, v${res.effect?.confluence_version || "?"})!`
        );
      } else if (p.proposal_type === "schedule_meeting") {
        setToast(`Встреча забронирована для всех участников (${res.effect?.chosen_slot?.label || ""}).`);
      } else {
        setToast("Предложение одобрено и применено.");
      }
      await onRefresh();
    } finally {
      setBusyPropId(null);
    }
  }

  async function handleReject(p: ActionProposalItem) {
    setBusyPropId(p.id);
    try {
      await api.rejectProposal(p.id);
      await onRefresh();
    } finally {
      setBusyPropId(null);
    }
  }

  const pendingProposals = proposals.filter((p) => p.status === "pending");
  const resolvedProposals = proposals.filter((p) => p.status !== "pending").slice(0, 5);

  const streamsSection = (
    <div className="space-y-4">
      <div className="ui-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <Mail className="w-4 h-4 text-accent" />
            Входящий поток (Письма, Созвоны, Файлы)
          </h3>
          <label className="cursor-pointer text-xs px-2.5 py-1 rounded-lg bg-elevated hover:opacity-90 border border-subtle flex items-center gap-1.5">
            <FileUp className="w-3.5 h-3.5 text-accent" />
            Загрузить файл (.eml/.txt/.vtt/.pdf/.docx)
            <input type="file" className="hidden" onChange={handleFileUpload} />
          </label>
        </div>

        <form onSubmit={handleIngest} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value)}
              className="bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="email">Письмо</option>
              <option value="transcript">Транскрибация созвона</option>
              <option value="chat">Сообщение из чата</option>
              <option value="document">Внешний документ</option>
            </select>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Тема / заголовок"
              className="bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              value={sender}
              onChange={(e) => setSender(e.target.value)}
              placeholder="Отправитель (например: Игорь Морозов)"
              className="bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            />
          </div>
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={3}
            placeholder="Вставьте текст письма или транскрибацию созвона..."
            className="w-full bg-elevated border border-subtle rounded-lg px-3 py-2 text-xs"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !title.trim() || !rawText.trim()}
              className="px-3 py-1.5 rounded-lg text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? "Обработка..." : "Обработать агентом"}
            </button>
          </div>
        </form>
      </div>

      <div className="ui-card space-y-3">
        <h3 className="font-semibold text-sm">Лента обработанных источников ({events.length})</h3>
        {events.length === 0 ? (
          <div className="text-xs text-muted py-4 text-center">
            Пока нет входящих событий. Нажмите «Симулировать письмо» в левой панели или загрузите текст выше.
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
            {events.map((ev) => (
              <div key={ev.id} className="p-3 rounded-lg bg-elevated/50 border border-subtle space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold flex items-center gap-1.5">
                    {ev.source_type === "transcript" ? (
                      <PhoneCall className="w-3.5 h-3.5 text-amber-400" />
                    ) : ev.source_type === "chat" ? (
                      <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
                    ) : (
                      <Mail className="w-3.5 h-3.5 text-accent" />
                    )}
                    {ev.title}
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-elevated text-muted">
                    [ev:{ev.id}] {ev.source_type}
                  </span>
                </div>
                {ev.sender && <div className="text-[11px] text-muted">От: {ev.sender}</div>}
                <div className="text-xs text-primary/90 whitespace-pre-line line-clamp-4">{ev.raw_text}</div>
                <div className="text-[11px] text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded">
                  ИИ-вывод: {ev.processed_summary}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const proposalsSection = (
    <div className="space-y-4">
      <div className="ui-card space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-accent" />
            Предложения следующего шага ({pendingProposals.length})
          </h3>
          <button onClick={onOpenDocs} className="text-xs text-accent hover:underline">
            К черновикам Confluence →
          </button>
        </div>

        {pendingProposals.length === 0 ? (
          <div className="text-xs text-muted py-6 text-center">
            Очередь аппрувов пуста. Когда появятся письма, итоги гриллинга или алерты Watchdog, предложения появятся здесь.
          </div>
        ) : (
          <div className="space-y-3">
            {pendingProposals.map((p) => {
              const chosenIdx = selectedSlots[p.id] ?? p.payload.selected_slot_index ?? 0;
              return (
                <div key={p.id} className="p-3 rounded-ui bg-elevated/60 border border-subtle space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/20 text-accent font-semibold">
                          {p.source_agent} · {p.proposal_type}
                        </span>
                      </div>
                      <h4 className="font-semibold text-sm mt-1">{p.title}</h4>
                    </div>
                  </div>
                  <p className="text-xs text-muted">{p.rationale}</p>

                  {p.proposal_type === "schedule_meeting" && Array.isArray(p.payload.slots) && (
                    <div className="space-y-2 bg-surface/70 p-2.5 rounded-lg border border-subtle">
                      <div className="text-[11px] font-medium flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-accent" />
                        Участники: {(p.payload.participants || []).join(", ")}
                      </div>
                      <div className="text-[11px] text-muted whitespace-pre-line">{p.payload.agenda}</div>
                      <div className="grid grid-cols-1 gap-1.5 pt-1">
                        {p.payload.slots.map((slot: any, idx: number) => (
                          <label
                            key={slot.slot_id || idx}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                              chosenIdx === idx
                                ? "border-accent bg-accent/15 text-primary"
                                : "border-subtle bg-elevated/40 text-muted"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`slot-${p.id}`}
                                checked={chosenIdx === idx}
                                onChange={() => setSelectedSlots((prev) => ({ ...prev, [p.id]: idx }))}
                              />
                              {slot.label}
                            </span>
                            <span className="text-[10px] text-emerald-400">Все свободны</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {(p.proposal_type === "openmetadata_patch" || p.proposal_type === "ontology_patch") && (
                    <div className="p-2 rounded-lg bg-surface/80 border border-subtle text-[11px] space-y-1">
                      <div className="font-medium text-accent">
                        OpenMetadata · {p.payload.om_entity_type || "glossaryTerm"} ({p.payload.fact_kind || "Fact"})
                      </div>
                      {p.payload.fqn && <div>FQN: <code>{p.payload.fqn}</code></div>}
                      {p.payload.summary && <div className="text-muted">{p.payload.summary}</div>}
                    </div>
                  )}

                  {(p.proposal_type === "update_confluence_page" || p.proposal_type === "publish_confluence_page") && (
                    <div className="space-y-1.5 bg-surface/80 p-2.5 rounded-lg border border-subtle text-xs">
                      <div className="flex items-center gap-1.5 font-medium text-accent">
                        <FileEdit className="w-3.5 h-3.5" />
                        Confluence ({p.payload.space_key || p.payload.confluence_space_key || "PAY"}) ·{" "}
                        {p.payload.document_title}
                      </div>
                      {p.payload.before_snippet && (
                        <div className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30 text-[11px]">
                          <span className="text-rose-400 font-semibold">Было: </span>
                          {p.payload.before_snippet}
                        </div>
                      )}
                      {(p.payload.after_snippet || p.payload.preview_excerpt) && (
                        <div className="p-1.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] whitespace-pre-line">
                          <span className="text-emerald-400 font-semibold">
                            {p.proposal_type === "publish_confluence_page" ? "Черновик: " : "Станет: "}
                          </span>
                          {p.payload.after_snippet || p.payload.preview_excerpt}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => handleApprove(p)}
                      disabled={busyPropId === p.id}
                      className="px-3 py-1.5 rounded-lg text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      <Check className="w-3.5 h-3.5" />
                      {p.proposal_type === "publish_confluence_page"
                        ? "Одобрить и отправить в Confluence"
                        : p.proposal_type === "update_confluence_page"
                        ? "Одобрить — агент сам поправит в Confluence"
                        : p.proposal_type === "openmetadata_patch" || p.proposal_type === "ontology_patch"
                        ? "Одобрить — записать в OpenMetadata"
                        : p.proposal_type === "schedule_meeting"
                        ? "Одобрить и назначить встречу"
                        : "Одобрить и применить"}
                    </button>
                    <button
                      onClick={() => handleReject(p)}
                      disabled={busyPropId === p.id}
                      className="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-rose-500/20 text-xs text-muted hover:text-rose-300 flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      Отклонить
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {resolvedProposals.length > 0 && (
        <div className="ui-card space-y-2">
          <div className="text-xs font-semibold text-muted">Недавно выполненные</div>
          {resolvedProposals.map((p) => (
            <div key={p.id} className="flex items-center justify-between text-xs p-2 rounded bg-elevated/30">
              <span className="truncate">{p.title}</span>
              <div className="flex items-center gap-2 shrink-0">
                {p.payload?.openmetadata_url && (
                  <a
                    href={p.payload.openmetadata_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent hover:underline flex items-center gap-1"
                  >
                    OpenMetadata <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {p.payload?.confluence_url && (
                  <a
                    href={p.payload.confluence_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent hover:underline flex items-center gap-1"
                  >
                    Confluence <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <span
                  className={`px-2 py-0.5 rounded text-[10px] ${
                    p.status === "approved" ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                  }`}
                >
                  {p.status === "approved" ? "Выполнено" : "Отклонено"}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {toast && (
        <div className="p-2.5 rounded-ui bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-300 flex justify-between items-center">
          <span>{toast}</span>
          <button onClick={() => setToast("")} className="text-emerald-200 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {layoutMode === "stacked" ? (
        <div className="space-y-4">
          {streamsSection}
          {proposalsSection}
        </div>
      ) : layoutMode === "proposals_first" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7">{proposalsSection}</div>
          <div className="lg:col-span-5">{streamsSection}</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6">{streamsSection}</div>
          <div className="lg:col-span-6">{proposalsSection}</div>
        </div>
      )}
    </div>
  );
}
