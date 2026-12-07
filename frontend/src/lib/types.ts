export type TabId = "command" | "ontology" | "docs" | "grilling" | "watchdog";

export interface ProjectMetrics {
  pending_proposals: number;
  open_alerts: number;
  documents: number;
  ontology_nodes: number;
  events: number;
}

export interface ProjectItem {
  id: number;
  code: string;
  name: string;
  description: string;
  status: string;
  health: "green" | "yellow" | "red";
  owner: string;
  confluence_space_key: string;
  summary: string;
  updated_at: string | null;
  metrics: ProjectMetrics;
}

export interface IncomingEventItem {
  id: number;
  project_id: number;
  source_type: string;
  title: string;
  sender: string;
  participants: string[];
  raw_text: string;
  processed_summary: string;
  status: string;
  created_at: string | null;
}

export interface ActionProposalItem {
  id: number;
  project_id: number;
  source_agent: string;
  proposal_type:
    | "schedule_meeting"
    | "status_update"
    | "ontology_patch"
    | "publish_confluence_page"
    | "update_confluence_page"
    | string;
  title: string;
  rationale: string;
  payload: Record<string, any>;
  citations: string[];
  status: "pending" | "approved" | "rejected";
  resolution_note: string;
  created_at: string | null;
  resolved_at: string | null;
}

export interface OntologyNodeItem {
  id: number;
  fqn?: string;
  domain?: string;
  project_id?: number;
  project_code: string;
  entity_type: string;
  fact_kind?: string;
  canonical_key?: string;
  title: string;
  summary: string;
  owner?: string;
  status: string;
  confidence: number;
  version: number;
  tags?: string[];
  attributes: Record<string, any>;
  source_refs?: string[];
  openmetadata_url?: string;
  updated_at: string | null;
}

export interface OntologyEdgeItem {
  id: number;
  source_node_id: number;
  target_node_id: number;
  relation_type: string;
  label?: string;
  weight: number;
}

export interface EntityTypeItem {
  id?: number;
  key: string;
  label: string;
  description: string;
  color: string;
  is_dynamic?: boolean;
  created_by?: string;
}

export interface ClassificationItem {
  id: number;
  name: string;
  description: string;
  tags: string[];
  isDynamic: boolean;
}

export interface OntologyGraphResponse {
  nodes: OntologyNodeItem[];
  edges: OntologyEdgeItem[];
  entity_types: EntityTypeItem[];
  classifications?: ClassificationItem[];
  relation_types?: { id: number; key: string; label: string; is_dynamic: boolean }[];
}

export interface DocumentFinding {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  category: string;
  quote: string;
  issue: string;
  source_citation: string;
  suggested_replacement: string;
  section_heading?: string;
}

export interface DocumentItem {
  id: number;
  project_id: number;
  doc_type: string;
  title: string;
  content_md: string;
  status: "draft" | "pending_approval" | "published" | "outdated" | string;
  version: number;
  confluence_space_key: string;
  confluence_page_id: string | null;
  confluence_version: number | null;
  confluence_url: string;
  last_synced_at: string | null;
  updated_at: string | null;
  latest_review: {
    id: number;
    score: number;
    summary: string;
    findings: DocumentFinding[];
    created_at: string | null;
  } | null;
}

export interface GrillingTurnItem {
  id: number;
  role: "agent" | "analyst" | "stakeholder" | "system";
  speaker: string;
  content: string;
  metadata: Record<string, any>;
  created_at: string | null;
}

export interface CueCardItem {
  type: "contradiction" | "ask_now" | "captured_fact";
  severity: string;
  title: string;
  message: string;
  citation?: string;
  speaker?: string;
  trigger_text?: string;
}

export interface GrillingSessionItem {
  id: number;
  project_id: number;
  document_id: number | null;
  mode: "chat" | "live";
  persona: string;
  status: string;
  coverage_pct: number;
  gaps: { node_id: number; kind: string; severity: string; title: string; description: string }[];
  cue_cards: CueCardItem[];
  turns: GrillingTurnItem[];
  created_at: string | null;
}

export interface WatchedDependencyItem {
  id: number;
  project_id: number;
  name: string;
  source_type: string;
  target_ref: string;
  linked_node_id: number | null;
  status: string;
  last_checked_at: string | null;
}

export interface WatchdogAlertItem {
  id: number;
  dependency_id: number | null;
  project_id: number;
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  summary: string;
  diff_summary: string;
  impacted_nodes: {
    node_id: number;
    fqn?: string;
    project_id?: number;
    project_code: string;
    entity_type: string;
    title: string;
    hop: number;
    via_relation: string;
  }[];
  status: string;
  created_at: string | null;
}

export interface CustomWidgetConfig {
  id: string;
  title: string;
  widget_type:
    | "kpi_counter"
    | "ontology_list"
    | "confluence_pages"
    | "watchdog_alerts"
    | "proposal_queue"
    | "custom_markdown";
  placement: "top_bar" | "sidebar_bottom" | "dashboard_grid";
  filter_project_code?: string | null;
  filter_entity_type?: string | null;
  filter_status?: string | null;
  markdown_content?: string;
  limit: number;
}

export interface WorkspaceUIConfig {
  theme: {
    preset: "dark" | "light" | "midnight" | "sand" | "high-contrast";
    accent_color: string;
    density: "compact" | "comfortable" | "spacious";
    font_scale: "sm" | "md" | "lg";
    border_radius: "sharp" | "rounded" | "pill";
  };
  layout: {
    default_tab: TabId;
    sidebar_collapsed: boolean;
    sidebar_width: number;
    show_simulator_panel: boolean;
    show_quick_search: boolean;
    command_layout: "split" | "stacked" | "proposals_first";
  };
  navigation: {
    id: TabId;
    label: string;
    visible: boolean;
    order: number;
  }[];
  custom_widgets: CustomWidgetConfig[];
}

export interface UIConfigResponse {
  version_id: number;
  version: number;
  prompt: string;
  explanation: string;
  config: WorkspaceUIConfig;
  created_at: string | null;
}

export interface UIConfigHistoryItem {
  version_id: number;
  version: number;
  prompt: string;
  explanation: string;
  is_active: boolean;
  created_at: string | null;
}
