const SAME_ORIGIN = process.env.NEXT_PUBLIC_SAME_ORIGIN === "true";

export const API_URL = SAME_ORIGIN
  ? ""
  : process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
export const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL || "ws://127.0.0.1:8000";
export const CONFLUENCE_URL = SAME_ORIGIN
  ? "/confluence"
  : process.env.NEXT_PUBLIC_CONFLUENCE_URL || "http://127.0.0.1:8090";
export const OPENMETADATA_URL = SAME_ORIGIN
  ? "/openmetadata"
  : process.env.NEXT_PUBLIC_OPENMETADATA_URL || "http://127.0.0.1:8585";
export const IS_SAME_ORIGIN = SAME_ORIGIN;

export function getWsUrl(path: string): string {
  if (SAME_ORIGIN && typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${path}`;
  }
  return `${WS_URL}${path}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Projects & Search
  getProjects: () => request<import("./types").ProjectItem[]>("/api/projects"),
  searchContext: (projectId: number, q: string) =>
    request<{
      chunks: { chunk_id: number; citation: string; source_label: string; content: string }[];
      nodes: import("./types").OntologyNodeItem[];
    }>(`/api/projects/${projectId}/search?q=${encodeURIComponent(q)}`),

  // Events & Simulator
  getEvents: (projectId?: number) =>
    request<import("./types").IncomingEventItem[]>(
      `/api/events${projectId ? `?project_id=${projectId}` : ""}`
    ),
  setEventRead: (eventId: number, isRead: boolean) =>
    request<{ id: number; is_read: boolean }>(`/api/events/${eventId}/read`, {
      method: "PATCH",
      body: JSON.stringify({ is_read: isRead }),
    }),
  ingestEvent: (payload: {
    project_id?: number;
    source_type: string;
    title: string;
    sender?: string;
    participants?: string[];
    raw_text: string;
  }) => request<any>("/api/events/ingest", { method: "POST", body: JSON.stringify(payload) }),
  uploadEventFile: (file: File, projectId?: number) => {
    const fd = new FormData();
    fd.append("file", file);
    if (projectId !== undefined) fd.append("project_id", String(projectId));
    return request<any>("/api/events/upload", { method: "POST", body: fd });
  },
  triggerSimulator: (scenarioKey: string) =>
    request<any>(`/api/simulator/trigger/${scenarioKey}`, { method: "POST" }),
  resetDemo: () =>
    request<{ reset: boolean }>("/api/simulator/reset-demo", { method: "POST" }),

  // Action Proposals
  getProposals: (projectId?: number, status?: string) => {
    const params = new URLSearchParams();
    if (projectId !== undefined) params.set("project_id", String(projectId));
    if (status) params.set("status", status);
    const qs = params.toString();
    return request<import("./types").ActionProposalItem[]>(
      `/api/proposals${qs ? `?${qs}` : ""}`
    );
  },
  approveProposal: (id: number, overrides: Record<string, any> = {}, resolutionNote = "") =>
    request<any>(`/api/proposals/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ overrides, resolution_note: resolutionNote }),
    }),
  rejectProposal: (id: number, reason = "Отклонено аналитиком") =>
    request<any>(`/api/proposals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  // Ontology
  getOntologyGraph: (projectId?: number) =>
    request<import("./types").OntologyGraphResponse>(
      `/api/ontology/graph${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  getNodeHistory: (nodeId: number) =>
    request<any[]>(`/api/ontology/nodes/${nodeId}/history`),
  getNodeImpact: (nodeId: number) =>
    request<any[]>(`/api/ontology/nodes/${nodeId}/impact`),

  // Documents & Confluence
  getDocuments: (projectId?: number) =>
    request<import("./types").DocumentItem[]>(
      `/api/documents${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  getDocumentTree: (projectId: number) =>
    request<import("./types").DocumentTreeResponse>(`/api/documents/tree?project_id=${projectId}`),
  decideDocBlock: (docId: number, blockId: string, decision: "accepted" | "rejected" | null) =>
    request<import("./types").DocumentItem>(`/api/documents/${docId}/blocks/${encodeURIComponent(blockId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),
  acceptAllDocBlocks: (docId: number) =>
    request<import("./types").DocumentItem>(`/api/documents/${docId}/accept-all`, { method: "POST" }),
  acceptAllProjectDocBlocks: (projectId: number) =>
    request<import("./types").DocumentItem[]>(`/api/documents/project/${projectId}/accept-all`, {
      method: "POST",
    }),
  publishDocDirect: (docId: number, payload: { content_md?: string; space_key?: string; version_message?: string } = {}) =>
    request<import("./types").DocumentItem>(`/api/documents/${docId}/publish-direct`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createDocument: (payload: {
    project_id: number;
    doc_type: string;
    title: string;
    content_md: string;
    confluence_space_key?: string;
  }) => request<import("./types").DocumentItem>("/api/documents", { method: "POST", body: JSON.stringify(payload) }),
  updateDocument: (docId: number, payload: { title?: string; content_md?: string }) =>
    request<import("./types").DocumentItem>(`/api/documents/${docId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  generateDraft: (payload: {
    project_id: number;
    doc_type: string;
    title?: string;
    instructions?: string;
  }) => request<import("./types").DocumentItem>("/api/documents/generate", { method: "POST", body: JSON.stringify(payload) }),
  auditDocument: (docId: number, contentMd?: string) =>
    request<import("./types").DocumentItem>(`/api/documents/${docId}/audit`, {
      method: "POST",
      body: JSON.stringify({ content_md: contentMd }),
    }),
  proposePublishDocument: (docId: number, spaceKey?: string) =>
    request<any>(`/api/documents/${docId}/propose-publish`, {
      method: "POST",
      body: JSON.stringify({ space_key: spaceKey }),
    }),
  proposeDocChange: (
    docId: number,
    payload: {
      section_heading?: string;
      before_snippet?: string;
      after_snippet: string;
      full_patched_md?: string;
      reason: string;
      citations?: string[];
    }
  ) =>
    request<any>(`/api/documents/${docId}/propose-change`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncConfluence: (projectId: number) =>
    request<any>(`/api/documents/sync-confluence?project_id=${projectId}`, { method: "POST" }),
  generateInterviewScript: (payload: {
    project_id: number;
    stakeholder_name: string;
    focus_topic?: string;
  }) => request<any>("/api/documents/interview-script", { method: "POST", body: JSON.stringify(payload) }),

  // Grilling & Live Copilot
  getGrillingSessions: (projectId?: number) =>
    request<import("./types").GrillingSessionItem[]>(
      `/api/grilling${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  startGrilling: (payload: {
    project_id: number;
    mode: "chat" | "live";
    persona: string;
    document_id?: number;
  }) => request<import("./types").GrillingSessionItem>("/api/grilling/start", { method: "POST", body: JSON.stringify(payload) }),
  sendGrillingMessage: (sessionId: number, content: string) =>
    request<import("./types").GrillingSessionItem>(`/api/grilling/${sessionId}/message`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  finalizeGrilling: (sessionId: number) =>
    request<any>(`/api/grilling/${sessionId}/finalize`, { method: "POST" }),

  // Watchdog
  getDependencies: (projectId?: number) =>
    request<import("./types").WatchedDependencyItem[]>(
      `/api/watchdog/dependencies${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  createDependency: (payload: {
    project_id: number;
    name: string;
    source_type: string;
    target_ref: string;
  }) => request<any>("/api/watchdog/dependencies", { method: "POST", body: JSON.stringify(payload) }),
  runWatchdogCheck: () => request<any>("/api/watchdog/run-check", { method: "POST" }),
  simulateWatchdogSignal: (dependencyId: number, newPayload: string, summary: string) =>
    request<any>("/api/watchdog/simulate-signal", {
      method: "POST",
      body: JSON.stringify({ dependency_id: dependencyId, new_payload: newPayload, summary }),
    }),
  getWatchdogAlerts: (projectId?: number) =>
    request<import("./types").WatchdogAlertItem[]>(
      `/api/watchdog/alerts${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  resolveWatchdogAlert: (alertId: number) =>
    request<any>(`/api/watchdog/alerts/${alertId}/resolve`, { method: "POST" }),

  // Diagrams (BPMN 2.0 / UML)
  getDiagrams: (projectId?: number) =>
    request<import("./types").ProjectDiagramRecord[]>(
      `/api/diagrams${projectId !== undefined ? `?project_id=${projectId}` : ""}`
    ),
  saveDiagram: (projectId: number, notation: string, payload: { title: string; data: Record<string, any> }) =>
    request<import("./types").ProjectDiagramRecord>(`/api/diagrams/${projectId}/${notation}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  aiGenerateDiagram: (projectId: number, notation: string, prompt: string) =>
    request<{ diagram: import("./types").ProjectDiagramRecord; status_message: string }>(
      `/api/diagrams/${projectId}/${notation}/ai-generate`,
      { method: "POST", body: JSON.stringify({ prompt }) }
    ),
  insertDiagramIntoConfluence: (
    projectId: number,
    notation: string,
    payload: { document_id: number; title: string; notation_label: string; svg_html: string; mermaid: string }
  ) =>
    request<any>(`/api/diagrams/${projectId}/${notation}/insert-confluence`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Visual Annotations (multi-user shared comments)
  getAnnotations: (authorId?: string) =>
    request<import("./types").AnnotationsListResponse>(
      `/api/annotations${authorId ? `?author_id=${encodeURIComponent(authorId)}` : ""}`
    ),
  createAnnotation: (payload: {
    client_id?: string;
    author_id: string;
    author_name: string;
    screen_key: string;
    screen_label: string;
    region: "panel" | "header" | "main";
    region_label: string;
    target_label: string;
    rect: { left: number; top: number; width: number; height: number };
    scroll_at_capture: number;
    comment: string;
  }) =>
    request<import("./types").AnnotationItem>("/api/annotations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncAnnotations: (
    items: {
      client_id?: string;
      author_id: string;
      author_name: string;
      screen_key: string;
      screen_label: string;
      region: "panel" | "header" | "main";
      region_label: string;
      target_label: string;
      rect: { left: number; top: number; width: number; height: number };
      scroll_at_capture: number;
      comment: string;
    }[]
  ) =>
    request<import("./types").AnnotationsListResponse>("/api/annotations/sync", {
      method: "POST",
      body: JSON.stringify({ items }),
    }),
  deleteAnnotation: (id: string) =>
    request<{ deleted: boolean }>(`/api/annotations/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  clearAnnotations: (opts: { authorId?: string; confirmAll?: boolean }) => {
    const params = new URLSearchParams();
    if (opts.authorId) params.set("author_id", opts.authorId);
    if (opts.confirmAll) params.set("confirm_all", "true");
    return request<{ deleted_count: number }>(`/api/annotations?${params.toString()}`, {
      method: "DELETE",
    });
  },

  // Chat-Driven UI Config
  getUIConfig: () => request<import("./types").UIConfigResponse>("/api/ui-config"),
  chatUIConfig: (message: string) =>
    request<import("./types").UIConfigResponse>("/api/ui-config/chat", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  getUIHistory: () => request<import("./types").UIConfigHistoryItem[]>("/api/ui-config/history"),
  rollbackUIConfig: (versionId: number) =>
    request<import("./types").UIConfigResponse>(`/api/ui-config/rollback/${versionId}`, {
      method: "POST",
    }),
  resetUIConfig: () =>
    request<import("./types").UIConfigResponse>("/api/ui-config/reset", { method: "POST" }),
};
