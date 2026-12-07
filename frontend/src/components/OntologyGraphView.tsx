"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ExternalLink, GitBranch } from "lucide-react";
import { api, OPENMETADATA_URL } from "@/lib/api";
import type { OntologyGraphResponse, OntologyNodeItem, ProjectItem } from "@/lib/types";

export function OntologyGraphView({
  project,
  onGoHome,
  onGenerateUmlFromOntology,
}: {
  project: ProjectItem | null;
  onGoHome?: () => void;
  onGenerateUmlFromOntology?: (projectCode: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"cards" | "graph">("cards");
  const [crossProject, setCrossProject] = useState(false);
  const [graphData, setGraphData] = useState<OntologyGraphResponse | null>(null);
  const [selectedNode, setSelectedNode] = useState<OntologyNodeItem | null>(null);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const data = await api.getOntologyGraph(crossProject ? undefined : project?.id);
        if (mounted) {
          setGraphData(data);
          if (data.nodes.length > 0) {
            setSelectedNode(data.nodes[0]);
          }
        }
      } catch {}
    }
    load();
    return () => {
      mounted = false;
    };
  }, [project?.id, crossProject]);

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!graphData) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const cols = 3;
    const fNodes: Node[] = graphData.nodes.map((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const isRisk = (n.fact_kind || "").toLowerCase() === "risk";
      const borderCol = selectedNode?.id === n.id ? "#EA580C" : isRisk ? "#DC2626" : "#2563EB";
      return {
        id: String(n.id),
        position: { x: 40 + col * 285, y: 40 + row * 155 },
        data: {
          label: (
            <div className="text-left">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase text-[#2563EB]">
                <span>{n.fact_kind || n.entity_type}</span>
                <span className="text-[#6B7280]">
                  {n.project_code} · v{n.version}
                </span>
              </div>
              <div className="text-xs font-bold text-[#111827] mt-0.5 line-clamp-2">{n.title}</div>
              <div className="text-[10px] text-[#6B7280] mt-1 truncate">{n.fqn || n.canonical_key}</div>
            </div>
          ),
        },
        style: {
          background: "#FFFFFF",
          border: `1.5px solid ${borderCol}`,
          borderRadius: 10,
          padding: 10,
          width: 245,
          color: "#111827",
          boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
        },
      };
    });

    const idSet = new Set(graphData.nodes.map((n) => n.id));
    const fEdges: Edge[] = graphData.edges
      .filter((e) => idSet.has(e.source_node_id) && idSet.has(e.target_node_id))
      .map((e) => ({
        id: `e-${e.id}`,
        source: String(e.source_node_id),
        target: String(e.target_node_id),
        label: e.label || e.relation_type,
        animated: true,
        markerEnd: { type: MarkerType.ArrowClosed, color: "#2563EB" },
        style: { stroke: "#2563EB", strokeWidth: 1.5 },
        labelStyle: { fill: "#374151", fontSize: 10 },
      }));

    return { flowNodes: fNodes, flowEdges: fEdges };
  }, [graphData, selectedNode?.id]);

  const nodes = graphData?.nodes || [];

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2.5 flex-wrap">
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
            >
              ← В основное окно
            </button>
          )}
          <span className="px-2.5 py-1 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] text-xs font-bold">
            {project?.code || "ALL"}
          </span>
          <h2 className="text-base font-bold text-[#111827]">
            Онтология OpenMetadata · {project?.name || "Все домены"}
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex p-0.5 rounded-lg bg-[#F3F4F6] border border-[#E5E7EB] text-xs">
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`px-2.5 py-1 rounded-md font-semibold ${
                viewMode === "cards" ? "bg-white text-[#111827] shadow-sm" : "text-[#6B7280]"
              }`}
            >
              Карточки ({nodes.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("graph")}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 ${
                viewMode === "graph" ? "bg-white text-[#2563EB] shadow-sm" : "text-[#6B7280]"
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" /> Граф Lineage
            </button>
          </div>

          <label className="text-xs text-[#374151] flex items-center gap-1.5 cursor-pointer px-2">
            <input
              type="checkbox"
              checked={crossProject}
              onChange={(e) => setCrossProject(e.target.checked)}
            />
            Все домены
          </label>

          <a
            href={OPENMETADATA_URL}
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1"
          >
            OpenMetadata <ExternalLink className="w-3 h-3" />
          </a>

          {project && onGenerateUmlFromOntology && (
            <button
              type="button"
              onClick={() => onGenerateUmlFromOntology(project.code)}
              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:opacity-95"
            >
              ❖ Сгенерировать UML Class по онтологии →
            </button>
          )}
        </div>
      </div>

      {viewMode === "cards" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {nodes.map((n) => (
            <div
              key={n.id}
              className="bg-white border border-[#E5E7EB] rounded-xl p-4 space-y-2 shadow-sm hover:border-[#93C5FD] transition"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-[11px] font-bold">
                  {n.fact_kind || n.entity_type}
                </span>
                <span className="text-[11px] font-semibold text-[#6B7280]">v{n.version}</span>
              </div>
              <div className="text-sm font-bold text-[#111827]">{n.title}</div>
              <div className="text-xs text-[#6B7280] line-clamp-2">{n.summary}</div>
              <div className="text-xs font-semibold text-[#059669]">{n.status}</div>
              <div className="flex flex-wrap gap-1 pt-1">
                {(n.tags || []).map((tag) => (
                  <span key={tag} className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[#374151] text-[11px] font-medium">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm h-[520px]">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            onNodeClick={(_, node) => {
              const found = nodes.find((n) => String(n.id) === node.id);
              if (found) setSelectedNode(found);
            }}
            fitView
          >
            <Background color="#CBD5E1" gap={16} />
            <Controls />
          </ReactFlow>
        </div>
      )}
    </div>
  );
}
