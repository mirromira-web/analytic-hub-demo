"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ExternalLink, GitBranch, History, Tags } from "lucide-react";
import { api, OPENMETADATA_URL } from "@/lib/api";
import type { OntologyGraphResponse, OntologyNodeItem, ProjectItem } from "@/lib/types";

export function OntologyGraphView({
  project,
}: {
  project: ProjectItem | null;
}) {
  const [subTab, setSubTab] = useState<"graph" | "classifications">("graph");
  const [crossProject, setCrossProject] = useState(false);
  const [filterType, setFilterType] = useState<string>("ALL");
  const [graphData, setGraphData] = useState<OntologyGraphResponse | null>(null);
  const [selectedNode, setSelectedNode] = useState<OntologyNodeItem | null>(null);
  const [history, setHistory] = useState<any[]>([]);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const data = await api.getOntologyGraph(crossProject ? undefined : project?.id);
        if (mounted) {
          setGraphData(data);
          if (data.nodes.length > 0) {
            setSelectedNode((prev) =>
              prev && data.nodes.some((n) => n.id === prev.id)
                ? data.nodes.find((n) => n.id === prev.id) || data.nodes[0]
                : data.nodes[0]
            );
          }
        }
      } catch {}
    }
    load();
    return () => {
      mounted = false;
    };
  }, [project?.id, crossProject]);

  useEffect(() => {
    if (!selectedNode) return;
    api.getNodeHistory(selectedNode.id).then(setHistory).catch(() => setHistory([]));
  }, [selectedNode?.id]);

  const typeColorMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const et of graphData?.entity_types || []) {
      m[et.key] = et.color;
    }
    return m;
  }, [graphData]);

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!graphData) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const filtered = graphData.nodes.filter(
      (n) => filterType === "ALL" || n.entity_type === filterType
    );
    const idSet = new Set(filtered.map((n) => n.id));
    const cols = 3;
    const fNodes: Node[] = filtered.map((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const color = typeColorMap[n.entity_type] || "#6366f1";
      return {
        id: String(n.id),
        position: { x: 40 + col * 285, y: 40 + row * 155 },
        data: {
          label: (
            <div className="text-left">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase opacity-85">
                <span style={{ color }}>{n.fact_kind || n.entity_type}</span>
                <span>{n.project_code} · v{n.version}</span>
              </div>
              <div className="text-xs font-semibold text-slate-100 mt-0.5 line-clamp-2">{n.title}</div>
              <div className="text-[10px] text-slate-400 mt-1 truncate">
                {n.fqn || n.canonical_key}
              </div>
            </div>
          ),
        },
        style: {
          background: "#0f172a",
          border: `1.5px solid ${selectedNode?.id === n.id ? "#ffffff" : color}`,
          borderRadius: 10,
          padding: 10,
          width: 245,
          color: "#f8fafc",
        },
      };
    });

    const fEdges: Edge[] = graphData.edges
      .filter((e) => idSet.has(e.source_node_id) && idSet.has(e.target_node_id))
      .map((e) => ({
        id: `e-${e.id}`,
        source: String(e.source_node_id),
        target: String(e.target_node_id),
        label: e.label || e.relation_type,
        animated: true,
        markerEnd: { type: MarkerType.ArrowClosed, color: "#f59e0b" },
        style: { stroke: "#f59e0b", strokeWidth: 1.5 },
        labelStyle: { fill: "#cbd5e1", fontSize: 10 },
      }));

    return { flowNodes: fNodes, flowEdges: fEdges };
  }, [graphData, filterType, selectedNode?.id, typeColorMap]);

  return (
    <div className="space-y-3">
      <div className="ui-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSubTab("graph")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
              subTab === "graph" ? "bg-accent text-white" : "bg-elevated text-muted"
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            Граф OpenMetadata ({graphData?.nodes.length || 0})
          </button>
          <button
            onClick={() => setSubTab("classifications")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
              subTab === "classifications" ? "bg-accent text-white" : "bg-elevated text-muted"
            }`}
          >
            <Tags className="w-3.5 h-3.5" />
            Классификации и теги ({graphData?.classifications?.length || 0})
          </button>
          <a
            href={OPENMETADATA_URL}
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-1.5 rounded-lg bg-elevated text-xs text-accent hover:underline flex items-center gap-1"
          >
            Открыть OpenMetadata <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {subTab === "graph" && (
          <div className="flex items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer bg-elevated px-2.5 py-1.5 rounded-lg border border-subtle">
              <input
                type="checkbox"
                checked={crossProject}
                onChange={(e) => setCrossProject(e.target.checked)}
              />
              Все домены (кросс-Lineage)
            </label>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="bg-elevated border border-subtle rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">Все типы OpenMetadata</option>
              <option value="apiEndpoint">API Endpoints</option>
              <option value="glossaryTerm">Glossary Terms (SLA / Риски / Требования)</option>
            </select>
          </div>
        )}
      </div>

      {subTab === "graph" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 ui-card p-0 overflow-hidden h-[560px]">
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              fitView
              onNodeClick={(_evt, node) => {
                const found = graphData?.nodes.find((n) => String(n.id) === node.id);
                if (found) setSelectedNode(found);
              }}
            >
              <Background gap={18} color="#334155" />
              <Controls />
            </ReactFlow>
          </div>

          <div className="lg:col-span-4 ui-card space-y-3 max-h-[560px] overflow-y-auto">
            {selectedNode ? (
              <>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-accent font-semibold">
                    {selectedNode.entity_type} · {selectedNode.domain || selectedNode.project_code} · v{selectedNode.version}
                  </div>
                  <h4 className="font-semibold text-sm mt-1">{selectedNode.title}</h4>
                  <p className="text-xs text-muted mt-1">{selectedNode.summary}</p>
                </div>

                {selectedNode.openmetadata_url && (
                  <a
                    href={selectedNode.openmetadata_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
                  >
                    Открыть карточку в OpenMetadata <ExternalLink className="w-3 h-3" />
                  </a>
                )}

                {(selectedNode.tags || []).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.tags!.map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded-full bg-accent/20 text-accent text-[10px] font-medium">
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                <div className="text-xs space-y-1 bg-elevated/50 p-2.5 rounded-lg">
                  <div>FQN: <code className="text-[11px]">{selectedNode.fqn}</code></div>
                  <div>Статус: <strong>{selectedNode.status}</strong></div>
                  {selectedNode.owner && <div>Владелец: <strong>{selectedNode.owner}</strong></div>}
                  <div>Уверенность: <strong>{Math.round(selectedNode.confidence * 100)}%</strong></div>
                </div>

                {Object.keys(selectedNode.attributes || {}).length > 0 && (
                  <div className="text-xs">
                    <div className="font-medium text-muted mb-1">Custom Properties (OpenMetadata):</div>
                    <pre className="bg-elevated p-2 rounded text-[11px] overflow-x-auto">
                      {JSON.stringify(selectedNode.attributes, null, 2)}
                    </pre>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" /> Версии в OpenMetadata
                  </div>
                  {history.map((h) => (
                    <div key={h.id} className="p-2 rounded bg-elevated/40 border border-subtle text-[11px]">
                      <div className="font-semibold">
                        v{h.version} · {h.updatedBy} ({h.origin})
                      </div>
                      <div className="text-muted">{h.changeDescription}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-xs text-muted">Выберите узел OpenMetadata для просмотра деталей и версий.</div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {(graphData?.classifications || []).map((cls) => (
            <div key={cls.id} className="ui-card space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{cls.name}</span>
                {cls.isDynamic && (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold">
                    Dynamic Tagging
                  </span>
                )}
              </div>
              <div className="text-xs text-muted">{cls.description}</div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {cls.tags.map((t) => (
                  <span key={t} className="px-2 py-0.5 rounded bg-elevated text-[11px] font-mono">
                    {cls.name}.{t}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
