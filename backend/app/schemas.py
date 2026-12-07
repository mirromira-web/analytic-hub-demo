from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


# --- Projects ---
class ProjectCreate(BaseModel):
    code: str
    name: str
    description: str = ""
    owner: str = "Аналитик"
    confluence_space_key: str = "PAY"


class ProjectOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    status: str
    health: str
    owner: str
    confluence_space_key: str
    summary: str
    updated_at: datetime


# --- OpenMetadata Ontology ---
class EntityTypeCreate(BaseModel):
    key: str
    label: str
    description: str = ""
    color: str = "#6366f1"
    attributes_schema: dict[str, Any] = Field(default_factory=dict)


class NodeUpsert(BaseModel):
    project_id: int
    entity_type: str = "glossaryTerm"  # apiEndpoint | glossaryTerm
    canonical_key: str
    title: str
    summary: str = ""
    owner: str = "Аналитик"
    status: str = "active"
    confidence: float = 0.9
    tags: list[str] = Field(default_factory=list)
    attributes: dict[str, Any] = Field(default_factory=dict)
    source_refs: list[str] = Field(default_factory=list)
    change_reason: str = "Обновление через Analytic HUB"


class EdgeUpsert(BaseModel):
    source_node_id: int
    target_node_id: int
    relation_type: str = "LINEAGE"
    description: str = ""
    weight: float = 1.0
    metadata: dict[str, Any] = Field(default_factory=dict)


# --- Events & Ingestion ---
class EventIngestRequest(BaseModel):
    project_id: Optional[int] = None
    source_type: Literal["email", "transcript", "chat", "document", "external_signal"] = "email"
    title: str
    sender: str = ""
    participants: list[str] = Field(default_factory=list)
    raw_text: str
    metadata: dict[str, Any] = Field(default_factory=dict)


# --- Documents & Confluence ---
class DocumentCreate(BaseModel):
    project_id: int
    doc_type: str = "FRD"
    title: str
    content_md: str = ""
    confluence_space_key: str = ""


class DocumentUpdate(BaseModel):
    title: Optional[str] = None
    content_md: Optional[str] = None
    confluence_space_key: Optional[str] = None


class DocumentGenerateRequest(BaseModel):
    project_id: int
    doc_type: Literal["FRD", "BRD", "USER_STORIES", "PROTOCOL"] = "FRD"
    title: Optional[str] = None
    instructions: str = ""
    confluence_space_key: Optional[str] = None


class DocumentAuditRequest(BaseModel):
    content_md: Optional[str] = None


class ProposePublishRequest(BaseModel):
    space_key: Optional[str] = None
    labels: list[str] = Field(default_factory=list)
    rationale: str = "Публикация согласованного черновика в Confluence"


class ProposeDocChangeRequest(BaseModel):
    section_heading: str = ""
    before_snippet: str = ""
    after_snippet: str
    full_patched_md: Optional[str] = None
    reason: str = "Актуализация документации по контексту проекта"
    citations: list[str] = Field(default_factory=list)


class InterviewScriptRequest(BaseModel):
    project_id: int
    stakeholder_name: str = "Бизнес-заказчик"
    focus_topic: str = ""


# --- Grilling & Live Copilot ---
class GrillingStartRequest(BaseModel):
    project_id: int
    document_id: Optional[int] = None
    mode: Literal["chat", "live"] = "chat"
    persona: Literal["tech_lead", "business_owner", "security_auditor", "qa_edge_cases"] = "tech_lead"


class GrillingMessageRequest(BaseModel):
    content: str


class LiveUtteranceRequest(BaseModel):
    speaker: str = "Заказчик"
    text: str
    timestamp: str = ""


# --- Watchdog ---
class WatchdogDependencyCreate(BaseModel):
    project_id: int
    name: str
    source_type: Literal[
        "openmetadata_domain",
        "confluence_space",
        "internal_project",
        "http_openapi",
        "http_page",
        "rss_feed",
        "manual_signal",
    ]
    target_ref: str
    linked_node_id: Optional[int] = None


class WatchdogSignalRequest(BaseModel):
    dependency_id: int
    new_payload: str
    summary: str = "Внешнее изменение источника"


# --- Action Proposals ---
class ProposalApproveRequest(BaseModel):
    resolution_note: str = ""
    overrides: dict[str, Any] = Field(default_factory=dict)


class ProposalRejectRequest(BaseModel):
    reason: str = "Отклонено аналитиком"


# --- Chat-Driven Adaptive UI ---
class ThemeConfig(BaseModel):
    preset: Literal["light", "sand", "high-contrast", "dark", "midnight"] = "light"
    accent_color: str = "#2563EB"
    density: Literal["compact", "comfortable", "spacious"] = "comfortable"
    font_scale: Literal["sm", "md", "lg"] = "md"
    border_radius: Literal["sharp", "rounded", "pill"] = "rounded"


class NavItemConfig(BaseModel):
    id: Literal["command", "ontology", "docs", "grilling", "watchdog"]
    label: str
    visible: bool = True
    order: int = 0


class CustomWidgetConfig(BaseModel):
    id: str
    title: str
    widget_type: Literal[
        "kpi_counter",
        "ontology_list",
        "confluence_pages",
        "watchdog_alerts",
        "proposal_queue",
        "custom_markdown",
    ]
    placement: Literal["top_bar", "sidebar_bottom", "dashboard_grid"] = "dashboard_grid"
    filter_project_code: Optional[str] = None
    filter_entity_type: Optional[str] = None
    filter_status: Optional[str] = None
    markdown_content: str = ""
    limit: int = 5


class LayoutConfig(BaseModel):
    default_tab: Literal["command", "ontology", "docs", "grilling", "watchdog"] = "command"
    sidebar_collapsed: bool = False
    sidebar_width: int = Field(default=272, ge=200, le=380)
    show_simulator_panel: bool = True
    show_quick_search: bool = True
    command_layout: Literal["split", "stacked", "proposals_first"] = "split"


class WorkspaceUIConfig(BaseModel):
    theme: ThemeConfig = Field(default_factory=ThemeConfig)
    layout: LayoutConfig = Field(default_factory=LayoutConfig)
    navigation: list[NavItemConfig] = Field(
        default_factory=lambda: [
            NavItemConfig(id="command", label="Центр потоков", visible=True, order=0),
            NavItemConfig(id="ontology", label="Онтология (OpenMetadata)", visible=True, order=1),
            NavItemConfig(id="docs", label="Документация (Confluence)", visible=True, order=2),
            NavItemConfig(id="grilling", label="Интервью и Гриллинг", visible=True, order=3),
            NavItemConfig(id="watchdog", label="Watchdog Radar", visible=True, order=4),
        ]
    )
    custom_widgets: list[CustomWidgetConfig] = Field(default_factory=list)


class UIChatRequest(BaseModel):
    message: str


# --- v10 Event Read, Confluence Tree Blocks & Diagrams ---
class EventReadUpdate(BaseModel):
    is_read: bool


class DocBlockDecisionRequest(BaseModel):
    decision: Optional[Literal["accepted", "rejected"]] = None


class DocumentPublishDirectRequest(BaseModel):
    content_md: Optional[str] = None
    space_key: Optional[str] = None
    version_message: str = "Опубликовано из редактора Analytic HUB"


class DiagramSaveRequest(BaseModel):
    title: str
    data: dict[str, Any] = Field(default_factory=dict)


class DiagramAiGenerateRequest(BaseModel):
    prompt: str = ""


class DiagramInsertConfluenceRequest(BaseModel):
    document_id: int
    title: str
    notation_label: str
    svg_html: str
    mermaid: str


# --- Multi-user Visual UI Annotations ---
class AnnotationRect(BaseModel):
    left: float
    top: float
    width: float
    height: float


class AnnotationCreateRequest(BaseModel):
    client_id: Optional[str] = None
    author_id: str
    author_name: str
    screen_key: str
    screen_label: str
    region: Literal["panel", "header", "main"] = "main"
    region_label: str = "Основное окно"
    target_label: str = ""
    rect: AnnotationRect
    scroll_at_capture: float = 0.0
    comment: str


class AnnotationSyncRequest(BaseModel):
    items: list[AnnotationCreateRequest] = Field(default_factory=list)
