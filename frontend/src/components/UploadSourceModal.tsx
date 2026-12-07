"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import type { ProjectItem } from "@/lib/types";

export function UploadSourceModal({
  open,
  projects,
  defaultProjectId,
  onClose,
  onIngested,
}: {
  open: boolean;
  projects: ProjectItem[];
  defaultProjectId?: number;
  onClose: () => void;
  onIngested: (projectCode: string, eventId?: number) => Promise<void>;
}) {
  const [projectId, setProjectId] = useState<number>(defaultProjectId || projects[0]?.id || 1);
  const [sourceType, setSourceType] = useState<"email" | "transcript" | "document">("email");
  const [title, setTitle] = useState("");
  const [sender, setSender] = useState("");
  const [rawText, setRawText] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const selectedProj = projects.find((p) => p.id === projectId) || projects[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !rawText.trim() || busy) return;
    setBusy(true);
    try {
      const res = await api.ingestEvent({
        project_id: selectedProj?.id,
        source_type: sourceType,
        title: title.trim(),
        sender: sender.trim() || "Входящий источник",
        raw_text: rawText.trim(),
      });
      setTitle("");
      setSender("");
      setRawText("");
      await onIngested(selectedProj?.code || "PAY-2026", res.event_id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || busy) return;
    setBusy(true);
    try {
      const res = await api.uploadEventFile(file, selectedProj?.id);
      await onIngested(selectedProj?.code || "PAY-2026", res.event_id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async (key: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.triggerSimulator(key);
      await onIngested("PAY-2026", res?.result?.event_id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] bg-black/30 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-white border border-[#E5E7EB] rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#F9FAFB] border-b border-[#E5E7EB] flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#111827]">+ Загрузить источник (письмо / встреча / файл)</h2>
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded border border-[#E5E7EB] bg-white text-xs text-[#6B7280] hover:text-[#111827]"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-[#6B7280] mb-1">Проект</label>
              <select
                value={selectedProj?.id || ""}
                onChange={(e) => setProjectId(Number(e.target.value))}
                className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-1.5 text-[#111827] font-semibold"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-[#6B7280] mb-1">Тип источника</label>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as any)}
                className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-1.5 text-[#111827] font-semibold"
              >
                <option value="email">✉ Письмо</option>
                <option value="transcript">🎙 Транскрипт встречи</option>
                <option value="document">📄 Документ / ТЗ</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Тема / Заголовок источника"
              className="rounded-lg border border-[#D1D5DB] px-3 py-1.5 text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
            <input
              type="text"
              value={sender}
              onChange={(e) => setSender(e.target.value)}
              placeholder="Отправитель / Участники"
              className="rounded-lg border border-[#D1D5DB] px-3 py-1.5 text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <textarea
            rows={4}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Вставьте текст письма, протокола встречи или требования..."
            className="w-full rounded-lg border border-[#D1D5DB] p-3 text-[#111827] focus:border-[#2563EB] focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] hover:bg-[#F3F4F6] cursor-pointer font-semibold text-[#374151]">
              📎 Загрузить файл (.txt / .md)
              <input type="file" className="hidden" onChange={handleFileUpload} />
            </label>
            <button
              type="submit"
              disabled={busy || !title.trim() || !rawText.trim()}
              className="px-4 py-1.5 rounded-lg bg-[#2563EB] text-white font-bold disabled:opacity-50"
            >
              {busy ? "Анализ агентом..." : "Обработать источник"}
            </button>
          </div>

          <div className="pt-3 border-t border-[#E5E7EB] space-y-2">
            <div className="text-[11px] font-bold text-[#6B7280] uppercase">Быстрые демо-сценарии:</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDemo("email_meeting_request")}
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#EFF6FF] font-semibold text-[#111827]"
              >
                ✉ Письмо (риск + встреча)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDemo("call_transcript_ontology")}
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#EFF6FF] font-semibold text-[#111827]"
              >
                🎙 Созвон (SLA 99.9% + Confluence)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDemo("watchdog_breaking_change")}
                className="px-2.5 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] font-semibold text-[#991B1B]"
              >
                ⚡ Watchdog Breaking Change
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
