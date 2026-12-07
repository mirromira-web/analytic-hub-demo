import type {
  ActionProposalItem,
  DiagramNotation,
  DocumentItem,
  IncomingEventItem,
  WorkspaceView,
} from "./types";

export const PAGE_SIZE = 30;

export type EventTypeKey = "email" | "meeting" | "watchdog";

export function getEventTypeKey(ev: IncomingEventItem): EventTypeKey {
  if (ev.source_type === "transcript") return "meeting";
  if (ev.source_type === "external_signal") return "watchdog";
  return "email";
}

export function getEventMeta(ev: IncomingEventItem): {
  typeKey: EventTypeKey;
  kind: string;
  icon: string;
  shortTitle: string;
  timeLabel: string;
} {
  const typeKey = getEventTypeKey(ev);
  const kind = typeKey === "meeting" ? "Встреча" : typeKey === "watchdog" ? "Watchdog" : "Письмо";
  const icon = typeKey === "meeting" ? "🎙" : typeKey === "watchdog" ? "⚡" : "✉";
  const shortTitle = ev.metadata?.short_title || ev.title;
  const timeLabel =
    ev.metadata?.time_label ||
    (ev.created_at
      ? new Date(ev.created_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      : "—");
  return { typeKey, kind, icon, shortTitle, timeLabel };
}

export function matchesEventQueryAndType(
  ev: IncomingEventItem,
  query: string,
  typeFilter: string
): boolean {
  if (typeFilter === "unread" && ev.is_read) return false;
  const { typeKey, kind, shortTitle } = getEventMeta(ev);
  if (typeFilter !== "all" && typeFilter !== "unread" && typeKey !== typeFilter) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [kind, ev.sender, shortTitle, ev.title, ev.processed_summary, ev.raw_text]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export type TaskToolKey = "editor" | "diagram" | "meeting" | "ontology" | "grilling";

export function getProposalToolInfo(p: ActionProposalItem): {
  tool: TaskToolKey;
  buttonText: string;
  hint: string;
} {
  const payloadTool = p.payload?.tool as TaskToolKey | undefined;
  const payloadBtn = p.payload?.buttonText as string | undefined;
  const payloadHint = p.payload?.hint as string | undefined;

  if (payloadTool && payloadBtn) {
    return { tool: payloadTool, buttonText: payloadBtn, hint: payloadHint || p.source_agent };
  }
  switch (p.proposal_type) {
    case "review_confluence_tree":
    case "publish_confluence_page":
    case "update_confluence_page":
      return { tool: "editor", buttonText: "Редактор", hint: payloadHint || "Confluence" };
    case "diagram_update":
      return { tool: "diagram", buttonText: "Схемы", hint: payloadHint || "BPMN 2.0 / UML" };
    case "schedule_meeting":
      return {
        tool: "meeting",
        buttonText: "Слоты",
        hint: payloadHint || `${(p.payload?.slots || []).length || 3} слота`,
      };
    case "grilling_ac":
      return { tool: "grilling", buttonText: "Гриллинг", hint: payloadHint || "AI-гриллинг" };
    default:
      return { tool: "ontology", buttonText: "Граф", hint: payloadHint || "OpenMetadata" };
  }
}

export function getScreenKey(
  view: WorkspaceView,
  homeMode: "cards" | "tasks",
  diagramNotation: DiagramNotation
): string {
  switch (view.kind) {
    case "home":
      return `home:${homeMode}`;
    case "project":
      return `project:${view.projectCode}`;
    case "doc":
      return `doc:${view.projectCode}:${view.docId || ""}`;
    case "event":
      return `event:${view.eventId}`;
    case "task":
      return `task:${view.proposalId}`;
    case "all_events":
      return `all_events:${view.projectCode}`;
    case "all_tasks":
      return `all_tasks:${view.projectCode}`;
    case "diagram":
      return `diagram:${view.projectCode}:${view.notation || diagramNotation}`;
    case "ontology":
      return `ontology:${view.projectCode}`;
    case "grilling":
      return `grilling:${view.projectCode}`;
    case "watchdog":
      return `watchdog:${view.projectCode}`;
  }
}

export function getScreenLabel(
  view: WorkspaceView,
  homeMode: "cards" | "tasks",
  diagramNotation: DiagramNotation,
  docs: DocumentItem[],
  events: IncomingEventItem[],
  proposals: ActionProposalItem[]
): string {
  switch (view.kind) {
    case "home":
      return homeMode === "cards" ? "Основное окно · Проекты" : "Основное окно · Задачи";
    case "project":
      return `Проект · ${view.projectCode}`;
    case "doc": {
      const doc = docs.find((d) => d.id === view.docId);
      return doc
        ? `Confluence · ${doc.confluence_space_key} / ${doc.folder_name} / ${doc.title}`
        : `Confluence · ${view.projectCode}`;
    }
    case "event": {
      const ev = events.find((e) => e.id === view.eventId);
      if (!ev) return `Событие #${view.eventId}`;
      const meta = getEventMeta(ev);
      return `${view.projectCode} · ${meta.kind}: ${ev.sender}`;
    }
    case "task": {
      const prop = proposals.find((p) => p.id === view.proposalId);
      return prop ? `${view.projectCode} · ${prop.title}` : `Задача #${view.proposalId}`;
    }
    case "all_events":
      return `Полная лента событий · ${view.projectCode}`;
    case "all_tasks":
      return `Все задачи · ${view.projectCode}`;
    case "diagram":
      return `Редактор схем · ${view.projectCode} (${(view.notation || diagramNotation).toUpperCase()})`;
    case "ontology":
      return `Онтология OpenMetadata · ${view.projectCode}`;
    case "grilling":
      return `Гриллинг / Интервью · ${view.projectCode}`;
    case "watchdog":
      return `Watchdog · ${view.projectCode}`;
  }
}
