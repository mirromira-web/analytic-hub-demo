"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  ExternalLink,
  GitBranch,
  Inbox,
  MessageSquareText,
  Play,
  Radar,
  Search,
  Sparkles,
} from "lucide-react";
import { useUIConfig } from "@/context/UIConfigContext";
import { api, CONFLUENCE_URL, getWsUrl, IS_SAME_ORIGIN, OPENMETADATA_URL } from "@/lib/api";
import type {
  ActionProposalItem,
  DocumentItem,
  IncomingEventItem,
  OntologyNodeItem,
  ProjectItem,
  TabId,
  WatchdogAlertItem,
  WatchedDependencyItem,
} from "@/lib/types";
import { CommandCenterView } from "./CommandCenterView";
import { CustomWidgetsBar } from "./CustomWidgetsBar";
import { DocsAndAuditView } from "./DocsAndAuditView";
import { GrillingAndInterviewView } from "./GrillingAndInterviewView";
import { OntologyGraphView } from "./OntologyGraphView";
import { UICustomizerDrawer } from "./UICustomizerDrawer";
import { WatchdogView } from "./WatchdogView";

const TAB_ICONS: Record<TabId, React.ReactNode> = {
  command: <Inbox className="w-4 h-4" />,
  ontology: <GitBranch className="w-4 h-4" />,
  docs: <BookOpen className="w-4 h-4" />,
  grilling: <MessageSquareText className="w-4 h-4" />,
  watchdog: <Radar className="w-4 h-4" />,
};

export function AppShell() {
  const { config } = useUIConfig();
  const [activeTab, setActiveTab] = useState<TabId>(config.layout.default_tab || "command");
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [events, setEvents] = useState<IncomingEventItem[]>([]);
  const [proposals, setProposals] = useState<ActionProposalItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [nodes, setNodes] = useState<OntologyNodeItem[]>([]);
  const [dependencies, setDependencies] = useState<WatchedDependencyItem[]>([]);
  const [alerts, setAlerts] = useState<WatchdogAlertItem[]>([]);
  const [uiDrawerOpen, setUiDrawerOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<{ chunks: any[]; nodes: any[] } | null>(null);
  const [liveToast, setLiveToast] = useState<string>("");
  const [simBusy, setSimBusy] = useState(false);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || projects[0] || null,
    [projects, selectedProjectId]
  );

  const loadWorkspace = useCallback(async (projId?: number) => {
    const projs = await api.getProjects();
    setProjects(projs);
    const pid = projId ?? selectedProjectId ?? projs[0]?.id;
    if (!pid) return;
    setSelectedProjectId(pid);
    const [evs, props, docs, graph, deps, al] = await Promise.all([
      api.getEvents(pid),
      api.getProposals(pid),
      api.getDocuments(pid),
      api.getOntologyGraph(pid),
      api.getDependencies(pid),
      api.getWatchdogAlerts(pid),
    ]);
    setEvents(evs);
    setProposals(props);
    setDocuments(docs);
    setNodes(graph.nodes);
    setDependencies(deps);
    setAlerts(al);
  }, [selectedProjectId]);

  useEffect(() => {
    loadWorkspace();
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      loadWorkspace(selectedProjectId);
    }
  }, [selectedProjectId]);

  // Global notifications WebSocket
  useEffect(() => {
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(getWsUrl("/ws/notifications"));
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "watchdog_alert") {
            setLiveToast(`Watchdog: ${msg.payload?.title || "Обнаружено изменение"}`);
            loadWorkspace();
          } else if (msg.type === "proposal_created") {
            setLiveToast(`Новое предложение: ${msg.payload?.title || ""}`);
            loadWorkspace();
          } else if (msg.type === "confluence_external_edit") {
            setLiveToast(`Внешняя правка в Confluence: ${msg.payload?.title || ""}`);
            loadWorkspace();
          }
        } catch {}
      };
    } catch {}
    return () => {
      ws?.close();
    };
  }, [loadWorkspace]);

  async function handleQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !searchQuery.trim()) return;
    const res = await api.searchContext(activeProject.id, searchQuery.trim());
    setSearchResult(res);
  }

  async function handleSimulate(key: string) {
    setSimBusy(true);
    try {
      await api.triggerSimulator(key);
      await loadWorkspace();
      if (key === "watchdog_breaking_change") {
        setActiveTab("watchdog");
      } else {
        setActiveTab("command");
      }
    } finally {
      setSimBusy(false);
    }
  }

  const orderedNav = useMemo(
    () => [...config.navigation].filter((n) => n.visible).sort((a, b) => a.order - b.order),
    [config.navigation]
  );

  const pendingCount = proposals.filter((p) => p.status === "pending").length;
  const openAlertsCount = alerts.filter((a) => a.status === "open").length;

  return (
    <div className="min-h-screen flex bg-app text-primary">
      {/* Sidebar */}
      <aside
        className="shrink-0 bg-surface border-r border-subtle flex flex-col justify-between transition-all duration-200"
        style={{ width: config.layout.sidebar_collapsed ? 72 : config.layout.sidebar_width }}
      >
        <div className="p-3 space-y-4">
          <div className="flex items-center gap-2.5 px-1">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-bold text-sm shrink-0"
              style={{ backgroundColor: "var(--accent)" }}
            >
              AH
            </div>
            {!config.layout.sidebar_collapsed && (
              <div className="min-w-0">
                <div className="font-bold text-sm truncate">Analytic HUB</div>
                <div className="text-[11px] text-muted truncate">Единое окно аналитика</div>
              </div>
            )}
          </div>

          {!config.layout.sidebar_collapsed && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-muted px-1">Проекты</div>
              {projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedProjectId(p.id)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition ${
                    activeProject?.id === p.id ? "bg-elevated font-semibold" : "hover:bg-elevated/50 text-muted"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{p.code}</div>
                    <div className="text-[10px] text-muted truncate">{p.name}</div>
                  </div>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      p.health === "red"
                        ? "bg-rose-500"
                        : p.health === "yellow"
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                    }`}
                  />
                </button>
              ))}
            </div>
          )}

          <nav className="space-y-1">
            {orderedNav.map((item) => {
              const badge =
                item.id === "command"
                  ? pendingCount
                  : item.id === "watchdog"
                  ? openAlertsCount
                  : 0;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition ${
                    activeTab === item.id
                      ? "text-white font-medium"
                      : "text-muted hover:bg-elevated hover:text-primary"
                  }`}
                  style={activeTab === item.id ? { backgroundColor: "var(--accent)" } : undefined}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {TAB_ICONS[item.id]}
                    {!config.layout.sidebar_collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!config.layout.sidebar_collapsed && badge > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-black/25 font-semibold">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {!config.layout.sidebar_collapsed && config.layout.show_simulator_panel && (
            <div className="p-2.5 rounded-ui bg-elevated/50 border border-subtle space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-muted font-semibold flex items-center gap-1">
                <Play className="w-3 h-3 text-accent" /> Демо-симулятор
              </div>
              <button
                onClick={() => handleSimulate("email_meeting_request")}
                disabled={simBusy}
                className="w-full text-left text-[11px] px-2 py-1.5 rounded bg-surface hover:bg-accent/20 border border-subtle"
              >
                1. Письмо (встреча + риск)
              </button>
              <button
                onClick={() => handleSimulate("call_transcript_ontology")}
                disabled={simBusy}
                className="w-full text-left text-[11px] px-2 py-1.5 rounded bg-surface hover:bg-accent/20 border border-subtle"
              >
                2. Созвон (SLA + OpenMetadata)
              </button>
              <button
                onClick={() => handleSimulate("watchdog_breaking_change")}
                disabled={simBusy}
                className="w-full text-left text-[11px] px-2 py-1.5 rounded bg-surface hover:bg-rose-500/20 border border-subtle"
              >
                3. Watchdog Breaking Change
              </button>
            </div>
          )}

          {!config.layout.sidebar_collapsed && (
            <CustomWidgetsBar
              widgets={config.custom_widgets}
              placement="sidebar_bottom"
              project={activeProject}
              nodes={nodes}
              documents={documents}
              alerts={alerts}
              proposals={proposals}
            />
          )}
        </div>

        <div className="p-3 border-t border-subtle space-y-1.5">
          <a
            href={OPENMETADATA_URL}
            target="_blank"
            rel="noreferrer"
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:opacity-90 text-xs text-accent"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {!config.layout.sidebar_collapsed && (IS_SAME_ORIGIN ? "OpenMetadata" : "OpenMetadata :8585")}
          </a>
          <a
            href={CONFLUENCE_URL}
            target="_blank"
            rel="noreferrer"
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:opacity-90 text-xs text-accent"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {!config.layout.sidebar_collapsed && (IS_SAME_ORIGIN ? "Test Confluence" : "Test Confluence :8090")}
          </a>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="bg-surface border-b border-subtle px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-base truncate">
                  {activeProject ? `${activeProject.code} · ${activeProject.name}` : "Загрузка..."}
                </h1>
                {activeProject && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-elevated text-muted flex items-center gap-1">
                    <Activity className="w-3 h-3 text-accent" /> {activeProject.status}
                  </span>
                )}
              </div>
              {activeProject && <div className="text-xs text-muted truncate">{activeProject.summary}</div>}
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {config.layout.show_quick_search && (
              <form onSubmit={handleQuickSearch} className="relative">
                <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-2.5" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="GraphRAG поиск..."
                  className="bg-elevated border border-subtle rounded-lg pl-8 pr-3 py-1.5 text-xs w-56 focus:outline-none focus:ring-1 focus:ring-accent"
                />
              </form>
            )}

            <button
              onClick={() => setUiDrawerOpen(true)}
              className="px-3 py-1.5 rounded-lg text-white text-xs font-medium flex items-center gap-1.5 shadow-sm"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              UI в чате
            </button>
          </div>
        </header>

        {/* Body */}
        <main className="flex-1 p-5 overflow-y-auto space-y-4">
          {liveToast && (
            <div className="p-2.5 rounded-ui bg-accent/15 border border-accent/40 text-xs flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-accent" />
                {liveToast}
              </span>
              <button onClick={() => setLiveToast("")} className="text-muted hover:text-primary">
                ✕
              </button>
            </div>
          )}

          {searchResult && (
            <div className="ui-card space-y-2 border-accent/50">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-accent">
                  Результаты Hybrid GraphRAG по «{searchQuery}» ({searchResult.chunks.length} чанков,{" "}
                  {searchResult.nodes.length} узлов)
                </span>
                <button onClick={() => setSearchResult(null)} className="text-muted hover:text-primary">
                  Закрыть ✕
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {searchResult.chunks.slice(0, 4).map((ch) => (
                  <div key={ch.chunk_id} className="p-2 rounded bg-elevated/60 border border-subtle">
                    <div className="font-semibold text-[11px] text-accent">{ch.source_label}</div>
                    <div className="text-primary/90 line-clamp-3 mt-0.5">{ch.content}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <CustomWidgetsBar
            widgets={config.custom_widgets}
            placement="top_bar"
            project={activeProject}
            nodes={nodes}
            documents={documents}
            alerts={alerts}
            proposals={proposals}
          />

          <CustomWidgetsBar
            widgets={config.custom_widgets}
            placement="dashboard_grid"
            project={activeProject}
            nodes={nodes}
            documents={documents}
            alerts={alerts}
            proposals={proposals}
          />

          {activeTab === "command" && (
            <CommandCenterView
              project={activeProject}
              events={events}
              proposals={proposals}
              layoutMode={config.layout.command_layout}
              onRefresh={() => loadWorkspace()}
              onOpenDocs={() => setActiveTab("docs")}
            />
          )}

          {activeTab === "ontology" && <OntologyGraphView project={activeProject} />}

          {activeTab === "docs" && (
            <DocsAndAuditView
              project={activeProject}
              documents={documents}
              onRefresh={() => loadWorkspace()}
              onGoToProposals={() => setActiveTab("command")}
            />
          )}

          {activeTab === "grilling" && (
            <GrillingAndInterviewView project={activeProject} onRefresh={() => loadWorkspace()} />
          )}

          {activeTab === "watchdog" && (
            <WatchdogView
              project={activeProject}
              dependencies={dependencies}
              alerts={alerts}
              onRefresh={() => loadWorkspace()}
              onGoToProposals={() => setActiveTab("command")}
            />
          )}
        </main>
      </div>

      <UICustomizerDrawer open={uiDrawerOpen} onClose={() => setUiDrawerOpen(false)} />
    </div>
  );
}
