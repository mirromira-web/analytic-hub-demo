"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import type {
  ActionProposalItem,
  DiagramNotation,
  DocumentItem,
  OntologyNodeItem,
  ProjectDiagramRecord,
  ProjectItem,
} from "@/lib/types";

const DIAGRAM_NOTATIONS: { k: DiagramNotation; label: string }[] = [
  { k: "bpmn", label: "BPMN 2.0" },
  { k: "uml_sequence", label: "UML Sequence" },
  { k: "uml_class", label: "UML Class" },
  { k: "uml_state", label: "UML State" },
];

const PALETTE_BY_NOTATION: Record<
  DiagramNotation,
  { shape: string; icon: string; label: string; desc: string }[]
> = {
  bpmn: [
    { shape: "start", icon: "◯", label: "Start Event", desc: "Начало процесса" },
    { shape: "end", icon: "◉", label: "End Event", desc: "Завершение" },
    { shape: "userTask", icon: "👤", label: "User Task", desc: "Задача аналитика/PO" },
    { shape: "serviceTask", icon: "⚙", label: "Service Task", desc: "API / Сервис" },
    { shape: "xorGateway", icon: "◇", label: "XOR Gateway", desc: "Ветвление (или)" },
    { shape: "andGateway", icon: "◈", label: "AND Gateway", desc: "Параллельно (и)" },
    { shape: "dataObject", icon: "📄", label: "Data Object", desc: "Документ / Схема" },
    { shape: "lane", icon: "▭", label: "+ Дорожка (Lane)", desc: "Новая зона" },
  ],
  uml_sequence: [
    { shape: "actor", icon: "🧑", label: "Actor / Клиент", desc: "Участник (линия)" },
    { shape: "lifeline", icon: "▭", label: "Service / Система", desc: "Компонент (линия)" },
    { shape: "syncMsg", icon: "→", label: "Sync Message", desc: "Синхронный вызов" },
    { shape: "returnMsg", icon: "⇢", label: "Return Message", desc: "Ответ (пунктир)" },
    { shape: "altFrame", icon: "⛶", label: "Alt / Opt Frame", desc: "Комб. фрагмент" },
  ],
  uml_class: [
    { shape: "class", icon: "▤", label: "Class", desc: "Класс / Модель" },
    { shape: "interface", icon: "◎", label: "«interface»", desc: "Интерфейс / API" },
    { shape: "component", icon: "◫", label: "«component»", desc: "Микросервис" },
    { shape: "entity", icon: "⬡", label: "«entity» OM", desc: "Сущность OpenMetadata" },
  ],
  uml_state: [
    { shape: "initial", icon: "●", label: "Initial (●)", desc: "Начальное сост." },
    { shape: "state", icon: "▢", label: "State / Action", desc: "Состояние" },
    { shape: "decision", icon: "◇", label: "Decision (◇)", desc: "Условие" },
    { shape: "final", icon: "◉", label: "Final (◉)", desc: "Конечное сост." },
  ],
};

const ACCENT_SWATCHES = ["#2563EB", "#059669", "#D97706", "#DC2626", "#7C3AED", "#111827"];

function escXml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getNodeBoxDimensions(node: any, notation: DiagramNotation) {
  if (notation === "bpmn") {
    if (node.type === "start" || node.type === "end") return { w: 48, h: 48 };
    if (node.type === "xorGateway" || node.type === "andGateway") return { w: 56, h: 56 };
    if (node.type === "dataObject") return { w: 96, h: 64 };
    return { w: 162, h: 64 };
  }
  if (notation === "uml_class") {
    const attrLines = (node.attrs || "").split("\n").filter(Boolean).length;
    const methLines = (node.methods || "").split("\n").filter(Boolean).length;
    const h = 44 + Math.max(1, attrLines) * 16 + 10 + Math.max(1, methLines) * 16 + 10;
    return { w: node.width || 225, h };
  }
  if (notation === "uml_state") {
    if (node.kind === "initial" || node.kind === "final") return { w: 40, h: 40 };
    if (node.kind === "decision") return { w: 54, h: 54 };
    return { w: 156, h: 56 };
  }
  return { w: 140, h: 60 };
}

function computeEdgeEndpoints(fromNode: any, toNode: any, notation: DiagramNotation) {
  const getCenter = (node: any) => {
    if (notation === "uml_class") {
      const dim = getNodeBoxDimensions(node, notation);
      return { cx: node.x + dim.w / 2, cy: node.y + dim.h / 2 };
    }
    return { cx: node.x, cy: node.y };
  };
  const a = getCenter(fromNode);
  const b = getCenter(toNode);
  const da = getNodeBoxDimensions(fromNode, notation);
  const db = getNodeBoxDimensions(toNode, notation);
  const angle = Math.atan2(b.cy - a.cy, b.cx - a.cx);

  const borderPoint = (cx: number, cy: number, w: number, h: number, theta: number) => {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const tx = Math.abs(cos) > 1e-6 ? w / 2 / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-6 ? h / 2 / Math.abs(sin) : Infinity;
    const t = Math.min(tx, ty);
    return { x: cx + cos * t, y: cy + sin * t };
  };

  const p1 = borderPoint(a.cx, a.cy, da.w, da.h, angle);
  const p2 = borderPoint(b.cx, b.cy, db.w, db.h, angle + Math.PI);
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

function buildDiagramSvgString(
  diag: Record<string, any>,
  notation: DiagramNotation,
  options: {
    zoom?: number;
    exportMode?: boolean;
    selected?: { kind: string; id: string } | null;
    connectFrom?: string | null;
  } = {}
): string {
  const zoom = options.zoom ?? 1;
  const sel = options.exportMode ? null : options.selected || null;
  const connFrom = options.exportMode ? null : options.connectFrom || null;
  const widthAttr = options.exportMode
    ? 'width="1120" height="560"'
    : `width="${Math.round(1120 * zoom)}" height="${Math.round(560 * zoom)}"`;

  let body = "";

  if (notation === "bpmn") {
    body += (diag.lanes || [])
      .map((lane: any) => {
        const isSel = sel?.kind === "lane" && sel.id === lane.id;
        return `
          <g data-diag-select="lane:${lane.id}" class="cursor-pointer">
            <rect x="16" y="${lane.y}" width="1088" height="${lane.height}" rx="8" fill="#FFFFFF" fill-opacity="0.88" stroke="${isSel ? "#2563EB" : "#CBD5E1"}" stroke-width="${isSel ? "2" : "1.2"}" />
            <rect x="16" y="${lane.y}" width="34" height="${lane.height}" rx="8" fill="#F1F5F9" stroke="${isSel ? "#2563EB" : "#CBD5E1"}" stroke-width="1" />
            <text x="33" y="${lane.y + lane.height / 2}" text-anchor="middle" dominant-baseline="middle" transform="rotate(-90 33 ${lane.y + lane.height / 2})" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#334155">${escXml(lane.label)}</text>
          </g>`;
      })
      .join("");

    const nodeMap = new Map<string, any>((diag.nodes || []).map((n: any) => [n.id, n]));
    body += (diag.edges || [])
      .map((ed: any) => {
        const fn = nodeMap.get(ed.from);
        const tn = nodeMap.get(ed.to);
        if (!fn || !tn) return "";
        const { x1, y1, x2, y2 } = computeEdgeEndpoints(fn, tn, "bpmn");
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const isSel = sel?.kind === "edge" && sel.id === ed.id;
        const stroke = isSel ? "#EA580C" : ed.style === "alert" ? "#DC2626" : "#475569";
        const dash = ed.style === "dashed" ? 'stroke-dasharray="6 4"' : "";
        const marker = ed.style === "alert" ? "url(#arrow-alert)" : isSel ? "url(#arrow-orange)" : "url(#arrow-dark)";
        const lblW = Math.max(44, (ed.label || "").length * 6.5 + 14);
        return `
          <g data-diag-select="edge:${ed.id}" class="cursor-pointer">
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="14" />
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${isSel ? "2.6" : "1.8"}" ${dash} marker-end="${marker}" />
            ${
              ed.label
                ? `<rect x="${mx - lblW / 2}" y="${my - 10}" width="${lblW}" height="20" rx="10" fill="#FFFFFF" stroke="${isSel ? "#EA580C" : "#E2E8F0"}" stroke-width="1" />
                   <text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" font-weight="600" fill="${ed.style === "alert" ? "#B91C1C" : "#334155"}">${escXml(ed.label)}</text>`
                : ""
            }
          </g>`;
      })
      .join("");

    body += (diag.nodes || [])
      .map((n: any) => {
        const isSel = sel?.kind === "node" && sel.id === n.id;
        const isConn = connFrom === n.id;
        const ringColor = isConn ? "#059669" : isSel ? "#EA580C" : n.accent || "#2563EB";
        const ringW = isSel || isConn ? 2.8 : 1.8;
        let shapeSvg = "";

        if (n.type === "start" || n.type === "end") {
          const isEnd = n.type === "end";
          shapeSvg = `
            <circle cx="${n.x}" cy="${n.y}" r="22" fill="${isEnd ? "#FEF2F2" : "#ECFDF5"}" stroke="${ringColor}" stroke-width="${isEnd ? (isSel ? 4 : 3.4) : ringW}" />
            <text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#111827">${isEnd ? "■" : "▶"}</text>
            <text x="${n.x}" y="${n.y + 38}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>
            ${n.subtitle ? `<text x="${n.x}" y="${n.y + 51}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#6B7280">${escXml(n.subtitle)}</text>` : ""}`;
        } else if (n.type === "xorGateway" || n.type === "andGateway") {
          const sym = n.type === "xorGateway" ? "✕" : "+";
          shapeSvg = `
            <polygon points="${n.x},${n.y - 28} ${n.x + 28},${n.y} ${n.x},${n.y + 28} ${n.x - 28},${n.y}" fill="#FFFBEB" stroke="${ringColor}" stroke-width="${ringW}" />
            <text x="${n.x}" y="${n.y + 5}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="800" fill="#92400E">${sym}</text>
            <text x="${n.x}" y="${n.y + 43}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>`;
        } else if (n.type === "dataObject") {
          shapeSvg = `
            <path d="M ${n.x - 42} ${n.y - 28} L ${n.x + 26} ${n.y - 28} L ${n.x + 42} ${n.y - 12} L ${n.x + 42} ${n.y + 28} L ${n.x - 42} ${n.y + 28} Z" fill="#F8FAFC" stroke="${ringColor}" stroke-width="${ringW}" />
            <polyline points="${n.x + 26},${n.y - 28} ${n.x + 26},${n.y - 12} ${n.x + 42},${n.y - 12}" fill="none" stroke="${ringColor}" stroke-width="1.3" />
            <text x="${n.x}" y="${n.y + 2}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>
            ${n.subtitle ? `<text x="${n.x}" y="${n.y + 16}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#6B7280">${escXml(n.subtitle)}</text>` : ""}`;
        } else {
          const isUser = n.type === "userTask";
          shapeSvg = `
            <rect x="${n.x - 81}" y="${n.y - 32}" width="162" height="64" rx="10" fill="#FFFFFF" stroke="${ringColor}" stroke-width="${ringW}" />
            <rect x="${n.x - 81}" y="${n.y - 32}" width="6" height="64" rx="3" fill="${n.accent || "#2563EB"}" />
            <text x="${n.x - 67}" y="${n.y - 12}" font-family="system-ui, -apple-system, sans-serif" font-size="11" fill="#64748B">${isUser ? "👤 User" : "⚙ Service"}</text>
            <text x="${n.x + 2}" y="${n.y + 5}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#111827">${escXml((n.label || "").slice(0, 21))}</text>
            ${n.subtitle ? `<text x="${n.x + 2}" y="${n.y + 21}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10" fill="#6B7280">${escXml((n.subtitle || "").slice(0, 24))}</text>` : ""}`;
        }

        const omBadge = n.omLink
          ? `<rect x="${n.x + 50}" y="${n.y - 38}" width="28" height="15" rx="4" fill="#EEF2FF" stroke="#6366F1" stroke-width="1" /><text x="${n.x + 64}" y="${n.y - 27.5}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="800" fill="#4338CA">OM</text>`
          : "";

        return `<g data-diag-drag="node:${n.id}" class="cursor-grab" style="touch-action:none;user-select:none;">${shapeSvg}${omBadge}</g>`;
      })
      .join("");
  } else if (notation === "uml_sequence") {
    body += (diag.fragments || [])
      .map((fr: any) => {
        const isSel = sel?.kind === "fragment" && sel.id === fr.id;
        return `
          <g data-diag-drag="fragment:${fr.id}" class="cursor-grab" style="touch-action:none;user-select:none;">
            <rect x="${fr.x}" y="${fr.y}" width="${fr.width}" height="${fr.height}" rx="6" fill="#EFF6FF" fill-opacity="0.35" stroke="${isSel ? "#EA580C" : "#60A5FA"}" stroke-width="${isSel ? "2.4" : "1.4"}" stroke-dasharray="5 3" />
            <polygon points="${fr.x},${fr.y} ${fr.x + 56},${fr.y} ${fr.x + 48},${fr.y + 22} ${fr.x},${fr.y + 22}" fill="#DBEAFE" stroke="#60A5FA" stroke-width="1" />
            <text x="${fr.x + 24}" y="${fr.y + 15}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="800" fill="#1D4ED8">${escXml(fr.kind)}</text>
            <text x="${fr.x + 66}" y="${fr.y + 15}" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#1E3A8A">[${escXml(fr.label)}]</text>
          </g>`;
      })
      .join("");

    const llMap = new Map<string, any>((diag.lifelines || []).map((l: any) => [l.id, l]));
    body += (diag.lifelines || [])
      .map((ll: any) => {
        const isSel = sel?.kind === "lifeline" && sel.id === ll.id;
        const isConn = connFrom === ll.id;
        const stroke = isConn ? "#059669" : isSel ? "#EA580C" : "#2563EB";
        return `
          <g data-diag-drag="lifeline:${ll.id}" class="cursor-grab" style="touch-action:none;user-select:none;">
            <line x1="${ll.x}" y1="78" x2="${ll.x}" y2="520" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="6 5" />
            <rect x="${ll.x - 74}" y="24" width="148" height="54" rx="8" fill="#FFFFFF" stroke="${stroke}" stroke-width="${isSel || isConn ? "2.6" : "1.8"}" />
            <text x="${ll.x}" y="42" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#64748B">${escXml(ll.stereotype || "«service»")}</text>
            <text x="${ll.x}" y="60" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#111827">${escXml(ll.label)}</text>
            ${ll.omLink ? `<rect x="${ll.x + 42}" y="17" width="28" height="14" rx="4" fill="#EEF2FF" stroke="#6366F1" stroke-width="1" /><text x="${ll.x + 56}" y="27" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="800" fill="#4338CA">OM</text>` : ""}
          </g>`;
      })
      .join("");

    body += (diag.messages || [])
      .map((m: any) => {
        const fl = llMap.get(m.from);
        const tl = llMap.get(m.to);
        if (!fl || !tl) return "";
        const isSel = sel?.kind === "message" && sel.id === m.id;
        const stroke = isSel ? "#EA580C" : m.kind === "return" ? "#64748B" : "#1E293B";
        const dash = m.kind === "return" ? 'stroke-dasharray="6 4"' : "";
        const marker = isSel ? "url(#arrow-orange)" : "url(#arrow-dark)";
        const mx = (fl.x + tl.x) / 2;
        const lblW = Math.max(80, (m.label || "").length * 6.3 + 16);
        return `
          <g data-diag-drag="message:${m.id}" class="cursor-grab" style="touch-action:none;user-select:none;">
            <line x1="${fl.x}" y1="${m.y}" x2="${tl.x}" y2="${m.y}" stroke="transparent" stroke-width="16" />
            <line x1="${fl.x}" y1="${m.y}" x2="${tl.x}" y2="${m.y}" stroke="${stroke}" stroke-width="${isSel ? "2.6" : "1.8"}" ${dash} marker-end="${marker}" />
            <rect x="${mx - lblW / 2}" y="${m.y - 21}" width="${lblW}" height="17" rx="4" fill="#FFFFFF" fill-opacity="0.95" stroke="${isSel ? "#EA580C" : "#E2E8F0"}" stroke-width="1" />
            <text x="${mx}" y="${m.y - 9}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#0F172A">${escXml(m.label)}</text>
          </g>`;
      })
      .join("");
  } else if (notation === "uml_class") {
    const nodeMap = new Map<string, any>((diag.nodes || []).map((n: any) => [n.id, n]));
    body += (diag.edges || [])
      .map((ed: any) => {
        const fn = nodeMap.get(ed.from);
        const tn = nodeMap.get(ed.to);
        if (!fn || !tn) return "";
        const { x1, y1, x2, y2 } = computeEdgeEndpoints(fn, tn, "uml_class");
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const isSel = sel?.kind === "edge" && sel.id === ed.id;
        const dash = ed.rel === "dependency" ? 'stroke-dasharray="6 4"' : "";
        const lblW = Math.max(46, (ed.label || "").length * 6.5 + 14);
        return `
          <g data-diag-select="edge:${ed.id}" class="cursor-pointer">
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="14" />
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${isSel ? "#EA580C" : "#475569"}" stroke-width="${isSel ? "2.5" : "1.8"}" ${dash} marker-end="${isSel ? "url(#arrow-orange)" : "url(#arrow-dark)"}" />
            ${ed.label ? `<rect x="${mx - lblW / 2}" y="${my - 10}" width="${lblW}" height="20" rx="10" fill="#FFFFFF" stroke="${isSel ? "#EA580C" : "#E2E8F0"}" stroke-width="1" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#334155">${escXml(ed.label)}</text>` : ""}
          </g>`;
      })
      .join("");

    body += (diag.nodes || [])
      .map((n: any) => {
        const dim = getNodeBoxDimensions(n, "uml_class");
        const attrs = (n.attrs || "").split("\n").filter(Boolean);
        const meths = (n.methods || "").split("\n").filter(Boolean);
        const attrH = Math.max(1, attrs.length) * 16 + 10;
        const isSel = sel?.kind === "node" && sel.id === n.id;
        const isConn = connFrom === n.id;
        const stroke = isConn ? "#059669" : isSel ? "#EA580C" : n.accent || "#2563EB";
        const headFill = n.kind === "entity" ? "#FEF2F2" : n.kind === "interface" ? "#F5F3FF" : "#EFF6FF";
        return `
          <g data-diag-drag="node:${n.id}" class="cursor-grab" style="touch-action:none;user-select:none;">
            <rect x="${n.x}" y="${n.y}" width="${dim.w}" height="${dim.h}" rx="8" fill="#FFFFFF" stroke="${stroke}" stroke-width="${isSel || isConn ? "2.6" : "1.8"}" />
            <rect x="${n.x}" y="${n.y}" width="${dim.w}" height="44" rx="8" fill="${headFill}" stroke="${stroke}" stroke-width="1" />
            <text x="${n.x + dim.w / 2}" y="${n.y + 16}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#475569">${escXml(n.stereotype || `«${n.kind}»`)}</text>
            <text x="${n.x + dim.w / 2}" y="${n.y + 34}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.5" font-weight="800" fill="#111827">${escXml(n.label)}</text>
            ${attrs.map((line: string, i: number) => `<text x="${n.x + 10}" y="${n.y + 60 + i * 16}" font-family="ui-monospace, monospace" font-size="10.5" fill="#334155">${escXml(line)}</text>`).join("")}
            <line x1="${n.x}" y1="${n.y + 44 + attrH}" x2="${n.x + dim.w}" y2="${n.y + 44 + attrH}" stroke="#E2E8F0" stroke-width="1.2" />
            ${meths.map((line: string, i: number) => `<text x="${n.x + 10}" y="${n.y + 44 + attrH + 17 + i * 16}" font-family="ui-monospace, monospace" font-size="10.5" fill="#1E40AF">${escXml(line)}</text>`).join("")}
            ${n.omLink ? `<rect x="${n.x + dim.w - 34}" y="${n.y - 8}" width="28" height="15" rx="4" fill="#EEF2FF" stroke="#6366F1" stroke-width="1" /><text x="${n.x + dim.w - 20}" y="${n.y + 2.5}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="800" fill="#4338CA">OM</text>` : ""}
          </g>`;
      })
      .join("");
  } else {
    const nodeMap = new Map<string, any>((diag.nodes || []).map((n: any) => [n.id, n]));
    body += (diag.edges || [])
      .map((ed: any) => {
        const fn = nodeMap.get(ed.from);
        const tn = nodeMap.get(ed.to);
        if (!fn || !tn) return "";
        const { x1, y1, x2, y2 } = computeEdgeEndpoints(fn, tn, "uml_state");
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const isSel = sel?.kind === "edge" && sel.id === ed.id;
        const lblW = Math.max(44, (ed.label || "").length * 6.5 + 14);
        return `
          <g data-diag-select="edge:${ed.id}" class="cursor-pointer">
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="14" />
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${isSel ? "#EA580C" : "#475569"}" stroke-width="${isSel ? "2.5" : "1.8"}" marker-end="${isSel ? "url(#arrow-orange)" : "url(#arrow-dark)"}" />
            ${ed.label ? `<rect x="${mx - lblW / 2}" y="${my - 10}" width="${lblW}" height="20" rx="10" fill="#FFFFFF" stroke="${isSel ? "#EA580C" : "#E2E8F0"}" stroke-width="1" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#334155">${escXml(ed.label)}</text>` : ""}
          </g>`;
      })
      .join("");

    body += (diag.nodes || [])
      .map((n: any) => {
        const isSel = sel?.kind === "node" && sel.id === n.id;
        const isConn = connFrom === n.id;
        const stroke = isConn ? "#059669" : isSel ? "#EA580C" : n.accent || "#2563EB";
        let inner = "";
        if (n.kind === "initial") {
          inner = `<circle cx="${n.x}" cy="${n.y}" r="16" fill="#111827" stroke="${isSel ? "#EA580C" : "#111827"}" stroke-width="${isSel ? "3" : "1.5"}" /><text x="${n.x}" y="${n.y + 32}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>`;
        } else if (n.kind === "final") {
          inner = `<circle cx="${n.x}" cy="${n.y}" r="18" fill="#FFFFFF" stroke="${stroke}" stroke-width="2.5" /><circle cx="${n.x}" cy="${n.y}" r="11" fill="${stroke}" /><text x="${n.x}" y="${n.y + 34}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>`;
        } else if (n.kind === "decision") {
          inner = `<polygon points="${n.x},${n.y - 26} ${n.x + 26},${n.y} ${n.x},${n.y + 26} ${n.x - 26},${n.y}" fill="#FFFBEB" stroke="${stroke}" stroke-width="${isSel ? "2.6" : "1.8"}" /><text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="800" fill="#92400E">◇</text><text x="${n.x}" y="${n.y + 42}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#111827">${escXml(n.label)}</text>`;
        } else {
          inner = `<rect x="${n.x - 78}" y="${n.y - 28}" width="156" height="56" rx="14" fill="#FFFFFF" stroke="${stroke}" stroke-width="${isSel || isConn ? "2.6" : "1.8"}" /><text x="${n.x}" y="${n.y - 3}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#111827">${escXml(n.label)}</text>${n.subtitle ? `<text x="${n.x}" y="${n.y + 15}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#6B7280">${escXml(n.subtitle)}</text>` : ""}`;
        }
        return `<g data-diag-drag="node:${n.id}" class="cursor-grab" style="touch-action:none;user-select:none;">${inner}</g>`;
      })
      .join("");
  }

  return `
    <svg xmlns="http://www.w3.org/2000/svg" ${widthAttr} viewBox="0 0 1120 560" class="block select-none">
      <defs>
        <marker id="arrow-dark" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
        </marker>
        <marker id="arrow-alert" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#DC2626" />
        </marker>
        <marker id="arrow-orange" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#EA580C" />
        </marker>
      </defs>
      ${body}
    </svg>`;
}

function generateMermaidFromDiagram(diag: Record<string, any>, notation: DiagramNotation): string {
  const cleanId = (s: string) => String(s).replace(/[^a-zA-Z0-9_]/g, "_");
  if (notation === "bpmn") {
    const lines = ["flowchart LR"];
    for (const n of diag.nodes || []) {
      const lbl = (n.label || n.id).replace(/"/g, "'");
      if (n.type === "start" || n.type === "end") lines.push(`  ${cleanId(n.id)}(["${lbl}"])`);
      else if (n.type === "xorGateway" || n.type === "andGateway") lines.push(`  ${cleanId(n.id)}{"${lbl}"}`);
      else lines.push(`  ${cleanId(n.id)}["${lbl}"]`);
    }
    for (const e of diag.edges || []) {
      const arrow = e.style === "dashed" ? "-.->" : "-->";
      const lbl = e.label ? `|"${e.label.replace(/"/g, "'")}"|` : "";
      lines.push(`  ${cleanId(e.from)} ${arrow}${lbl} ${cleanId(e.to)}`);
    }
    return lines.join("\n");
  }
  if (notation === "uml_sequence") {
    const lines = ["sequenceDiagram"];
    for (const l of diag.lifelines || []) {
      lines.push(`  participant ${cleanId(l.id)} as ${l.label}`);
    }
    for (const m of diag.messages || []) {
      const op = m.kind === "return" ? "-->>" : m.kind === "async" ? "-)" : "->>";
      lines.push(`  ${cleanId(m.from)}${op}${cleanId(m.to)}: ${m.label}`);
    }
    return lines.join("\n");
  }
  if (notation === "uml_class") {
    const lines = ["classDiagram"];
    for (const n of diag.nodes || []) {
      lines.push(`  class ${cleanId(n.label)} {`);
      for (const a of (n.attrs || "").split("\n").filter(Boolean)) lines.push(`    ${a}`);
      for (const m of (n.methods || "").split("\n").filter(Boolean)) lines.push(`    ${m}`);
      lines.push("  }");
    }
    const byId = new Map<string, string>((diag.nodes || []).map((n: any) => [n.id, cleanId(n.label)]));
    for (const e of diag.edges || []) {
      const op = e.rel === "dependency" ? "..>" : "-->";
      lines.push(`  ${byId.get(e.from) || e.from} ${op} ${byId.get(e.to) || e.to} : ${e.label || ""}`);
    }
    return lines.join("\n");
  }
  const lines = ["stateDiagram-v2"];
  const byId = new Map<string, any>((diag.nodes || []).map((n: any) => [n.id, n]));
  for (const e of diag.edges || []) {
    const fn = byId.get(e.from);
    const tn = byId.get(e.to);
    const fromName = fn?.kind === "initial" ? "[*]" : cleanId(fn?.label || e.from);
    const toName = tn?.kind === "final" ? "[*]" : cleanId(tn?.label || e.to);
    lines.push(`  ${fromName} --> ${toName}${e.label ? `: ${e.label}` : ""}`);
  }
  return lines.join("\n");
}

function generateBpmnXml(projectCode: string, diag: Record<string, any>): string {
  const nodesXml = (diag.nodes || [])
    .map((n: any) => {
      const name = escXml(n.label);
      if (n.type === "start") return `    <bpmn:startEvent id="${n.id}" name="${name}" />`;
      if (n.type === "end") return `    <bpmn:endEvent id="${n.id}" name="${name}" />`;
      if (n.type === "xorGateway") return `    <bpmn:exclusiveGateway id="${n.id}" name="${name}" />`;
      if (n.type === "andGateway") return `    <bpmn:parallelGateway id="${n.id}" name="${name}" />`;
      if (n.type === "userTask") return `    <bpmn:userTask id="${n.id}" name="${name}" />`;
      if (n.type === "dataObject") return `    <bpmn:dataObjectReference id="${n.id}" name="${name}" />`;
      return `    <bpmn:serviceTask id="${n.id}" name="${name}" />`;
    })
    .join("\n");
  const edgesXml = (diag.edges || [])
    .map((e: any) => `    <bpmn:sequenceFlow id="${e.id}" name="${escXml(e.label || "")}" sourceRef="${e.from}" targetRef="${e.to}" />`)
    .join("\n");
  const shapesXml = (diag.nodes || [])
    .map((n: any) => `      <bpmndi:BPMNShape id="${n.id}_di" bpmnElement="${n.id}"><dc:Bounds x="${Math.round(n.x - 50)}" y="${Math.round(n.y - 25)}" width="120" height="60" /></bpmndi:BPMNShape>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_${projectCode}">
  <bpmn:process id="Process_${projectCode}" name="${escXml(diag.title || projectCode)}" isExecutable="false">
${nodesXml}
${edgesXml}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_${projectCode}">
${shapesXml}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

export function DiagramEditorView({
  project,
  projects,
  documents,
  ontologyNodes,
  diagrams,
  notation,
  setNotation,
  linkedProposal,
  initialTargetDocId,
  onSelectProjectCode,
  onGoHome,
  onOpenDocPage,
  onRefresh,
}: {
  project: ProjectItem;
  projects: ProjectItem[];
  documents: DocumentItem[];
  ontologyNodes: OntologyNodeItem[];
  diagrams: ProjectDiagramRecord[];
  notation: DiagramNotation;
  setNotation: (n: DiagramNotation) => void;
  linkedProposal: ActionProposalItem | null;
  initialTargetDocId?: number | null;
  onSelectProjectCode: (code: string) => void;
  onGoHome: () => void;
  onOpenDocPage: (projectCode: string, docId: number) => void;
  onRefresh: () => Promise<void>;
}) {
  const remoteRecord = useMemo(
    () => diagrams.find((d) => d.project_id === project.id && d.notation === notation) || null,
    [diagrams, project.id, notation]
  );

  const [localDiag, setLocalDiag] = useState<Record<string, any>>({});
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [selected, setSelected] = useState<{ kind: string; id: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [gridSnap, setGridSnap] = useState(true);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiStatus, setAiStatus] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTab, setExportTab] = useState<"svg" | "xml" | "mermaid">("svg");
  const [exportCopied, setExportCopied] = useState(false);
  const [targetDocId, setTargetDocId] = useState<number | "">("");
  const [confluenceBanner, setConfluenceBanner] = useState("");
  const [busy, setBusy] = useState(false);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    kind: string;
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  }>({ active: false, moved: false, kind: "", id: "", startClientX: 0, startClientY: 0, origX: 0, origY: 0 });
  const svgHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (remoteRecord) {
      setLocalDiag(JSON.parse(JSON.stringify(remoteRecord.data)));
    } else {
      setLocalDiag({ title: `${project.code} · ${notation}`, nodes: [], edges: [], lanes: [], lifelines: [], messages: [], fragments: [] });
    }
    setSelected(null);
    setConnectMode(false);
    setConnectFrom(null);
  }, [remoteRecord?.id, project.id, notation]);

  useEffect(() => {
    const sorted = [...documents].sort((a, b) => a.sort_order - b.sort_order);
    if (initialTargetDocId && sorted.some((d) => d.id === initialTargetDocId)) {
      setTargetDocId(initialTargetDocId);
    } else {
      const def = sorted.find((d) => d.is_diagram_default) || sorted[0];
      setTargetDocId(def ? def.id : "");
    }
  }, [project.id, documents, initialTargetDocId]);

  const schedulePersist = (nextDiag: Record<string, any>) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      api.saveDiagram(project.id, notation, {
        title: nextDiag.title || `${project.code} · ${notation}`,
        data: nextDiag,
      }).catch(() => {});
    }, 350);
  };

  const updateDiag = (updater: (prev: Record<string, any>) => Record<string, any>, pushUndo = true) => {
    setLocalDiag((prev) => {
      if (pushUndo) {
        setUndoStack((st) => [...st.slice(-24), JSON.stringify(prev)]);
      }
      const next = updater(JSON.parse(JSON.stringify(prev)));
      schedulePersist(next);
      return next;
    });
  };

  const snapVal = (v: number) => (gridSnap ? Math.round(v / 10) * 10 : Math.round(v));

  const addShape = (shapeType: string, dropX?: number, dropY?: number) => {
    const uid = `el_${Date.now().toString(36).slice(-5)}`;
    const count = (localDiag.nodes?.length || localDiag.lifelines?.length || 0) % 5;
    const cx = snapVal(dropX ?? 340 + count * 24);
    const cy = snapVal(dropY ?? 220 + count * 24);

    updateDiag((d) => {
      if (notation === "bpmn") {
        if (shapeType === "lane") {
          const lastY = (d.lanes || []).reduce((m: number, l: any) => Math.max(m, l.y + l.height), 20);
          d.lanes = [...(d.lanes || []), { id: uid, label: `Дорожка ${(d.lanes || []).length + 1}`, y: lastY, height: 135 }];
          setSelected({ kind: "lane", id: uid });
          return d;
        }
        const defaults: Record<string, { label: string; subtitle: string; accent: string }> = {
          start: { label: "Старт", subtitle: "Триггер", accent: "#059669" },
          end: { label: "Завершение", subtitle: "Итог", accent: "#DC2626" },
          userTask: { label: "Проверка аналитика", subtitle: "Ручной шаг", accent: "#2563EB" },
          serviceTask: { label: "Новый сервис", subtitle: "API вызов", accent: "#2563EB" },
          xorGateway: { label: "Условие?", subtitle: "XOR", accent: "#D97706" },
          andGateway: { label: "Параллельно", subtitle: "AND", accent: "#D97706" },
          dataObject: { label: "Артефакт ТЗ", subtitle: "Confluence", accent: "#64748B" },
        };
        const def = defaults[shapeType] || defaults.serviceTask;
        d.nodes = [...(d.nodes || []), { id: uid, type: shapeType, ...def, x: cx, y: cy, omLink: "" }];
        setSelected({ kind: "node", id: uid });
      } else if (notation === "uml_sequence") {
        if (shapeType === "actor" || shapeType === "lifeline") {
          d.lifelines = [
            ...(d.lifelines || []),
            {
              id: uid,
              label: shapeType === "actor" ? "Участник" : "Новый сервис",
              stereotype: shapeType === "actor" ? "«actor»" : "«service»",
              x: cx,
              omLink: "",
            },
          ];
          setSelected({ kind: "lifeline", id: uid });
        } else if (shapeType === "altFrame") {
          d.fragments = [...(d.fragments || []), { id: uid, kind: "alt", label: "условие", x: cx - 120, y: cy - 60, width: 320, height: 120 }];
          setSelected({ kind: "fragment", id: uid });
        } else {
          const ll0 = d.lifelines?.[0]?.id;
          const ll1 = d.lifelines?.[1]?.id || ll0;
          if (!ll0) return d;
          d.messages = [
            ...(d.messages || []),
            { id: uid, from: ll0, to: ll1, y: cy, label: shapeType === "returnMsg" ? "ответ()" : "запрос()", kind: shapeType === "returnMsg" ? "return" : "sync" },
          ];
          setSelected({ kind: "message", id: uid });
        }
      } else if (notation === "uml_class") {
        const titles: Record<string, string> = {
          class: "NewEntity",
          interface: "INewContract",
          component: "NewService",
          entity: "OpenMetadataNode",
        };
        d.nodes = [
          ...(d.nodes || []),
          {
            id: uid,
            kind: shapeType,
            stereotype: `«${shapeType}»`,
            label: titles[shapeType] || "NewClass",
            x: Math.max(20, cx - 110),
            y: Math.max(20, cy - 55),
            width: 225,
            attrs: "+ id: UUID\n+ status: String",
            methods: "+ execute()",
            accent: shapeType === "entity" ? "#DC2626" : "#2563EB",
            omLink: "",
          },
        ];
        setSelected({ kind: "node", id: uid });
      } else {
        const labels: Record<string, string> = { initial: "Start", state: "NewState", decision: "Check?", final: "Done" };
        d.nodes = [
          ...(d.nodes || []),
          {
            id: uid,
            kind: shapeType,
            label: labels[shapeType] || "State",
            subtitle: shapeType === "state" ? "описание" : "",
            x: cx,
            y: cy,
            accent: shapeType === "final" ? "#DC2626" : "#2563EB",
            omLink: "",
          },
        ];
        setSelected({ kind: "node", id: uid });
      }
      return d;
    });
  };

  const deleteSelected = () => {
    if (!selected) return;
    updateDiag((d) => {
      if (selected.kind === "node") {
        d.nodes = (d.nodes || []).filter((n: any) => n.id !== selected.id);
        d.edges = (d.edges || []).filter((e: any) => e.from !== selected.id && e.to !== selected.id);
      } else if (selected.kind === "edge") {
        d.edges = (d.edges || []).filter((e: any) => e.id !== selected.id);
      } else if (selected.kind === "lane") {
        d.lanes = (d.lanes || []).filter((l: any) => l.id !== selected.id);
      } else if (selected.kind === "lifeline") {
        d.lifelines = (d.lifelines || []).filter((l: any) => l.id !== selected.id);
        d.messages = (d.messages || []).filter((m: any) => m.from !== selected.id && m.to !== selected.id);
      } else if (selected.kind === "message") {
        d.messages = (d.messages || []).filter((m: any) => m.id !== selected.id);
      } else if (selected.kind === "fragment") {
        d.fragments = (d.fragments || []).filter((f: any) => f.id !== selected.id);
      }
      return d;
    });
    setSelected(null);
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const svg = svgHostRef.current?.querySelector("svg");
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const dxPx = e.clientX - dragRef.current.startClientX;
      const dyPx = e.clientY - dragRef.current.startClientY;

      if (!dragRef.current.moved) {
        if (Math.hypot(dxPx, dyPx) < 4) return;
        dragRef.current.moved = true;
        setUndoStack((st) => [...st.slice(-24), JSON.stringify(localDiag)]);
        setSelected({ kind: dragRef.current.kind, id: dragRef.current.id });
      }

      const dx = (dxPx * 1120) / Math.max(1, r.width);
      const dy = (dyPx * 560) / Math.max(1, r.height);
      const { kind, id, origX, origY } = dragRef.current;

      setLocalDiag((prev) => {
        const next = JSON.parse(JSON.stringify(prev));
        if (kind === "lifeline") {
          const ll = (next.lifelines || []).find((x: any) => x.id === id);
          if (ll) ll.x = Math.min(1040, Math.max(80, snapVal(origX + dx)));
        } else if (kind === "message") {
          const msg = (next.messages || []).find((x: any) => x.id === id);
          if (msg) msg.y = Math.min(510, Math.max(95, snapVal(origY + dy)));
        } else if (kind === "fragment") {
          const fr = (next.fragments || []).find((x: any) => x.id === id);
          if (fr) {
            fr.x = Math.min(980, Math.max(20, snapVal(origX + dx)));
            fr.y = Math.min(480, Math.max(85, snapVal(origY + dy)));
          }
        } else {
          const node = (next.nodes || []).find((x: any) => x.id === id);
          if (node) {
            node.x = Math.min(1040, Math.max(40, snapVal(origX + dx)));
            node.y = Math.min(520, Math.max(30, snapVal(origY + dy)));
          }
        }
        return next;
      });
    };

    const onPointerUp = () => {
      if (!dragRef.current.active) return;
      const { moved, kind, id } = dragRef.current;
      dragRef.current.active = false;

      if (!moved) {
        if (connectMode && (kind === "node" || kind === "lifeline")) {
          if (!connectFrom) {
            setConnectFrom(id);
            return;
          }
          if (connectFrom !== id) {
            const eid = `edge_${Date.now().toString(36).slice(-5)}`;
            updateDiag((d) => {
              if (notation === "uml_sequence" && kind === "lifeline") {
                const nextY = Math.min(490, 120 + (d.messages?.length || 0) * 44);
                d.messages = [...(d.messages || []), { id: eid, from: connectFrom, to: id, y: nextY, label: "call()", kind: "sync" }];
                setSelected({ kind: "message", id: eid });
              } else {
                d.edges = [...(d.edges || []), { id: eid, from: connectFrom, to: id, label: "переход", style: "solid", rel: "association" }];
                setSelected({ kind: "edge", id: eid });
              }
              return d;
            });
            setConnectMode(false);
            setConnectFrom(null);
            return;
          }
        }
        setSelected({ kind, id });
      } else {
        schedulePersist(localDiag);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [connectMode, connectFrom, notation, gridSnap, localDiag]);

  const svgHtml = useMemo(
    () =>
      buildDiagramSvgString(localDiag, notation, {
        zoom,
        exportMode: false,
        selected,
        connectFrom,
      }),
    [localDiag, notation, zoom, selected, connectFrom]
  );

  const exportText = useMemo(() => {
    if (exportTab === "svg") {
      return buildDiagramSvgString(localDiag, notation, { exportMode: true }).trim();
    }
    if (exportTab === "xml") {
      return generateBpmnXml(project.code, localDiag);
    }
    return generateMermaidFromDiagram(localDiag, notation);
  }, [exportTab, localDiag, notation, project.code]);

  const handleRunAi = async (promptText: string) => {
    setBusy(true);
    try {
      const res = await api.aiGenerateDiagram(project.id, notation, promptText);
      setLocalDiag(res.diagram.data);
      setAiStatus(res.status_message);
      setAiOpen(false);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleInsertToConfluence = async () => {
    if (!targetDocId) return;
    setBusy(true);
    try {
      const notationLabel = DIAGRAM_NOTATIONS.find((n) => n.k === notation)?.label || notation;
      const cleanSvg = buildDiagramSvgString(localDiag, notation, { exportMode: true }).trim();
      const mermaid = generateMermaidFromDiagram(localDiag, notation);
      await api.insertDiagramIntoConfluence(project.id, notation, {
        document_id: Number(targetDocId),
        title: localDiag.title || `${project.code} схема`,
        notation_label: notationLabel,
        svg_html: cleanSvg,
        mermaid,
      });
      const targetPage = documents.find((d) => d.id === Number(targetDocId));
      setConfluenceBanner(
        `Схема «${localDiag.title || notationLabel}» добавлена на страницу «${targetPage?.title || targetDocId}».`
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSolveLinkedProposal = async () => {
    if (!linkedProposal) return;
    setBusy(true);
    try {
      if (linkedProposal.status === "pending") {
        await api.approveProposal(linkedProposal.id, {}, "Схема актуализирована");
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const palette = PALETTE_BY_NOTATION[notation] || [];
  const sortedDocs = [...documents].sort((a, b) => a.sort_order - b.sort_order);

  // Helper to update selected item in inspector
  const updateSelectedField = (field: string, value: any) => {
    if (!selected) return;
    updateDiag((d) => {
      const pool =
        selected.kind === "edge"
          ? d.edges
          : selected.kind === "lane"
          ? d.lanes
          : selected.kind === "lifeline"
          ? d.lifelines
          : selected.kind === "message"
          ? d.messages
          : selected.kind === "fragment"
          ? d.fragments
          : d.nodes;
      const item = (pool || []).find((x: any) => x.id === selected.id);
      if (item) item[field] = value;
      return d;
    }, false);
  };

  const renderInspector = () => {
    if (!selected) {
      return (
        <div className="space-y-4">
          <div>
            <div className="text-xs font-bold text-[#111827] uppercase tracking-wider">Свойства схемы</div>
            <p className="text-xs text-[#6B7280] mt-1">
              Кликните на любой узел или стрелку на холсте, чтобы редактировать свойства и связь с OpenMetadata.
            </p>
          </div>
          <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Нотация:</span>
              <strong>{DIAGRAM_NOTATIONS.find((n) => n.k === notation)?.label}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Узлов / линий:</span>
              <strong>{(localDiag.nodes || localDiag.lifelines || []).length}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Связей / сообщений:</span>
              <strong>{(localDiag.edges || localDiag.messages || []).length}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Узлов OpenMetadata:</span>
              <strong>{ontologyNodes.length}</strong>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-[#6B7280] uppercase">Быстрое переключение:</div>
            {DIAGRAM_NOTATIONS.map((n) => (
              <button
                key={n.k}
                type="button"
                onClick={() => setNotation(n.k)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition ${
                  n.k === notation
                    ? "bg-[#EEF2FF] border-[#6366F1] text-[#3730A3]"
                    : "bg-white border-[#E5E7EB] text-[#374151] hover:bg-[#F9FAFB]"
                }`}
              >
                {n.label}
              </button>
            ))}
          </div>
          <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg p-3 text-[11.5px] text-[#1E40AF] space-y-1">
            <div className="font-bold">Подсказка:</div>
            <div>• Перетаскивайте фигуры из палитры слева прямо на холст.</div>
            <div>• Двигайте узлы мышкой — стрелки пересчитываются автоматически.</div>
            <div>• Включите «🔗 Соединить узлы», чтобы протянуть новую связь.</div>
          </div>
        </div>
      );
    }

    if (selected.kind === "edge") {
      const ed = (localDiag.edges || []).find((e: any) => e.id === selected.id);
      if (!ed) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#EA580C] uppercase">Связь / Стрелка</span>
            <button type="button" onClick={deleteSelected} className="text-xs font-semibold text-[#DC2626] hover:underline">
              Удалить
            </button>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Подпись связи</label>
            <input
              type="text"
              value={ed.label || ""}
              onChange={(e) => updateSelectedField("label", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
          {notation === "bpmn" && (
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Стиль линии</label>
              <select
                value={ed.style || "solid"}
                onChange={(e) => updateSelectedField("style", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="solid">Сплошная (Sequence Flow)</option>
                <option value="dashed">Пунктир (Message / Async)</option>
                <option value="alert">Красная (Ошибка / Таймаут)</option>
              </select>
            </div>
          )}
          {notation === "uml_class" && (
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Тип отношения UML</label>
              <select
                value={ed.rel || "association"}
                onChange={(e) => updateSelectedField("rel", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="association">Association (—&gt;)</option>
                <option value="dependency">Dependency (--&gt;)</option>
              </select>
            </div>
          )}
        </div>
      );
    }

    if (selected.kind === "lane") {
      const lane = (localDiag.lanes || []).find((l: any) => l.id === selected.id);
      if (!lane) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#2563EB] uppercase">Дорожка (Lane)</span>
            <button type="button" onClick={deleteSelected} className="text-xs font-semibold text-[#DC2626] hover:underline">
              Удалить
            </button>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Название дорожки</label>
            <input
              type="text"
              value={lane.label || ""}
              onChange={(e) => updateSelectedField("label", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Высота (px)</label>
            <input
              type="number"
              value={Math.round(lane.height || 135)}
              onChange={(e) => updateSelectedField("height", Number(e.target.value) || 120)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      );
    }

    if (selected.kind === "message") {
      const msg = (localDiag.messages || []).find((m: any) => m.id === selected.id);
      if (!msg) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#2563EB] uppercase">Сообщение Sequence</span>
            <button type="button" onClick={deleteSelected} className="text-xs font-semibold text-[#DC2626] hover:underline">
              Удалить
            </button>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Текст вызова</label>
            <input
              type="text"
              value={msg.label || ""}
              onChange={(e) => updateSelectedField("label", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">От кого</label>
              <select
                value={msg.from}
                onChange={(e) => updateSelectedField("from", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-2 py-1 text-xs bg-white"
              >
                {(localDiag.lifelines || []).map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Кому</label>
              <select
                value={msg.to}
                onChange={(e) => updateSelectedField("to", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] px-2 py-1 text-xs bg-white"
              >
                {(localDiag.lifelines || []).map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Тип стрелки</label>
            <select
              value={msg.kind || "sync"}
              onChange={(e) => updateSelectedField("kind", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs bg-white"
            >
              <option value="sync">Sync (→)</option>
              <option value="async">Async</option>
              <option value="return">Return (⇢)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Позиция Y</label>
            <input
              type="number"
              value={Math.round(msg.y || 150)}
              onChange={(e) => updateSelectedField("y", Number(e.target.value) || 150)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      );
    }

    if (selected.kind === "fragment") {
      const fr = (localDiag.fragments || []).find((f: any) => f.id === selected.id);
      if (!fr) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#2563EB] uppercase">Фрагмент Sequence</span>
            <button type="button" onClick={deleteSelected} className="text-xs font-semibold text-[#DC2626] hover:underline">
              Удалить
            </button>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Оператор</label>
            <select
              value={fr.kind || "alt"}
              onChange={(e) => updateSelectedField("kind", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs bg-white"
            >
              <option value="alt">alt</option>
              <option value="opt">opt</option>
              <option value="loop">loop</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Условие [guard]</label>
            <input
              type="text"
              value={fr.label || ""}
              onChange={(e) => updateSelectedField("label", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      );
    }

    const item =
      selected.kind === "lifeline"
        ? (localDiag.lifelines || []).find((l: any) => l.id === selected.id)
        : (localDiag.nodes || []).find((n: any) => n.id === selected.id);
    if (!item) return null;

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[#2563EB] uppercase">
            {selected.kind === "lifeline" ? "Участник Sequence" : "Свойства узла"}
          </span>
          <button type="button" onClick={deleteSelected} className="text-xs font-semibold text-[#DC2626] hover:underline">
            Удалить
          </button>
        </div>
        <div>
          <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Название</label>
          <input
            type="text"
            value={item.label || ""}
            onChange={(e) => updateSelectedField("label", e.target.value)}
            className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs font-semibold"
          />
        </div>
        {selected.kind === "lifeline" || notation === "uml_class" ? (
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Стереотип</label>
            <input
              type="text"
              value={item.stereotype || ""}
              onChange={(e) => updateSelectedField("stereotype", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Подзаголовок / SLA</label>
            <input
              type="text"
              value={item.subtitle || ""}
              onChange={(e) => updateSelectedField("subtitle", e.target.value)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
            />
          </div>
        )}
        {notation === "uml_class" && (
          <>
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Атрибуты</label>
              <textarea
                rows={3}
                value={item.attrs || ""}
                onChange={(e) => updateSelectedField("attrs", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] p-2 text-[11px] font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Методы</label>
              <textarea
                rows={3}
                value={item.methods || ""}
                onChange={(e) => updateSelectedField("methods", e.target.value)}
                className="w-full rounded-lg border border-[#D1D5DB] p-2 text-[11px] font-mono"
              />
            </div>
          </>
        )}
        {selected.kind !== "lifeline" && (
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Цвет акцента</label>
            <div className="flex items-center gap-1.5">
              {ACCENT_SWATCHES.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => updateSelectedField("accent", col)}
                  className={`w-6 h-6 rounded-full border-2 ${
                    item.accent === col ? "border-[#111827] scale-110" : "border-white shadow"
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Связь с OpenMetadata</label>
          <select
            value={item.omLink || ""}
            onChange={(e) => updateSelectedField("omLink", e.target.value)}
            className="w-full rounded-lg border border-[#D1D5DB] px-2 py-1.5 text-xs bg-white"
          >
            <option value="">— Не привязано —</option>
            {ontologyNodes.map((om) => (
              <option key={om.id} value={om.fqn || String(om.id)}>
                {om.title}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div>
            <label className="block text-[11px] font-bold text-[#6B7280] mb-1">X</label>
            <input
              type="number"
              value={Math.round(item.x || 0)}
              onChange={(e) => updateSelectedField("x", Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-[#D1D5DB] px-2 py-1 text-xs"
            />
          </div>
          {selected.kind !== "lifeline" && (
            <div>
              <label className="block text-[11px] font-bold text-[#6B7280] mb-1">Y</label>
              <input
                type="number"
                value={Math.round(item.y || 0)}
                onChange={(e) => updateSelectedField("y", Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-[#D1D5DB] px-2 py-1 text-xs"
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto space-y-3">
      {/* Top Studio Bar */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827]"
          >
            ← В основное окно
          </button>
          <select
            value={project.code}
            onChange={(e) => onSelectProjectCode(e.target.value)}
            className="rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-1.5 text-xs font-bold text-[#111827]"
          >
            {projects.map((p) => (
              <option key={p.code} value={p.code}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={localDiag.title || ""}
            onChange={(e) => updateDiag((d) => ({ ...d, title: e.target.value }), false)}
            className="w-64 sm:w-80 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] focus:bg-white focus:border-[#2563EB] focus:outline-none px-2.5 py-1.5 text-xs font-bold text-[#111827]"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex p-0.5 rounded-lg bg-[#F3F4F6] border border-[#E5E7EB] gap-0.5">
            {DIAGRAM_NOTATIONS.map((n) => (
              <button
                key={n.k}
                type="button"
                onClick={() => setNotation(n.k)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${
                  n.k === notation
                    ? "bg-white text-[#2563EB] shadow-sm border border-[#D1D5DB]"
                    : "text-[#4B5563] hover:text-[#111827]"
                }`}
              >
                {n.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAiOpen((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-[#E0E7FF] text-xs font-bold text-[#3730A3] transition"
          >
            ✦ AI-генерация
          </button>

          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] transition"
          >
            ⤓ Экспорт (SVG / XML / Mermaid)
          </button>

          <div className="inline-flex items-center rounded-lg border border-[#2563EB] overflow-hidden bg-white">
            <select
              value={targetDocId}
              onChange={(e) => setTargetDocId(Number(e.target.value))}
              title="Целевая страница Confluence для вставки схемы"
              className="px-2 py-1.5 text-xs font-semibold text-[#111827] bg-[#F8FAFC] border-r border-[#E5E7EB] max-w-[190px] focus:outline-none"
            >
              {sortedDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  📄 {d.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || !targetDocId}
              onClick={handleInsertToConfluence}
              className="px-3 py-1.5 bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold transition"
            >
              Вставить на страницу
            </button>
          </div>

          {linkedProposal && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSolveLinkedProposal}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold text-white ${
                linkedProposal.status !== "pending" ? "bg-[#059669]" : "bg-[#111827]"
              }`}
            >
              {linkedProposal.status !== "pending" ? "✓ Задача закрыта" : "✓ Закрыть задачу по схеме"}
            </button>
          )}
        </div>
      </div>

      {aiStatus && (
        <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-[#065F46]">
          <span>
            <strong>✓ AI-генерация:</strong> {aiStatus}
          </span>
          <button type="button" onClick={() => setAiStatus("")} className="font-bold hover:underline">
            ✕
          </button>
        </div>
      )}

      {confluenceBanner && (
        <div className="bg-[#EFF6FF] border border-[#93C5FD] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E3A8A]">
          <span>
            <strong>✓ Вставлено в Confluence:</strong> {confluenceBanner}
          </span>
          {targetDocId && (
            <button
              type="button"
              onClick={() => onOpenDocPage(project.code, Number(targetDocId))}
              className="px-3 py-1 rounded-lg bg-[#2563EB] text-white font-bold"
            >
              Открыть страницу в Confluence →
            </button>
          )}
        </div>
      )}

      {aiOpen && (
        <div className="bg-white border border-[#C7D2FE] rounded-xl p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[#3730A3] uppercase">
              ✦ Генерация схемы по онтологии OpenMetadata и ТЗ {project.code}
            </div>
            <button type="button" onClick={() => setAiOpen(false)} className="text-xs text-[#6B7280] hover:text-[#111827]">
              ✕ Закрыть
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Например: Построй схему SLA 99.9% с резервированием 3DS и оповещением Watchdog..."
              className="flex-1 min-w-[260px] rounded-lg border border-[#D1D5DB] px-3 py-1.5 text-xs focus:border-[#2563EB] focus:outline-none"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => handleRunAi(aiPrompt || "Сгенерировать из онтологии OpenMetadata")}
              className="px-4 py-1.5 rounded-lg bg-[#4F46E5] text-white text-xs font-bold hover:opacity-95"
            >
              Сгенерировать
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: "🕸 Из онтологии OpenMetadata", prompt: "Сгенерировать из онтологии OpenMetadata" },
              { label: "⚡ Добавить контур SLA / Watchdog", prompt: "Добавить мониторинг SLA 99.9% и алерт Watchdog" },
              { label: "📄 Из ТЗ проекта", prompt: "Восстановить базовую схему из ТЗ FRD" },
            ].map((pr) => (
              <button
                key={pr.label}
                type="button"
                disabled={busy}
                onClick={() => {
                  setAiPrompt(pr.prompt);
                  handleRunAi(pr.prompt);
                }}
                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#EEF2FF] text-xs font-medium text-[#374151]"
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {exportOpen && (
        <div className="bg-white border border-[#D1D5DB] rounded-xl p-4 space-y-3 shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#111827] uppercase">Экспорт схемы:</span>
              <div className="inline-flex border border-[#D1D5DB] rounded-lg overflow-hidden bg-[#F9FAFB] text-xs">
                {(
                  [
                    { k: "svg", l: "SVG" },
                    { k: "xml", l: "BPMN 2.0 XML" },
                    { k: "mermaid", l: "Mermaid" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => setExportTab(t.k)}
                    className={`px-3 py-1 font-bold ${
                      exportTab === t.k ? "bg-[#2563EB] text-white" : "text-[#374151]"
                    }`}
                  >
                    {t.l}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(exportText);
                  } catch {}
                  setExportCopied(true);
                  setTimeout(() => setExportCopied(false), 1500);
                }}
                className="px-3 py-1 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-xs font-semibold"
              >
                {exportCopied ? "✓ Скопировано!" : "📋 Копировать"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const ext = exportTab === "svg" ? "svg" : exportTab === "xml" ? "bpmn" : "mmd";
                  const blob = new Blob([exportText], { type: "text/plain;charset=utf-8" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${project.code}_${notation}.${ext}`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-3 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-bold"
              >
                ⬇ Скачать
              </button>
              <button type="button" onClick={() => setExportOpen(false)} className="px-2 py-1 text-xs text-[#6B7280] hover:text-[#111827]">
                ✕
              </button>
            </div>
          </div>
          <textarea
            readOnly
            rows={7}
            value={exportText}
            className="w-full rounded-lg border border-[#D1D5DB] bg-[#F8FAFC] p-3 text-[11.5px] font-mono text-[#111827]"
          />
        </div>
      )}

      {/* 3-Column Studio Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr_270px] gap-3 items-start">
        <aside className="bg-white border border-[#E5E7EB] rounded-xl p-3 space-y-3 shadow-sm">
          <div>
            <div className="text-[11px] font-bold text-[#6B7280] uppercase tracking-wider">Палитра фигур</div>
            <div className="text-[11px] text-[#9CA3AF]">Клик или перетаскивание на холст</div>
          </div>
          <div className="space-y-1.5">
            {palette.map((item) => (
              <button
                key={item.shape}
                type="button"
                draggable
                onClick={() => addShape(item.shape)}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", item.shape);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="w-full text-left px-2.5 py-2 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#EFF6FF] hover:border-[#93C5FD] flex items-center gap-2.5 transition cursor-grab"
              >
                <span className="w-7 h-7 rounded-md bg-white border border-[#D1D5DB] flex items-center justify-center text-sm shrink-0">
                  {item.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#111827] truncate">{item.label}</div>
                  <div className="text-[10.5px] text-[#6B7280] truncate">{item.desc}</div>
                </div>
              </button>
            ))}
          </div>

          <div className="pt-2.5 border-t border-[#E5E7EB] space-y-1.5">
            <button
              type="button"
              onClick={() => {
                setConnectMode((v) => !v);
                setConnectFrom(null);
              }}
              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-bold text-left transition ${
                connectMode
                  ? "bg-[#ECFDF5] border-[#059669] text-[#065F46]"
                  : "bg-white border-[#D1D5DB] text-[#374151] hover:bg-[#F3F4F6]"
              }`}
            >
              {connectMode ? "🔗 Кликните узел A → узел B" : "🔗 Соединить узлы"}
            </button>
            <button
              type="button"
              onClick={() => setGridSnap((v) => !v)}
              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold text-left transition ${
                gridSnap
                  ? "bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]"
                  : "bg-white border-[#D1D5DB] text-[#6B7280]"
              }`}
            >
              🧲 Сетка 10px: {gridSnap ? "ВКЛ" : "ВЫКЛ"}
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={() => {
                  const last = undoStack[undoStack.length - 1];
                  if (!last) return;
                  setUndoStack((st) => st.slice(0, -1));
                  const parsed = JSON.parse(last);
                  setLocalDiag(parsed);
                  setSelected(null);
                  schedulePersist(parsed);
                }}
                className="px-2 py-1.5 rounded-lg border border-[#D1D5DB] bg-white text-xs font-semibold disabled:opacity-40 hover:bg-[#F3F4F6]"
              >
                ↶ Отмена
              </button>
              <button
                type="button"
                disabled={!selected}
                onClick={deleteSelected}
                className="px-2 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-xs font-semibold disabled:opacity-40"
              >
                🗑 Удалить
              </button>
            </div>
          </div>
        </aside>

        {/* Center Interactive Canvas */}
        <section className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden shadow-sm">
          <div className="px-3.5 py-2 bg-[#F9FAFB] border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[#111827]">
                Холст ({DIAGRAM_NOTATIONS.find((n) => n.k === notation)?.label})
              </span>
              {connectMode ? (
                <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] font-bold">
                  {connectFrom ? "Выберите целевой узел B" : "Выберите исходный узел A"}
                </span>
              ) : (
                <span className="text-[#6B7280]">Перетаскивайте узлы мышкой</span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
                className="px-2 py-0.5 rounded border border-[#D1D5DB] bg-white font-bold hover:bg-[#F3F4F6]"
              >
                −
              </button>
              <span className="px-2 font-mono text-[11px] font-bold">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
                className="px-2 py-0.5 rounded border border-[#D1D5DB] bg-white font-bold hover:bg-[#F3F4F6]"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="px-2 py-0.5 rounded border border-[#D1D5DB] bg-white text-[11px] font-semibold hover:bg-[#F3F4F6]"
              >
                1:1
              </button>
            </div>
          </div>

          <div
            className="diagram-grid-bg overflow-auto h-[575px] relative"
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(e) => {
              e.preventDefault();
              const shape = e.dataTransfer.getData("text/plain");
              const svg = svgHostRef.current?.querySelector("svg");
              if (!shape || !svg) return;
              const r = svg.getBoundingClientRect();
              const x = ((e.clientX - r.left) * 1120) / Math.max(1, r.width);
              const y = ((e.clientY - r.top) * 560) / Math.max(1, r.height);
              addShape(shape, x, y);
            }}
          >
            <div
              ref={svgHostRef}
              className="inline-block min-w-full min-h-full"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const target = e.target as Element;
                const dragEl = target.closest("[data-diag-drag]");
                if (dragEl) {
                  const [kind, id] = (dragEl.getAttribute("data-diag-drag") || "").split(":");
                  const pool =
                    kind === "lifeline"
                      ? localDiag.lifelines
                      : kind === "message"
                      ? localDiag.messages
                      : kind === "fragment"
                      ? localDiag.fragments
                      : localDiag.nodes;
                  const item = (pool || []).find((x: any) => x.id === id);
                  if (!item) return;
                  dragRef.current = {
                    active: true,
                    moved: false,
                    kind,
                    id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origX: item.x || 0,
                    origY: item.y || 0,
                  };
                  return;
                }
                const selEl = target.closest("[data-diag-select]");
                if (selEl) {
                  const [kind, id] = (selEl.getAttribute("data-diag-select") || "").split(":");
                  setSelected({ kind, id });
                  return;
                }
                if (selected) setSelected(null);
              }}
              dangerouslySetInnerHTML={{ __html: svgHtml }}
            />
          </div>
        </section>

        {/* Right Property Inspector */}
        <aside className="bg-white border border-[#E5E7EB] rounded-xl p-3.5 shadow-sm">
          {renderInspector()}
        </aside>
      </div>
    </div>
  );
}
