"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Plus, Radar, RefreshCw, Zap } from "lucide-react";
import { api } from "@/lib/api";
import type { ProjectItem, WatchdogAlertItem, WatchedDependencyItem } from "@/lib/types";

export function WatchdogView({
  project,
  dependencies,
  alerts,
  onRefresh,
  onGoToProposals,
}: {
  project: ProjectItem | null;
  dependencies: WatchedDependencyItem[];
  alerts: WatchdogAlertItem[];
  onRefresh: () => Promise<void>;
  onGoToProposals: () => void;
}) {
  const [name, setName] = useState("");
  const [sourceType, setSourceType] = useState("openmetadata_domain");
  const [targetRef, setTargetRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  async function handleAddDep(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !name.trim() || !targetRef.trim()) return;
    setBusy(true);
    try {
      await api.createDependency({
        project_id: project.id,
        name: name.trim(),
        source_type: sourceType,
        target_ref: targetRef.trim(),
      });
      setName("");
      setTargetRef("");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleRunCheck() {
    setBusy(true);
    try {
      const res = await api.runWatchdogCheck();
      await onRefresh();
      setStatusMsg(`Проверка завершена. Новых алертов: ${res.alerts_created?.length || 0}.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateBreaking() {
    setBusy(true);
    try {
      const res = await api.triggerSimulator("watchdog_breaking_change");
      await onRefresh();
      setStatusMsg(
        `Смоделирован Breaking Change в AUTH-CORE! Алертов Watchdog: ${res.alerts_created?.length || 0}. Проактивные правки Confluence ждут аппрува.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(alertId: number) {
    await api.resolveWatchdogAlert(alertId);
    await onRefresh();
  }

  return (
    <div className="space-y-4">
      {statusMsg && (
        <div className="p-2.5 rounded-ui bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 flex justify-between items-center">
          <span>{statusMsg}</span>
          <button onClick={onGoToProposals} className="font-semibold text-accent hover:underline">
            Открыть предложения правок →
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-4">
          <div className="ui-card space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Radar className="w-4 h-4 text-accent" />
                Отслеживаемые зависимости ({dependencies.length})
              </h3>
              <button
                onClick={handleRunCheck}
                disabled={busy}
                className="px-2.5 py-1 rounded-lg bg-elevated text-xs flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                Проверить
              </button>
            </div>

            <button
              onClick={handleSimulateBreaking}
              disabled={busy}
              className="w-full py-2 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30 text-xs font-medium flex items-center justify-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" />
              Симулировать Breaking Change в AUTH-CORE
            </button>

            <div className="space-y-2">
              {dependencies.map((d) => (
                <div key={d.id} className="p-2.5 rounded-lg bg-elevated/50 border border-subtle text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{d.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        d.status === "changed"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-emerald-500/20 text-emerald-400"
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted">
                    {d.source_type} · <code>{d.target_ref}</code>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleAddDep} className="ui-card space-y-2 text-xs">
            <div className="font-semibold flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-accent" /> Добавить зависимость в Watchdog
            </div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Название (например: OpenAPI Платёжного провайдера)"
              className="w-full bg-elevated border border-subtle rounded-lg px-2.5 py-1.5"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className="bg-elevated border border-subtle rounded-lg px-2 py-1.5"
              >
                <option value="openmetadata_domain">OpenMetadata Domain</option>
                <option value="confluence_space">Confluence Space</option>
                <option value="http_openapi">HTTP / OpenAPI URL</option>
                <option value="rss_feed">RSS / Changelog</option>
              </select>
              <input
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                placeholder="AUTH / https://..."
                className="bg-elevated border border-subtle rounded-lg px-2.5 py-1.5"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-1.5 rounded-lg text-white font-medium"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Подключить мониторинг
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 ui-card space-y-3">
          <h3 className="font-semibold text-sm">Алерты и зона поражения (Blast Radius) ({alerts.length})</h3>
          {alerts.length === 0 ? (
            <div className="text-xs text-muted py-12 text-center">
              Критических изменений зависимостей пока не зафиксировано. Отредактируйте контракт в OpenMetadata (:8585), страницу в пространстве AUTH Confluence (:8090) или нажмите кнопку симуляции слева.
            </div>
          ) : (
            <div className="space-y-3">
              {alerts.map((a) => (
                <div key={a.id} className="p-3 rounded-ui bg-elevated/60 border border-rose-500/30 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-semibold">
                        {a.severity} · {a.status}
                      </span>
                      <h4 className="font-semibold text-sm mt-1 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-400" />
                        {a.title}
                      </h4>
                    </div>
                    {a.status === "open" && (
                      <button
                        onClick={() => handleResolve(a.id)}
                        className="px-2 py-1 rounded bg-elevated hover:bg-emerald-600 hover:text-white text-[11px] flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> Закрыть
                      </button>
                    )}
                  </div>
                  <p className="text-primary/90">{a.summary}</p>
                  {a.diff_summary && (
                    <div className="p-2 rounded bg-surface/80 border border-subtle text-[11px]">
                      <strong>Diff:</strong> {a.diff_summary}
                    </div>
                  )}
                  {a.impacted_nodes.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-muted">Затронутые узлы онтологии:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {a.impacted_nodes.map((n, idx) => (
                          <span key={idx} className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[11px]">
                            [{n.project_code}] {n.entity_type}: {n.title} (hop {n.hop})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    onClick={onGoToProposals}
                    className="text-accent font-medium hover:underline text-[11px]"
                  >
                    Открыть предложенные Watchdog правки Confluence и встречи →
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
