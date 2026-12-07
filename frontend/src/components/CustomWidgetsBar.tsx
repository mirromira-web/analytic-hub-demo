"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import { CONFLUENCE_URL } from "@/lib/api";
import type {
  ActionProposalItem,
  CustomWidgetConfig,
  DocumentItem,
  OntologyNodeItem,
  ProjectItem,
  WatchdogAlertItem,
} from "@/lib/types";

export function CustomWidgetsBar({
  widgets,
  placement,
  project,
  nodes,
  documents,
  alerts,
  proposals,
}: {
  widgets: CustomWidgetConfig[];
  placement: "top_bar" | "sidebar_bottom" | "dashboard_grid";
  project: ProjectItem | null;
  nodes: OntologyNodeItem[];
  documents: DocumentItem[];
  alerts: WatchdogAlertItem[];
  proposals: ActionProposalItem[];
}) {
  const list = widgets.filter((w) => w.placement === placement);
  if (!list.length) return null;

  return (
    <div
      className={
        placement === "dashboard_grid"
          ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mb-4"
          : placement === "top_bar"
          ? "flex flex-wrap gap-2 mb-3"
          : "space-y-2 mt-3"
      }
    >
      {list.map((w) => {
        if (w.widget_type === "kpi_counter") {
          return (
            <div key={w.id} className="ui-card flex items-center gap-4 text-xs">
              <div className="font-semibold text-primary">{w.title}:</div>
              <div>
                Предложений: <strong className="text-accent">{proposals.filter((p) => p.status === "pending").length}</strong>
              </div>
              <div>
                Алерты: <strong className="text-rose-400">{alerts.filter((a) => a.status === "open").length}</strong>
              </div>
              <div>
                Узлы онтологии: <strong>{nodes.length}</strong>
              </div>
              <div>
                Confluence: <strong>{documents.filter((d) => d.confluence_page_id).length}</strong>
              </div>
            </div>
          );
        }

        if (w.widget_type === "ontology_list") {
          const filtered = nodes
            .filter((n) => !w.filter_entity_type || n.entity_type === w.filter_entity_type)
            .slice(0, w.limit || 5);
          return (
            <div key={w.id} className="ui-card text-xs space-y-2">
              <div className="font-semibold text-sm flex items-center justify-between">
                <span>{w.title}</span>
                <span className="text-muted text-[11px]">{filtered.length}</span>
              </div>
              {filtered.length === 0 ? (
                <div className="text-muted">Нет записей</div>
              ) : (
                <ul className="space-y-1">
                  {filtered.map((n) => (
                    <li key={n.id} className="p-1.5 rounded bg-elevated/60 flex justify-between gap-2">
                      <span className="truncate">{n.title}</span>
                      <span className="text-muted shrink-0">{n.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        }

        if (w.widget_type === "confluence_pages") {
          const docs = documents.slice(0, w.limit || 5);
          return (
            <div key={w.id} className="ui-card text-xs space-y-2">
              <div className="font-semibold text-sm">{w.title}</div>
              <ul className="space-y-1">
                {docs.map((d) => (
                  <li key={d.id} className="p-1.5 rounded bg-elevated/60 flex justify-between gap-2">
                    <span className="truncate">{d.title}</span>
                    {d.confluence_url ? (
                      <a
                        href={d.confluence_url || CONFLUENCE_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline shrink-0"
                      >
                        v{d.confluence_version || d.version}
                      </a>
                    ) : (
                      <span className="text-muted shrink-0">draft</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        }

        if (w.widget_type === "watchdog_alerts") {
          const al = alerts.slice(0, w.limit || 5);
          return (
            <div key={w.id} className="ui-card text-xs space-y-2">
              <div className="font-semibold text-sm">{w.title}</div>
              {al.length === 0 ? (
                <div className="text-muted">Алертов нет</div>
              ) : (
                <ul className="space-y-1">
                  {al.map((a) => (
                    <li key={a.id} className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30">
                      <div className="font-medium truncate">{a.title}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        }

        return (
          <div key={w.id} className="ui-card text-xs prose-ui">
            <div className="font-semibold text-sm mb-1">{w.title}</div>
            <ReactMarkdown>{w.markdown_content || project?.summary || ""}</ReactMarkdown>
          </div>
        );
      })}
    </div>
  );
}
