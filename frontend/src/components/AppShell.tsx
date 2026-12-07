"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useUIConfig } from "@/context/UIConfigContext";
import { api, getWsUrl } from "@/lib/api";
import type {
  ActionProposalItem,
  AnnotationAuthorSummary,
  AnnotationItem,
  DiagramNotation,
  DocumentItem,
  IncomingEventItem,
  OntologyNodeItem,
  ProjectDiagramRecord,
  ProjectItem,
  SourceScrollMemory,
  WatchdogAlertItem,
  WatchedDependencyItem,
  WorkspaceView,
} from "@/lib/types";
import { getProposalToolInfo, getScreenKey, getScreenLabel } from "@/lib/v10Helpers";
import { ConfluenceTreeEditor } from "./ConfluenceTreeEditor";
import { CustomWidgetsBar } from "./CustomWidgetsBar";
import { DiagramEditorView } from "./DiagramEditorView";
import { EventDetailView } from "./EventDetailView";
import { GrillingAndInterviewView } from "./GrillingAndInterviewView";
import { HomeWorkspaceView, ProjectWorkspaceView } from "./HomeWorkspaceView";
import { LeftProjectsPanel } from "./LeftProjectsPanel";
import { OntologyGraphView } from "./OntologyGraphView";
import { AllEventsView, AllTasksView } from "./PaginatedListViews";
import { TaskToolView } from "./TaskToolView";
import { UICustomizerDrawer } from "./UICustomizerDrawer";
import { UploadSourceModal } from "./UploadSourceModal";
import {
  ANNOTATIONS_STORAGE_KEY,
  getOrCreateAuthorId,
  loadAuthorName,
  loadSavedAnnotations,
  saveAuthorName,
  VisualAnnotationLayer,
} from "./VisualAnnotationLayer";
import { WatchdogView } from "./WatchdogView";

function computeEventOrderSnapshot(
  projects: ProjectItem[],
  eventsList: IncomingEventItem[]
): Record<string, number[]> {
  const map: Record<string, number[]> = {};
  for (const pr of projects) {
    const prEvents = eventsList.filter((e) => e.project_id === pr.id);
    map[pr.code] = [...prEvents]
      .sort((a, b) => (a.is_read ? 1 : 0) - (b.is_read ? 1 : 0))
      .map((e) => e.id);
  }
  return map;
}

export function AppShell() {
  const { config } = useUIConfig();

  // Workspace data
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [events, setEvents] = useState<IncomingEventItem[]>([]);
  const [proposals, setProposals] = useState<ActionProposalItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [nodes, setNodes] = useState<OntologyNodeItem[]>([]);
  const [dependencies, setDependencies] = useState<WatchedDependencyItem[]>([]);
  const [alerts, setAlerts] = useState<WatchdogAlertItem[]>([]);
  const [diagrams, setDiagrams] = useState<ProjectDiagramRecord[]>([]);

  // Panel & navigation state
  const [panelPinned, setPanelPinned] = useState(true);
  const [panelHoverOpen, setPanelHoverOpen] = useState(false);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set(["PAY-2026"]));
  const [eventOrderByProject, setEventOrderByProject] = useState<Record<string, number[]>>({});
  const [eventSearchQuery, setEventSearchQuery] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState("all");

  const [homeMode, setHomeMode] = useState<"cards" | "tasks">("cards");
  const [view, setView] = useState<WorkspaceView>({ kind: "home" });
  const [diagramNotation, setDiagramNotation] = useState<DiagramNotation>("bpmn");
  const [sourceMemory, setSourceMemory] = useState<Record<number, SourceScrollMemory>>({});

  // Visual comments / annotations state (multi-user shared)
  const [annotateMode, setAnnotateMode] = useState(false);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [annotationAuthors, setAnnotationAuthors] = useState<AnnotationAuthorSummary[]>([]);
  const [currentAuthorId, setCurrentAuthorId] = useState<string>("usr_local");
  const [currentAuthorName, setCurrentAuthorName] = useState<string>("");
  const [annotationsSyncing, setAnnotationsSyncing] = useState(false);
  const annotationsLoadedRef = useRef(false);

  // Modals & drawers
  const [uiDrawerOpen, setUiDrawerOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [liveToast, setLiveToast] = useState("");
  const [badgePopped, setBadgePopped] = useState(false);

  const closeHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialOrderCapturedRef = useRef(false);
  const prevTotalNewRef = useRef<number | null>(null);

  useEffect(() => {
    if (!annotationsLoadedRef.current) return;
    try {
      window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(annotations));
    } catch {}
  }, [annotations]);

  const fetchColleagueAnnotations = useCallback(
    async (explicitAuthorId?: string, explicitAuthorName?: string) => {
      setAnnotationsSyncing(true);
      try {
        const uid = explicitAuthorId || currentAuthorId;
        const uname = (explicitAuthorName ?? currentAuthorName).trim() || "Аноним";
        const localItems = loadSavedAnnotations();
        const unsynced = localItems.filter((item) => !item.serverId && (item.comment || "").trim());

        let data;
        if (unsynced.length > 0) {
          data = await api.syncAnnotations(
            unsynced.map((u) => ({
              client_id: u.id,
              author_id: u.authorId || uid,
              author_name: u.authorName || uname,
              screen_key: u.screenKey,
              screen_label: u.screenLabel,
              region: u.region,
              region_label: u.regionLabel,
              target_label: u.targetLabel,
              rect: u.rect,
              scroll_at_capture: u.scrollAtCapture || 0,
              comment: u.comment,
            }))
          );
        } else {
          data = await api.getAnnotations();
        }
        annotationsLoadedRef.current = true;
        setAnnotations(data.annotations || []);
        setAnnotationAuthors(data.authors || []);
        return {
          total: data.total ?? (data.annotations || []).length,
          authorsCount: (data.authors || []).length,
        };
      } catch {
        const localFallback = loadSavedAnnotations();
        annotationsLoadedRef.current = true;
        setAnnotations(localFallback);
        return { total: localFallback.length, authorsCount: 0 };
      } finally {
        setAnnotationsSyncing(false);
      }
    },
    [currentAuthorId, currentAuthorName]
  );

  useEffect(() => {
    const uid = getOrCreateAuthorId();
    const uname = loadAuthorName();
    setCurrentAuthorId(uid);
    setCurrentAuthorName(uname);
    void fetchColleagueAnnotations(uid, uname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChangeAuthorName = useCallback((name: string) => {
    setCurrentAuthorName(name);
    saveAuthorName(name);
  }, []);

  const handleCreateAnnotation = useCallback(
    async (draft: Omit<AnnotationItem, "id" | "number" | "serverId" | "createdAt">) => {
      const clientId = `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        await api.createAnnotation({
          client_id: clientId,
          author_id: draft.authorId,
          author_name: draft.authorName,
          screen_key: draft.screenKey,
          screen_label: draft.screenLabel,
          region: draft.region,
          region_label: draft.regionLabel,
          target_label: draft.targetLabel,
          rect: draft.rect,
          scroll_at_capture: draft.scrollAtCapture,
          comment: draft.comment,
        });
        await fetchColleagueAnnotations(draft.authorId, draft.authorName);
      } catch {
        const fallbackItem: AnnotationItem = {
          ...draft,
          id: clientId,
          number: annotations.length + 1,
          createdAt: new Date().toISOString(),
        };
        setAnnotations((prev) => [...prev, fallbackItem]);
      }
    },
    [annotations.length, fetchColleagueAnnotations]
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      try {
        await api.deleteAnnotation(id);
        await fetchColleagueAnnotations();
      } catch {
        setAnnotations((prev) =>
          prev.filter((a) => a.id !== id).map((a, idx) => ({ ...a, number: idx + 1 }))
        );
      }
    },
    [fetchColleagueAnnotations]
  );

  const handleClearMyAnnotations = useCallback(async () => {
    try {
      await api.clearAnnotations({ authorId: currentAuthorId });
      await fetchColleagueAnnotations();
    } catch {
      setAnnotations((prev) =>
        prev.filter((a) => a.authorId !== currentAuthorId).map((a, idx) => ({ ...a, number: idx + 1 }))
      );
    }
  }, [currentAuthorId, fetchColleagueAnnotations]);

  const handleClearAllAnnotations = useCallback(async () => {
    try {
      await api.clearAnnotations({ confirmAll: true });
      await fetchColleagueAnnotations();
    } catch {
      setAnnotations([]);
      setAnnotationAuthors([]);
    }
  }, [fetchColleagueAnnotations]);

  const loadWorkspace = useCallback(async (recomputeOrder = false) => {
    const [projs, evs, props, docs, graph, deps, al, diags] = await Promise.all([
      api.getProjects(),
      api.getEvents(),
      api.getProposals(),
      api.getDocuments(),
      api.getOntologyGraph(),
      api.getDependencies(),
      api.getWatchdogAlerts(),
      api.getDiagrams(),
    ]);
    setProjects(projs);
    setEvents(evs);
    setProposals(props);
    setDocuments(docs);
    setNodes(graph.nodes || []);
    setDependencies(deps);
    setAlerts(al);
    setDiagrams(diags);

    if (!initialOrderCapturedRef.current || recomputeOrder) {
      initialOrderCapturedRef.current = true;
      setEventOrderByProject(computeEventOrderSnapshot(projs, evs));
    }
  }, []);

  useEffect(() => {
    loadWorkspace(true).catch(() => {});
  }, [loadWorkspace]);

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
            loadWorkspace(false);
          } else if (msg.type === "proposal_created") {
            setLiveToast(`Новое предложение: ${msg.payload?.title || ""}`);
            loadWorkspace(false);
          } else if (msg.type === "confluence_external_edit") {
            setLiveToast(`Внешняя правка в Confluence: ${msg.payload?.title || ""}`);
            loadWorkspace(false);
          }
        } catch {}
      };
    } catch {}
    return () => {
      ws?.close();
    };
  }, [loadWorkspace]);

  // Left-edge hover trigger
  const openHoverPanel = useCallback(() => {
    if (panelPinned || annotateMode) return;
    if (closeHoverTimerRef.current) clearTimeout(closeHoverTimerRef.current);
    setPanelHoverOpen(true);
  }, [panelPinned, annotateMode]);

  const scheduleCloseHoverPanel = useCallback(() => {
    if (panelPinned || annotateMode) return;
    if (closeHoverTimerRef.current) clearTimeout(closeHoverTimerRef.current);
    closeHoverTimerRef.current = setTimeout(() => {
      setPanelHoverOpen(false);
    }, 180);
  }, [panelPinned, annotateMode]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!panelPinned && !annotateMode && e.clientX <= 12) {
        openHoverPanel();
      }
    };
    document.addEventListener("mousemove", onMouseMove);
    return () => document.removeEventListener("mousemove", onMouseMove);
  }, [panelPinned, annotateMode, openHoverPanel]);

  // Group data by project code
  const projectByCode = useMemo(() => {
    const m: Record<string, ProjectItem> = {};
    for (const p of projects) m[p.code] = p;
    return m;
  }, [projects]);

  const eventsByProject = useMemo(() => {
    const m: Record<string, IncomingEventItem[]> = {};
    for (const p of projects) m[p.code] = [];
    for (const ev of events) {
      const proj = projects.find((p) => p.id === ev.project_id);
      if (proj) m[proj.code].push(ev);
    }
    return m;
  }, [projects, events]);

  const proposalsByProject = useMemo(() => {
    const m: Record<string, ActionProposalItem[]> = {};
    for (const p of projects) m[p.code] = [];
    for (const prop of proposals) {
      const proj = projects.find((p) => p.id === prop.project_id);
      if (proj) m[proj.code].push(prop);
    }
    return m;
  }, [projects, proposals]);

  const documentsByProject = useMemo(() => {
    const m: Record<string, DocumentItem[]> = {};
    for (const p of projects) m[p.code] = [];
    for (const doc of documents) {
      const proj = projects.find((p) => p.id === doc.project_id);
      if (proj) m[proj.code].push(doc);
    }
    return m;
  }, [projects, documents]);

  const nodesByProject = useMemo(() => {
    const m: Record<string, OntologyNodeItem[]> = {};
    for (const p of projects) m[p.code] = [];
    for (const nd of nodes) {
      const code = nd.project_code || projects.find((p) => p.id === nd.project_id)?.code;
      if (code && m[code]) m[code].push(nd);
    }
    return m;
  }, [projects, nodes]);

  const totalNew = useMemo(() => events.filter((e) => !e.is_read).length, [events]);
  const totalTodo = useMemo(() => proposals.filter((p) => p.status === "pending").length, [proposals]);

  useEffect(() => {
    if (prevTotalNewRef.current !== null && prevTotalNewRef.current !== totalNew) {
      setBadgePopped(true);
      const t = setTimeout(() => setBadgePopped(false), 350);
      prevTotalNewRef.current = totalNew;
      return () => clearTimeout(t);
    }
    prevTotalNewRef.current = totalNew;
  }, [totalNew]);

  // Navigation handlers
  const closeHoverIfUnpinned = () => {
    if (!panelPinned) setPanelHoverOpen(false);
  };

  const handleOpenEvent = async (projectCode: string, ev: IncomingEventItem) => {
    // Optimistically mark read WITHOUT reordering rows!
    if (!ev.is_read) {
      setEvents((prev) => prev.map((item) => (item.id === ev.id ? { ...item, is_read: true } : item)));
      api.setEventRead(ev.id, true).catch(() => {});
    }
    setView({ kind: "event", projectCode, eventId: ev.id });
    closeHoverIfUnpinned();
  };

  const handleMarkEventUnread = async (eventId: number) => {
    setEvents((prev) => prev.map((item) => (item.id === eventId ? { ...item, is_read: false } : item)));
    api.setEventRead(eventId, false).catch(() => {});
  };

  const handleOpenDocPage = (projectCode: string, docId?: number | null) => {
    setView({ kind: "doc", projectCode, docId: docId ?? null });
    closeHoverIfUnpinned();
  };

  const handleOpenDiagram = (
    projectCode: string,
    notation: DiagramNotation = diagramNotation,
    proposalId?: number | null,
    targetDocId?: number | null
  ) => {
    setDiagramNotation(notation);
    setView({ kind: "diagram", projectCode, notation, proposalId: proposalId ?? null, targetDocId: targetDocId ?? null });
    closeHoverIfUnpinned();
  };

  const handleOpenTask = (projectCode: string, prop: ActionProposalItem) => {
    const info = getProposalToolInfo(prop);
    if (info.tool === "diagram") {
      handleOpenDiagram(
        projectCode,
        (prop.payload?.diagramNotation as DiagramNotation) || "bpmn",
        prop.id,
        null
      );
      return;
    }
    if (info.tool === "editor") {
      handleOpenDocPage(projectCode, null);
      return;
    }
    setView({ kind: "task", projectCode, proposalId: prop.id });
    closeHoverIfUnpinned();
  };

  const handleNavTool = (nav: string) => {
    const [tool, code] = nav.split(":");
    const prEvs = eventsByProject[code] || [];
    const prProps = proposalsByProject[code] || [];
    if (tool === "confluence") handleOpenDocPage(code, null);
    else if (tool === "diagram") handleOpenDiagram(code, diagramNotation, null, null);
    else if (tool === "ontology") {
      setView({ kind: "ontology", projectCode: code });
      closeHoverIfUnpinned();
    } else if (tool === "grilling") {
      setView({ kind: "grilling", projectCode: code });
      closeHoverIfUnpinned();
    } else if (tool === "watchdog") {
      setView({ kind: "watchdog", projectCode: code });
      closeHoverIfUnpinned();
    } else if (tool === "all_events") {
      setView({ kind: "all_events", projectCode: code, page: 1, initialFilter: "all" });
      closeHoverIfUnpinned();
    } else if (tool === "all_events_unread") {
      const hasUnread = prEvs.some((e) => !e.is_read);
      setView({ kind: "all_events", projectCode: code, page: 1, initialFilter: hasUnread ? "unread" : "all" });
      closeHoverIfUnpinned();
    } else if (tool === "all_tasks") {
      setView({ kind: "all_tasks", projectCode: code, page: 1, initialFilter: "all" });
      closeHoverIfUnpinned();
    } else if (tool === "all_tasks_open") {
      const hasOpen = prProps.some((p) => p.status === "pending");
      setView({ kind: "all_tasks", projectCode: code, page: 1, initialFilter: hasOpen ? "open" : "all" });
      closeHoverIfUnpinned();
    }
  };

  const handleResortOrder = () => {
    setEventOrderByProject(computeEventOrderSnapshot(projects, events));
  };

  const handleResetDemo = async () => {
    await api.resetDemo();
    await loadWorkspace(true);
    setSourceMemory({});
    setEventSearchQuery("");
    setEventTypeFilter("all");
    setExpandedProjects(new Set(["PAY-2026"]));
    setHomeMode("cards");
    setDiagramNotation("bpmn");
    setView({ kind: "home" });
  };

  const handleJumpToAnnotationScreen = (screenKey: string) => {
    if (screenKey === "home" || screenKey.startsWith("home:")) {
      setHomeMode(screenKey === "home:tasks" ? "tasks" : "cards");
      setView({ kind: "home" });
    } else if (screenKey.startsWith("project:")) {
      setView({ kind: "project", projectCode: screenKey.slice(8) });
    } else if (screenKey.startsWith("doc:")) {
      const [, code, docIdStr] = screenKey.split(":");
      handleOpenDocPage(code, docIdStr ? Number(docIdStr) : null);
    } else if (screenKey.startsWith("event:")) {
      const evId = Number(screenKey.slice(6));
      const ev = events.find((e) => e.id === evId);
      const pr = projects.find((p) => p.id === ev?.project_id);
      if (ev && pr) handleOpenEvent(pr.code, ev);
    } else if (screenKey.startsWith("task:")) {
      const pid = Number(screenKey.slice(5));
      const prop = proposals.find((p) => p.id === pid);
      const pr = projects.find((p) => p.id === prop?.project_id);
      if (prop && pr) handleOpenTask(pr.code, prop);
    } else if (screenKey.startsWith("all_events:")) {
      setView({ kind: "all_events", projectCode: screenKey.slice(11), page: 1 });
    } else if (screenKey.startsWith("all_tasks:")) {
      setView({ kind: "all_tasks", projectCode: screenKey.slice(10), page: 1 });
    } else if (screenKey.startsWith("diagram:")) {
      const [, code, notat] = screenKey.split(":");
      handleOpenDiagram(code, (notat as DiagramNotation) || "bpmn", null, null);
    } else if (screenKey.startsWith("ontology:")) {
      setView({ kind: "ontology", projectCode: screenKey.slice(9) });
    } else if (screenKey.startsWith("grilling:")) {
      setView({ kind: "grilling", projectCode: screenKey.slice(9) });
    } else if (screenKey.startsWith("watchdog:")) {
      setView({ kind: "watchdog", projectCode: screenKey.slice(9) });
    }
  };

  const activeProjectCode =
    view.kind !== "home" ? view.projectCode : projects[0]?.code || "PAY-2026";
  const activeProject = projectByCode[activeProjectCode] || projects[0] || null;
  const activeScreenKey = getScreenKey(view, homeMode, diagramNotation);
  const activeScreenLabel = getScreenLabel(view, homeMode, diagramNotation, documents, events, proposals);

  const renderMainContent = () => {
    if (projects.length === 0) {
      return (
        <div className="max-w-3xl mx-auto py-16 text-center text-sm text-[#6B7280]">
          Загрузка рабочего пространства Analytic HUB...
        </div>
      );
    }

    if (view.kind === "home") {
      return (
        <HomeWorkspaceView
          projects={projects}
          eventsByProject={eventsByProject}
          proposalsByProject={proposalsByProject}
          homeMode={homeMode}
          setHomeMode={setHomeMode}
          onOpenProject={(code) => setView({ kind: "project", projectCode: code })}
          onOpenAllEvents={(code, pg = 1, initFilter = "all") =>
            setView({ kind: "all_events", projectCode: code, page: pg, initialFilter: initFilter })
          }
          onOpenAllTasks={(code, pg = 1, initFilter = "all") =>
            setView({ kind: "all_tasks", projectCode: code, page: pg, initialFilter: initFilter })
          }
          onOpenTask={handleOpenTask}
        />
      );
    }

    const pr = projectByCode[view.projectCode] || projects[0];
    if (!pr) return null;
    const prEvents = eventsByProject[pr.code] || [];
    const prProps = proposalsByProject[pr.code] || [];
    const prDocs = documentsByProject[pr.code] || [];
    const prNodes = nodesByProject[pr.code] || [];

    if (view.kind === "project") {
      return (
        <ProjectWorkspaceView
          project={pr}
          events={prEvents}
          proposals={prProps}
          documents={prDocs}
          ontologyNodes={prNodes}
          onGoHome={() => setView({ kind: "home" })}
          onNavTool={handleNavTool}
        />
      );
    }

    if (view.kind === "doc") {
      return (
        <ConfluenceTreeEditor
          project={pr}
          documents={prDocs}
          selectedDocId={view.docId}
          onSelectDocId={(docId) => setView({ kind: "doc", projectCode: pr.code, docId })}
          onGoHome={() => setView({ kind: "home" })}
          onOpenEvent={(evId) => {
            const ev = events.find((e) => e.id === evId);
            if (ev) handleOpenEvent(pr.code, ev);
          }}
          onOpenDiagramForPage={(code, docId) => handleOpenDiagram(code, diagramNotation, null, docId)}
          onRefresh={() => loadWorkspace(false)}
        />
      );
    }

    if (view.kind === "all_events") {
      return (
        <AllEventsView
          project={pr}
          events={prEvents}
          page={view.page}
          initialFilter={view.initialFilter || "all"}
          onPageChange={(pg) => setView({ ...view, page: pg })}
          onGoHome={() => setView({ kind: "home" })}
          onOpenEvent={(ev) => handleOpenEvent(pr.code, ev)}
          onOpenAllTasks={() => setView({ kind: "all_tasks", projectCode: pr.code, page: 1 })}
        />
      );
    }

    if (view.kind === "all_tasks") {
      return (
        <AllTasksView
          project={pr}
          proposals={prProps}
          page={view.page}
          initialFilter={view.initialFilter || "all"}
          onPageChange={(pg) => setView({ ...view, page: pg })}
          onGoHome={() => setView({ kind: "home" })}
          onOpenTask={(prop) => handleOpenTask(pr.code, prop)}
          onOpenAllEvents={() => setView({ kind: "all_events", projectCode: pr.code, page: 1 })}
        />
      );
    }

    if (view.kind === "event") {
      const ev = events.find((e) => e.id === view.eventId) || prEvents[0];
      if (!ev) return null;
      return (
        <EventDetailView
          project={pr}
          event={ev}
          documents={prDocs}
          proposals={prProps}
          memory={sourceMemory[ev.id] || { collapsed: false, scrollTop: 0, anchorIndex: 0 }}
          onUpdateMemory={(eid, patch) =>
            setSourceMemory((prev) => ({
              ...prev,
              [eid]: { ...(prev[eid] || { collapsed: false, scrollTop: 0, anchorIndex: 0 }), ...patch },
            }))
          }
          onMarkUnread={handleMarkEventUnread}
          onGoHome={() => setView({ kind: "home" })}
          onOpenAllEvents={() => setView({ kind: "all_events", projectCode: pr.code, page: 1 })}
          onOpenDocPage={handleOpenDocPage}
          onOpenTask={(prop) => handleOpenTask(pr.code, prop)}
        />
      );
    }

    if (view.kind === "task") {
      const prop = proposals.find((p) => p.id === view.proposalId) || prProps[0];
      if (!prop) return null;
      return (
        <TaskToolView
          project={pr}
          proposal={prop}
          onGoHome={() => setView({ kind: "home" })}
          onOpenOntology={() => setView({ kind: "ontology", projectCode: pr.code })}
          onOpenDiagram={() => handleOpenDiagram(pr.code, diagramNotation, null, null)}
          onRefresh={() => loadWorkspace(false)}
        />
      );
    }

    if (view.kind === "diagram") {
      const linkedProp = view.proposalId
        ? proposals.find((p) => p.id === view.proposalId) || null
        : null;
      return (
        <DiagramEditorView
          project={pr}
          projects={projects}
          documents={prDocs}
          ontologyNodes={prNodes}
          diagrams={diagrams}
          notation={view.notation || diagramNotation}
          setNotation={(n) => {
            setDiagramNotation(n);
            setView({ ...view, notation: n });
          }}
          linkedProposal={linkedProp}
          initialTargetDocId={view.targetDocId}
          onSelectProjectCode={(code) => handleOpenDiagram(code, view.notation || diagramNotation, null, null)}
          onGoHome={() => setView({ kind: "home" })}
          onOpenDocPage={handleOpenDocPage}
          onRefresh={() => loadWorkspace(false)}
        />
      );
    }

    if (view.kind === "ontology") {
      return (
        <OntologyGraphView
          project={pr}
          onGoHome={() => setView({ kind: "home" })}
          onGenerateUmlFromOntology={async (code) => {
            const targetProj = projectByCode[code];
            if (targetProj) {
              await api.aiGenerateDiagram(targetProj.id, "uml_class", "Сгенерировать из онтологии OpenMetadata");
              await loadWorkspace(false);
            }
            handleOpenDiagram(code, "uml_class", null, null);
          }}
        />
      );
    }

    if (view.kind === "grilling") {
      return (
        <GrillingAndInterviewView
          project={pr}
          proposals={prProps}
          onRefresh={() => loadWorkspace(false)}
          onGoHome={() => setView({ kind: "home" })}
        />
      );
    }

    if (view.kind === "watchdog") {
      return (
        <WatchdogView
          project={pr}
          events={prEvents}
          dependencies={dependencies.filter((d) => d.project_id === pr.id)}
          alerts={alerts.filter((a) => a.project_id === pr.id)}
          onRefresh={() => loadWorkspace(false)}
          onGoHome={() => setView({ kind: "home" })}
          onOpenEvent={(ev) => handleOpenEvent(pr.code, ev)}
          onOpenConfluence={() => handleOpenDocPage(pr.code, null)}
          onOpenOntology={() => setView({ kind: "ontology", projectCode: pr.code })}
          onOpenDiagram={() => handleOpenDiagram(pr.code, diagramNotation, null, null)}
        />
      );
    }

    return null;
  };

  return (
    <div className="bg-app text-primary antialiased h-screen overflow-hidden flex flex-col">
      {/* Left-Edge Hover Trigger Zone (active when panel is unpinned/hidden) */}
      {!panelPinned && (
        <div
          id="left-edge-hotspot"
          onMouseEnter={openHoverPanel}
          className="fixed left-0 top-0 bottom-0 w-4 z-50 flex items-center justify-start group cursor-pointer"
          title="Наведите мышь сюда без клика, чтобы открыть панель"
        >
          <div className="w-1.5 h-24 rounded-r-full bg-[#2563EB]/45 group-hover:bg-[#2563EB] group-hover:w-2 transition-all duration-150" />
        </div>
      )}

      {/* Top Header */}
      <header
        id="app-top-header"
        className="shrink-0 z-[80] bg-surface border-b border-subtle px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-3 flex-wrap">
          <button
            id="panel-trigger-btn"
            type="button"
            onClick={() => {
              if (panelPinned) {
                setPanelPinned(false);
                setPanelHoverOpen(false);
              } else {
                setPanelHoverOpen((v) => !v);
              }
            }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] hover:bg-[#EFF6FF] hover:border-[#93C5FD] text-xs font-semibold text-[#111827] transition"
          >
            <span>☰ События и проекты</span>
            <span className="inline-flex items-center gap-1">
              <span
                className={`px-1.5 py-0.5 rounded border font-bold tabular-nums ${
                  totalNew > 0
                    ? "bg-[#DBEAFE] text-[#1D4ED8] border-[#60A5FA]"
                    : "bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]"
                } ${badgePopped ? "badge-pop" : ""}`}
              >
                {totalNew > 0 ? `+${totalNew}` : "0"}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#111827] border border-[#D1D5DB] font-bold tabular-nums">
                {totalTodo}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setView({ kind: "home" })}
            className="flex items-center gap-2 hover:opacity-85 text-left"
            title="Вернуться в основное окно"
          >
            <span
              className="w-6 h-6 rounded-md text-white text-xs font-bold inline-flex items-center justify-center"
              style={{ backgroundColor: "var(--accent)" }}
            >
              AH
            </span>
            <span className="text-sm font-bold text-[#111827]">Analytic HUB</span>
          </button>

          <span className="hidden xl:inline text-xs text-[#6B7280]">
            {panelPinned
              ? "Порядок ленты стабилен при клике · «↻ Обновить порядок» поднимает оставшиеся новые вверх"
              : "Подведите мышь к левому краю (без клика), чтобы быстро выдвинуть проекты"}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            id="annotate-toggle-btn"
            type="button"
            onClick={() => setAnnotateMode((v) => !v)}
            className={
              annotateMode
                ? "px-3 py-1.5 rounded-lg border border-[#EA580C] bg-[#EA580C] text-xs font-bold text-white shadow-sm transition"
                : "px-3 py-1.5 rounded-lg border border-[#FDBA74] bg-[#FFF7ED] hover:bg-[#FFEDD5] text-xs font-bold text-[#C2410C] transition"
            }
          >
            {annotateMode ? "✎ Режим комментариев ВКЛ (Готово)" : "✎ Комментировать"}
          </button>

          <button
            id="comments-drawer-btn"
            type="button"
            onClick={() => {
              const nextOpen = !commentsDrawerOpen;
              setCommentsDrawerOpen(nextOpen);
              if (nextOpen) {
                void fetchColleagueAnnotations();
              }
            }}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
              annotations.length > 0
                ? "border-[#EA580C]/50 bg-[#FFF7ED] text-[#9A3412] hover:bg-[#FFEDD5]"
                : "border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F3F4F6]"
            }`}
          >
            {annotationAuthors.length > 0
              ? `Комментарии (${annotations.length} · ${annotationAuthors.length} чел.)`
              : `Комментарии (${annotations.length})`}
          </button>

          <button
            id="collect-colleague-comments-btn"
            type="button"
            disabled={annotationsSyncing}
            onClick={async () => {
              const res = await fetchColleagueAnnotations();
              setCommentsDrawerOpen(true);
              setLiveToast(
                `Забраны комментарии коллег: ${res.total} комм. (${res.authorsCount} чел.)`
              );
            }}
            title="Загрузить с сервера все комментарии, оставленные коллегами"
            className="px-3 py-1.5 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-semibold text-[#1D4ED8] transition disabled:opacity-60"
          >
            {annotationsSyncing ? "⏳ Забираю..." : "🔄 Забрать комм. коллег"}
          </button>

          <button
            type="button"
            onClick={handleResortOrder}
            title="Отсортировать оставшиеся новые события наверх"
            className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
          >
            ↻ Обновить порядок
          </button>

          <button
            type="button"
            onClick={handleResetDemo}
            className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
          >
            ↺ Сбросить демо
          </button>

          <button
            type="button"
            onClick={() => setUiDrawerOpen(true)}
            className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            UI в чате
          </button>

          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="px-3 py-1.5 rounded-lg text-white text-xs font-semibold hover:opacity-95"
            style={{ backgroundColor: "var(--accent)" }}
          >
            + Загрузить источник
          </button>
        </div>
      </header>

      {/* Workspace Area: Independent Scrolling */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <LeftProjectsPanel
          projects={projects}
          eventsByProject={eventsByProject}
          proposalsByProject={proposalsByProject}
          eventOrderByProject={eventOrderByProject}
          expandedProjects={expandedProjects}
          onToggleProject={(code) =>
            setExpandedProjects((prev) => {
              const next = new Set(prev);
              if (next.has(code)) next.delete(code);
              else next.add(code);
              return next;
            })
          }
          panelPinned={panelPinned}
          panelHoverOpen={panelHoverOpen}
          onTogglePin={() => {
            setPanelPinned((v) => !v);
            setPanelHoverOpen(false);
          }}
          onCloseHover={() => setPanelHoverOpen(false)}
          onPanelMouseEnter={() => {
            if (closeHoverTimerRef.current) clearTimeout(closeHoverTimerRef.current);
          }}
          onPanelMouseLeave={scheduleCloseHoverPanel}
          eventSearchQuery={eventSearchQuery}
          setEventSearchQuery={setEventSearchQuery}
          eventTypeFilter={eventTypeFilter}
          setEventTypeFilter={setEventTypeFilter}
          view={view}
          onOpenEvent={handleOpenEvent}
          onOpenTask={handleOpenTask}
          onOpenAllEvents={(code, pg = 1, initFilter = "all") => {
            setView({ kind: "all_events", projectCode: code, page: pg, initialFilter: initFilter });
            closeHoverIfUnpinned();
          }}
          onOpenAllTasks={(code, pg = 1, initFilter = "all") => {
            setView({ kind: "all_tasks", projectCode: code, page: pg, initialFilter: initFilter });
            closeHoverIfUnpinned();
          }}
        />

        <main id="main-canvas" className="flex-1 min-w-0 h-full overflow-y-auto px-4 sm:px-8 py-6 space-y-4">
          {liveToast && (
            <div className="max-w-5xl mx-auto p-2.5 rounded-xl bg-[#EFF6FF] border border-[#93C5FD] text-xs text-[#1E3A8A] flex items-center justify-between">
              <span>🔔 {liveToast}</span>
              <button type="button" onClick={() => setLiveToast("")} className="font-bold px-1">
                ✕
              </button>
            </div>
          )}

          {config.custom_widgets.length > 0 && (
            <div className="max-w-5xl mx-auto space-y-2">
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
            </div>
          )}

          {renderMainContent()}
        </main>
      </div>

      <VisualAnnotationLayer
        annotateMode={annotateMode}
        setAnnotateMode={setAnnotateMode}
        drawerOpen={commentsDrawerOpen}
        setDrawerOpen={setCommentsDrawerOpen}
        annotations={annotations}
        authors={annotationAuthors}
        currentAuthorId={currentAuthorId}
        currentAuthorName={currentAuthorName}
        onChangeAuthorName={handleChangeAuthorName}
        onCreateAnnotation={handleCreateAnnotation}
        onDeleteAnnotation={handleDeleteAnnotation}
        onClearMyAnnotations={handleClearMyAnnotations}
        onClearAllAnnotations={handleClearAllAnnotations}
        onFetchColleagueAnnotations={() => fetchColleagueAnnotations()}
        isSyncing={annotationsSyncing}
        currentScreenKey={activeScreenKey}
        currentScreenLabel={activeScreenLabel}
        panelVisible={panelPinned || panelHoverOpen}
        onJumpToScreen={handleJumpToAnnotationScreen}
      />

      <UICustomizerDrawer open={uiDrawerOpen} onClose={() => setUiDrawerOpen(false)} />

      <UploadSourceModal
        open={uploadModalOpen}
        projects={projects}
        defaultProjectId={activeProject?.id}
        onClose={() => setUploadModalOpen(false)}
        onIngested={async (projectCode, eventId) => {
          await loadWorkspace(true);
          if (eventId) {
            setView({ kind: "event", projectCode, eventId });
          }
        }}
      />
    </div>
  );
}
