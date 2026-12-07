from __future__ import annotations

from typing import Any, Optional
import httpx

from ..config import settings

ENTITY_TYPE_COLORS: dict[str, str] = {
    "apiEndpoint": "#8b5cf6",
    "glossaryTerm": "#3b82f6",
    "service": "#06b6d4",
    "SLA": "#10b981",
    "Requirement": "#3b82f6",
    "Risk": "#ef4444",
    "OpenQuestion": "#f97316",
    "Decision": "#14b8a6",
}


class OpenMetadataConnector:
    def __init__(
        self,
        base_url: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.base_url = (base_url or settings.openmetadata_base_url).rstrip("/")
        self.transport = transport

    def _public_root(self) -> str:
        if self.base_url.endswith("/api/v1"):
            return self.base_url[: -len("/api/v1")]
        return self.base_url

    def _headers(self, origin_self: bool = True) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if settings.openmetadata_jwt_token:
            headers["Authorization"] = f"Bearer {settings.openmetadata_jwt_token}"
        if origin_self:
            headers["X-Analyst-Hub-Origin"] = "self"
        return headers

    def _client(self) -> httpx.AsyncClient:
        if self.transport is not None:
            return httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=15.0)
        return httpx.AsyncClient(base_url=self.base_url, timeout=10.0)

    def _map_entity_to_node(self, e: dict[str, Any]) -> dict[str, Any]:
        tags = [t["tagFQN"] if isinstance(t, dict) else str(t) for t in (e.get("tags") or [])]
        props = e.get("customProperties") or {}
        kind = props.get("kind") or e.get("entityType", "glossaryTerm")
        conf = float(props.get("confidence", 0.9))
        root = self._public_root()
        href = e.get("href") or f"/entity/{e['id']}"
        if settings.public_relative_links:
            full_url = f"/entity/{e['id']}"
        else:
            full_url = href if href.startswith("http") else f"{root}{href}"
        return {
            "id": e["id"],
            "fqn": e["fullyQualifiedName"],
            "domain": (e.get("domain") or {}).get("name", ""),
            "project_code": (e.get("domain") or {}).get("name", ""),
            "entity_type": e.get("entityType", "glossaryTerm"),
            "fact_kind": kind,
            "title": e.get("displayName") or e.get("name"),
            "summary": e.get("description") or "",
            "owner": (e.get("owner") or {}).get("name", ""),
            "status": e.get("status", "active"),
            "confidence": conf,
            "version": e.get("version", 0.1),
            "tags": tags,
            "attributes": props,
            "openmetadata_url": full_url,
            "updated_at": e.get("updatedAt"),
        }

    async def register_subscription(self, name: str, endpoint_url: str) -> bool:
        try:
            async with self._client() as client:
                resp = await client.post(
                    "/events/subscriptions",
                    headers=self._headers(origin_self=True),
                    json={
                        "name": name,
                        "endpoint": endpoint_url,
                        "eventTypes": ["entityCreated", "entityUpdated", "lineageUpdated"],
                    },
                )
                return resp.status_code < 400
        except Exception:
            return False

    async def list_entities(self, domain_name: Optional[str] = None) -> list[dict[str, Any]]:
        params = {"domain": domain_name.upper()} if domain_name else {}
        async with self._client() as client:
            r_api = await client.get("/apiEndpoints", params=params, headers=self._headers())
            r_term = await client.get("/glossaryTerms", params=params, headers=self._headers())
            r_api.raise_for_status()
            r_term.raise_for_status()
            return (r_api.json().get("data") or []) + (r_term.json().get("data") or [])

    async def get_unified_graph(self, domain_name: Optional[str] = None) -> dict[str, Any]:
        async with self._client() as client:
            params = {"domain": domain_name.upper()} if domain_name else {}
            r_api = await client.get("/apiEndpoints", params=params, headers=self._headers())
            r_term = await client.get("/glossaryTerms", params=params, headers=self._headers())
            r_lin = await client.get("/lineage", params=params, headers=self._headers())
            r_cls = await client.get("/classifications", headers=self._headers())

            raw_entities = (r_api.json().get("data") or []) + (r_term.json().get("data") or [])
            nodes_by_id: dict[int, dict[str, Any]] = {}
            for e in raw_entities:
                nodes_by_id[e["id"]] = self._map_entity_to_node(e)

            raw_edges = r_lin.json().get("edges") or []
            # If filtering by domain, include cross-domain neighbors directly connected via lineage
            for edge in raw_edges:
                for side in (edge.get("fromEntity"), edge.get("toEntity")):
                    if side and side["id"] not in nodes_by_id:
                        r_extra = await client.get(f"/entities/{side['id']}", headers=self._headers())
                        if r_extra.status_code == 200:
                            nodes_by_id[side["id"]] = self._map_entity_to_node(r_extra.json())

            edges = [
                {
                    "id": edge["id"],
                    "source_node_id": edge["fromEntity"]["id"],
                    "target_node_id": edge["toEntity"]["id"],
                    "relation_type": "LINEAGE",
                    "label": edge.get("description") or "LINEAGE",
                    "weight": 1.0,
                }
                for edge in raw_edges
            ]

            classifications = r_cls.json().get("data") or []
            entity_types = [
                {
                    "key": "apiEndpoint",
                    "label": "API / Система (OpenMetadata)",
                    "color": ENTITY_TYPE_COLORS["apiEndpoint"],
                    "description": "Системные контракты, сервисы и API-эндпоинты в OpenMetadata",
                },
                {
                    "key": "glossaryTerm",
                    "label": "Термин / Факт / Требование",
                    "color": ENTITY_TYPE_COLORS["glossaryTerm"],
                    "description": "Бизнес-термины, SLA, требования, риски и открытые вопросы в OpenMetadata Glossary",
                },
            ]
            return {
                "nodes": list(nodes_by_id.values()),
                "edges": edges,
                "classifications": classifications,
                "entity_types": entity_types,
            }

    async def upsert_entity(
        self,
        entity_type: str,
        fqn: str,
        domain_name: str,
        display_name: str,
        description: str = "",
        owner: str = "Аналитик",
        status: str = "active",
        tags: Optional[list[str]] = None,
        custom_properties: Optional[dict[str, Any]] = None,
        change_description: str = "Обновление из Analytic HUB",
        updated_by: str = "analytic_hub",
        origin_self: bool = True,
    ) -> dict[str, Any]:
        endpoint = "/apiEndpoints" if entity_type == "apiEndpoint" else "/glossaryTerms"
        async with self._client() as client:
            resp = await client.put(
                endpoint,
                headers=self._headers(origin_self=origin_self),
                json={
                    "fullyQualifiedName": fqn,
                    "name": fqn.split(".")[-1],
                    "displayName": display_name,
                    "domain": domain_name.upper(),
                    "description": description,
                    "owner": owner,
                    "status": status,
                    "tags": tags or [],
                    "customProperties": custom_properties or {},
                    "changeDescription": change_description,
                    "updatedBy": updated_by,
                },
            )
            resp.raise_for_status()
            return self._map_entity_to_node(resp.json())

    async def add_lineage(self, from_entity_id: int, to_entity_id: int, description: str = "") -> dict[str, Any]:
        async with self._client() as client:
            resp = await client.put(
                "/lineage",
                headers=self._headers(origin_self=True),
                json={
                    "fromEntityId": from_entity_id,
                    "toEntityId": to_entity_id,
                    "description": description,
                },
            )
            resp.raise_for_status()
            return resp.json()

    async def ensure_tag(self, classification_name: str, tag_name: str) -> dict[str, Any]:
        async with self._client() as client:
            resp = await client.post(
                f"/classifications/{classification_name}/tags",
                headers=self._headers(origin_self=True),
                json={"name": tag_name},
            )
            resp.raise_for_status()
            return resp.json()

    async def get_entity_versions(self, entity_id: int) -> list[dict[str, Any]]:
        async with self._client() as client:
            resp = await client.get(f"/entities/{entity_id}/versions", headers=self._headers())
            resp.raise_for_status()
            return resp.json().get("versions") or []

    async def find_downstream_impact(self, entity_id: int, max_hops: int = 3) -> list[dict[str, Any]]:
        async with self._client() as client:
            resp = await client.get(
                f"/lineage/{entity_id}",
                params={"downstreamDepth": max_hops},
                headers=self._headers(),
            )
            if resp.status_code != 200:
                return []
            return resp.json().get("downstream") or []

    async def detect_gaps(self, domain_name: str) -> list[dict[str, Any]]:
        entities = await self.list_entities(domain_name=domain_name)
        gaps: list[dict[str, Any]] = []
        for raw in entities:
            n = self._map_entity_to_node(raw)
            props = n["attributes"]
            kind = props.get("kind", "")
            tags = n["tags"]
            if (kind == "OpenQuestion" or "FactKind.OpenQuestion" in tags) and n["status"] != "resolved":
                gaps.append(
                    {
                        "node_id": n["id"],
                        "fqn": n["fqn"],
                        "kind": "open_question",
                        "severity": "high",
                        "title": n["title"],
                        "description": n["summary"] or "Открытый вопрос в OpenMetadata требует ответа стейкхолдера.",
                    }
                )
            elif n["confidence"] < 0.78:
                gaps.append(
                    {
                        "node_id": n["id"],
                        "fqn": n["fqn"],
                        "kind": "low_confidence",
                        "severity": "medium",
                        "title": f"Низкая уверенность: {n['title']}",
                        "description": f"Уверенность {int(n['confidence'] * 100)}% — требуется подтверждение.",
                    }
                )
            elif (kind == "Requirement" or "FactKind.Requirement" in tags) and not props.get("acceptance_criteria"):
                gaps.append(
                    {
                        "node_id": n["id"],
                        "fqn": n["fqn"],
                        "kind": "missing_acceptance_criteria",
                        "severity": "medium",
                        "title": f"Нет критериев приёмки: {n['title']}",
                        "description": "Для требования в OpenMetadata не зафиксированы Acceptance Criteria.",
                    }
                )
            elif (kind == "Risk" or "FactKind.Risk" in tags) and n["status"] in ("open", "active", "critical"):
                gaps.append(
                    {
                        "node_id": n["id"],
                        "fqn": n["fqn"],
                        "kind": "unmitigated_risk",
                        "severity": "high",
                        "title": f"Незакрытый риск: {n['title']}",
                        "description": n["summary"] or "Не определён план митигации риска.",
                    }
                )
        return gaps

    async def search(self, query: str, domain_name: Optional[str] = None) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"q": query}
        if domain_name:
            params["domain"] = domain_name.upper()
        async with self._client() as client:
            resp = await client.get("/search/query", params=params, headers=self._headers())
            if resp.status_code != 200:
                return []
            return [self._map_entity_to_node(e) for e in (resp.json().get("data") or [])]


openmetadata_connector = OpenMetadataConnector()
