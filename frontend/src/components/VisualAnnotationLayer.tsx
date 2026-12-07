"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnnotationAuthorSummary, AnnotationItem } from "@/lib/types";

export const ANNOTATIONS_STORAGE_KEY = "analytic_hub_v10_annotations";
export const ANNOTATION_AUTHOR_NAME_KEY = "analytic_hub_annotation_author_name";
export const ANNOTATION_AUTHOR_ID_KEY = "analytic_hub_annotation_author_id";

const AUTHOR_PALETTE = [
  "#EA580C", // orange
  "#2563EB", // blue
  "#7C3AED", // violet
  "#059669", // emerald
  "#DB2777", // pink
  "#0891B2", // cyan
  "#D97706", // amber
  "#4F46E5", // indigo
];

export function getOrCreateAuthorId(): string {
  if (typeof window === "undefined") return "usr_server";
  try {
    const existing = window.localStorage.getItem(ANNOTATION_AUTHOR_ID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const created = `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    window.localStorage.setItem(ANNOTATION_AUTHOR_ID_KEY, created);
    return created;
  } catch {
    return `usr_${Date.now().toString(36)}`;
  }
}

export function loadAuthorName(): string {
  if (typeof window === "undefined") return "";
  try {
    return (window.localStorage.getItem(ANNOTATION_AUTHOR_NAME_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveAuthorName(name: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ANNOTATION_AUTHOR_NAME_KEY, name.trim());
  } catch {}
}

export function loadSavedAnnotations(): AnnotationItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ANNOTATIONS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function getAuthorColor(authorKey: string): string {
  const s = authorKey || "anon";
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return AUTHOR_PALETTE[hash % AUTHOR_PALETTE.length];
}

export function getAuthorInitials(name: string): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatAnnotationTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${dd}.${mm} ${hh}:${mi}`;
}

interface PendingCapture {
  rect: { left: number; top: number; width: number; height: number };
  region: "panel" | "header" | "main";
  targetLabel: string;
}

function describeElement(el: Element | null): string {
  if (!el) return "Область интерфейса";
  const diagDrag = el.getAttribute("data-diag-drag");
  if (diagDrag) return `Узел схемы (${diagDrag})`;
  const diagSel = el.getAttribute("data-diag-select");
  if (diagSel) return `Элемент схемы (${diagSel})`;

  const tag = el.tagName ? el.tagName.toLowerCase() : "node";
  const rawText = (
    (el as HTMLElement).innerText ||
    el.textContent ||
    el.getAttribute("placeholder") ||
    el.getAttribute("title") ||
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const short = rawText.length > 52 ? `${rawText.slice(0, 52)}…` : rawText;

  if (el.hasAttribute("data-open-event")) return `Строка события «${short}»`;
  if (el.hasAttribute("data-open-task")) return `Задача «${short}»`;
  if (el.hasAttribute("data-toggle-proj")) return `Плашка проекта «${short}»`;
  if (el.hasAttribute("data-nav-tool")) return `Навигатор «${short}»`;
  if (el.hasAttribute("data-home-mode")) return `Переключатель режима «${short}»`;
  if (el.hasAttribute("data-open-project")) return `Проект «${short}»`;
  if (el.hasAttribute("data-doc-page-select")) return `Страница Confluence «${short}»`;
  if (el.hasAttribute("data-doc-tree-filter")) return `Фильтр дерева «${short}»`;
  if (el.hasAttribute("data-open-doc-page")) return `Затронутая страница «${short}»`;
  if (tag === "button" || tag === "a") return `Кнопка «${short || "без текста"}»`;
  if (tag === "input" || tag === "textarea" || tag === "select") return `Поле «${short || "ввода"}»`;
  if (tag === "section") return `Блок «${short || "секция"}»`;
  return short ? `Элемент «${short}»` : `Блок (${tag})`;
}

export function VisualAnnotationLayer({
  annotateMode,
  setAnnotateMode,
  drawerOpen,
  setDrawerOpen,
  annotations,
  authors,
  currentAuthorId,
  currentAuthorName,
  onChangeAuthorName,
  onCreateAnnotation,
  onDeleteAnnotation,
  onClearMyAnnotations,
  onClearAllAnnotations,
  onFetchColleagueAnnotations,
  isSyncing,
  currentScreenKey,
  currentScreenLabel,
  panelVisible,
  onJumpToScreen,
}: {
  annotateMode: boolean;
  setAnnotateMode: (v: boolean) => void;
  drawerOpen: boolean;
  setDrawerOpen: (v: boolean) => void;
  annotations: AnnotationItem[];
  authors: AnnotationAuthorSummary[];
  currentAuthorId: string;
  currentAuthorName: string;
  onChangeAuthorName: (name: string) => void;
  onCreateAnnotation: (draft: Omit<AnnotationItem, "id" | "number" | "serverId" | "createdAt">) => Promise<void>;
  onDeleteAnnotation: (id: string) => Promise<void>;
  onClearMyAnnotations: () => Promise<void>;
  onClearAllAnnotations: () => Promise<void>;
  onFetchColleagueAnnotations: () => Promise<{ total: number; authorsCount: number }>;
  isSyncing: boolean;
  currentScreenKey: string;
  currentScreenLabel: string;
  panelVisible: boolean;
  onJumpToScreen: (screenKey: string) => void;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const authorInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    hoverTarget: Element | null;
  }>({ active: false, moved: false, startX: 0, startY: 0, hoverTarget: null });

  const [headerBottom, setHeaderBottom] = useState(52);
  const [hoverRect, setHoverRect] = useState<{ left: number; top: number; width: number; height: number; label: string } | null>(null);
  const [dragRect, setDragRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [pendingCapture, setPendingCapture] = useState<PendingCapture | null>(null);
  const [commentText, setCommentText] = useState("");
  const [authorError, setAuthorError] = useState(false);
  const [savingComment, setSavingComment] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [fetchFeedback, setFetchFeedback] = useState("");
  const [selectedAuthor, setSelectedAuthor] = useState<"all" | "mine" | string>("all");
  const [editingDrawerAuthor, setEditingDrawerAuthor] = useState(false);
  const [scrollTick, setScrollTick] = useState(0);

  const measureHeader = useCallback(() => {
    const hdr = document.getElementById("app-top-header");
    if (hdr) setHeaderBottom(Math.round(hdr.getBoundingClientRect().bottom));
  }, []);

  useEffect(() => {
    measureHeader();
    const onResize = () => {
      measureHeader();
      setScrollTick((t) => t + 1);
    };
    const onScroll = () => setScrollTick((t) => t + 1);

    window.addEventListener("resize", onResize);
    const main = document.getElementById("main-canvas");
    const panelList = document.getElementById("projects-list-container");
    main?.addEventListener("scroll", onScroll);
    panelList?.addEventListener("scroll", onScroll);

    return () => {
      window.removeEventListener("resize", onResize);
      main?.removeEventListener("scroll", onScroll);
      panelList?.removeEventListener("scroll", onScroll);
    };
  }, [measureHeader, panelVisible, currentScreenKey]);

  useEffect(() => {
    if (!annotateMode) {
      setHoverRect(null);
      setDragRect(null);
      setPendingCapture(null);
      setAuthorError(false);
    }
  }, [annotateMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pendingCapture) {
          setPendingCapture(null);
          setDragRect(null);
          setAuthorError(false);
        } else if (annotateMode) {
          setAnnotateMode(false);
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [annotateMode, pendingCapture, setAnnotateMode]);

  const getRegionScrolls = () => {
    const panelList = document.getElementById("projects-list-container");
    const mainCanvas = document.getElementById("main-canvas");
    return {
      panel: panelList ? panelList.scrollTop : 0,
      main: mainCanvas ? mainCanvas.scrollTop : 0,
      header: 0,
    };
  };

  const detectRegionForPoint = (x: number, y: number): "panel" | "header" | "main" => {
    const panel = document.getElementById("projects-panel");
    if (panel && panelVisible) {
      const pr = panel.getBoundingClientRect();
      if (x >= pr.left && x <= pr.right && y >= pr.top && y <= pr.bottom) return "panel";
    }
    const hdr = document.getElementById("app-top-header");
    if (hdr && y <= hdr.getBoundingClientRect().bottom) return "header";
    return "main";
  };

  const pickTargetElementAt = (x: number, y: number): Element | null => {
    const layer = layerRef.current;
    if (!layer) return null;
    layer.style.pointerEvents = "none";
    const el = document.elementFromPoint(x, y);
    layer.style.pointerEvents = "auto";
    if (!el || el === document.body || el === document.documentElement) return null;
    const semantic = el.closest(
      "button, a, input, select, textarea, [data-diag-drag], [data-diag-select], [data-nav-tool], [data-open-project], [data-doc-page-select], [data-doc-tree-filter], [data-open-doc-page], [data-home-mode], [data-open-event], [data-open-task], [data-toggle-proj], [data-accept-block], [data-reject-block], [data-toggle-source], p, li, h1, h2, h3, section, aside"
    );
    return semantic || el;
  };

  const describeAreaElements = (rect: { left: number; top: number; width: number; height: number }): string => {
    const layer = layerRef.current;
    if (!layer) return "Обведённая область";
    layer.style.pointerEvents = "none";
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const centerEl = document.elementFromPoint(cx, cy);
    layer.style.pointerEvents = "auto";
    return `Обведённая область (${Math.round(rect.width)}×${Math.round(rect.height)}px · ${describeElement(centerEl)})`;
  };

  const openPopoverForCapture = (capture: PendingCapture) => {
    setPendingCapture(capture);
    setCommentText("");
    setAuthorError(false);
    setTimeout(() => {
      if (!currentAuthorName.trim()) {
        authorInputRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 20);
  };

  const savePendingComment = async () => {
    const author = currentAuthorName.trim();
    if (!author) {
      setAuthorError(true);
      authorInputRef.current?.focus();
      return;
    }
    const text = commentText.trim();
    if (!text || !pendingCapture || savingComment) return;
    setSavingComment(true);
    try {
      const scrolls = getRegionScrolls();
      await onCreateAnnotation({
        authorId: currentAuthorId,
        authorName: author,
        screenKey: currentScreenKey,
        screenLabel: currentScreenLabel,
        region: pendingCapture.region,
        regionLabel:
          pendingCapture.region === "panel"
            ? "Левая панель"
            : pendingCapture.region === "header"
            ? "Шапка"
            : "Основное окно",
        targetLabel: pendingCapture.targetLabel,
        rect: pendingCapture.rect,
        scrollAtCapture: scrolls[pendingCapture.region] || 0,
        comment: text,
      });
      setPendingCapture(null);
      setDragRect(null);
      setAuthorError(false);
    } finally {
      setSavingComment(false);
    }
  };

  const effectiveAuthors = useMemo<AnnotationAuthorSummary[]>(() => {
    if (authors.length > 0) return authors;
    const map = new Map<string, AnnotationAuthorSummary>();
    for (const a of annotations) {
      const key = `${a.authorId || "local"}::${a.authorName || "Аноним"}`;
      const prev = map.get(key);
      if (!prev) {
        map.set(key, {
          authorId: a.authorId || "local",
          authorName: a.authorName || "Аноним",
          count: 1,
          lastAt: a.createdAt || null,
        });
      } else {
        prev.count += 1;
      }
    }
    return Array.from(map.values());
  }, [authors, annotations]);

  const myAnnotationsCount = useMemo(
    () => annotations.filter((a) => a.authorId === currentAuthorId).length,
    [annotations, currentAuthorId]
  );

  const filteredAnnotations = useMemo(() => {
    if (selectedAuthor === "all") return annotations;
    if (selectedAuthor === "mine") {
      return annotations.filter((a) => a.authorId === currentAuthorId);
    }
    return annotations.filter((a) => a.authorId === selectedAuthor);
  }, [annotations, selectedAuthor, currentAuthorId]);

  const selectedAuthorNameLabel = useMemo(() => {
    if (selectedAuthor === "all") return "всех коллег";
    if (selectedAuthor === "mine") return currentAuthorName || "мои";
    const found = effectiveAuthors.find((u) => u.authorId === selectedAuthor);
    return found ? found.authorName : "выбранного автора";
  }, [selectedAuthor, effectiveAuthors, currentAuthorName]);

  const formattedExportText = useMemo(() => {
    if (filteredAnnotations.length === 0) return "";
    const byAuthor = new Map<string, { name: string; items: AnnotationItem[] }>();
    for (const item of filteredAnnotations) {
      const name = item.authorName || "Аноним";
      const key = `${item.authorId || name}::${name}`;
      if (!byAuthor.has(key)) {
        byAuthor.set(key, { name, items: [] });
      }
      byAuthor.get(key)!.items.push(item);
    }
    const header =
      selectedAuthor === "all"
        ? `Собранные комментарии коллег по Analytic HUB (${filteredAnnotations.length} комм., ${byAuthor.size} авт.):`
        : `Комментарии по Analytic HUB — ${selectedAuthorNameLabel} (${filteredAnnotations.length}):`;
    const lines: string[] = [header];
    for (const group of byAuthor.values()) {
      lines.push("");
      lines.push(`=== ${group.name} (${group.items.length} комм.) ===`);
      group.items.forEach((a, idx) => {
        const ts = formatAnnotationTime(a.createdAt);
        const tsPart = ts ? ` (${ts})` : "";
        lines.push(
          `${idx + 1}.${tsPart} [Экран: ${a.screenLabel} | ${a.regionLabel} | ${a.targetLabel}] — ${a.comment}`
        );
      });
    }
    return lines.join("\n");
  }, [filteredAnnotations, selectedAuthor, selectedAuthorNameLabel]);

  const handleCopyAll = async () => {
    if (!formattedExportText) return;
    try {
      await navigator.clipboard.writeText(formattedExportText);
    } catch {}
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 2000);
  };

  const handleDownloadFile = (ext: "txt" | "json") => {
    if (filteredAnnotations.length === 0) return;
    const content =
      ext === "txt"
        ? formattedExportText
        : JSON.stringify(
            {
              exported_at: new Date().toISOString(),
              filter: selectedAuthor,
              total: filteredAnnotations.length,
              authors: effectiveAuthors,
              annotations: filteredAnnotations,
            },
            null,
            2
          );
    const blob = new Blob([content], {
      type: ext === "txt" ? "text/plain;charset=utf-8" : "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `analytic-hub-comments-${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleFetchColleaguesClick = async () => {
    const res = await onFetchColleagueAnnotations();
    setFetchFeedback(`✓ Забрано: ${res.total} комм. (${res.authorsCount} коллег)`);
    setTimeout(() => setFetchFeedback(""), 3200);
  };

  // Compute popover placement safely inside viewport
  const popPos = (() => {
    if (!pendingCapture || typeof window === "undefined") return { left: 20, top: 80 };
    const popW = 350;
    const popH = 275;
    let left = pendingCapture.rect.left + pendingCapture.rect.width + 12;
    if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, pendingCapture.rect.left - popW - 12);
    }
    if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popW - 12);
    }
    let top = pendingCapture.rect.top;
    if (top + popH > window.innerHeight - 12) {
      top = Math.max(60, window.innerHeight - popH - 12);
    }
    return { left: Math.round(left), top: Math.round(top) };
  })();

  const currentScrolls = typeof document !== "undefined" ? getRegionScrolls() : { panel: 0, main: 0, header: 0 };
  void scrollTick;

  const visibleMarkers = filteredAnnotations.filter((a) => a.screenKey === currentScreenKey);

  return (
    <>
      {/* Saved Numbered Highlight Boxes Overlay */}
      <div className="fixed inset-0 pointer-events-none z-[65]">
        {visibleMarkers.map((a) => {
          if (a.region === "panel" && !panelVisible) return null;
          const scrollDelta = (currentScrolls[a.region] || 0) - (a.scrollAtCapture || 0);
          const top = a.rect.top - scrollDelta;
          if (typeof window !== "undefined" && (top + a.rect.height < 52 || top > window.innerHeight)) {
            return null;
          }
          const color = getAuthorColor(a.authorId || a.authorName);
          const initials = getAuthorInitials(a.authorName);
          return (
            <div
              key={a.id}
              style={{
                left: Math.round(a.rect.left),
                top: Math.round(top),
                width: Math.round(a.rect.width),
                height: Math.round(a.rect.height),
                borderColor: color,
                backgroundColor: `${color}1A`,
              }}
              className="fixed border-2 rounded-md pointer-events-none"
            >
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                title={`[${a.authorName || "Аноним"}] #${a.number}: ${a.comment}`}
                style={{ backgroundColor: color }}
                className="pointer-events-auto absolute -top-3 -left-3 px-1.5 py-0.5 rounded-full text-white text-[11px] font-bold shadow cursor-pointer hover:scale-105 transition whitespace-nowrap"
              >
                #{a.number} · {initials}
              </button>
            </div>
          );
        })}
      </div>

      {/* Interactive Annotation Capture Overlay */}
      {annotateMode && (
        <div
          ref={layerRef}
          style={{ top: headerBottom }}
          className="fixed left-0 right-0 bottom-0 z-[70] cursor-crosshair select-none"
          onMouseMove={(e) => {
            if (pendingCapture) return;
            if (dragRef.current.active) {
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.hypot(dx, dy) >= 8) {
                dragRef.current.moved = true;
                setHoverRect(null);
                setDragRect({
                  left: Math.min(dragRef.current.startX, e.clientX),
                  top: Math.min(dragRef.current.startY, e.clientY),
                  width: Math.abs(dx),
                  height: Math.abs(dy),
                });
              }
              return;
            }
            const target = pickTargetElementAt(e.clientX, e.clientY);
            dragRef.current.hoverTarget = target;
            if (!target) {
              setHoverRect(null);
              return;
            }
            const r = target.getBoundingClientRect();
            setHoverRect({
              left: r.left,
              top: r.top,
              width: r.width,
              height: r.height,
              label: describeElement(target),
            });
          }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            if (pendingCapture) setPendingCapture(null);
            dragRef.current.active = true;
            dragRef.current.moved = false;
            dragRef.current.startX = e.clientX;
            dragRef.current.startY = e.clientY;
          }}
          onMouseUp={(e) => {
            if (!dragRef.current.active) return;
            dragRef.current.active = false;
            if (dragRef.current.moved) {
              const left = Math.min(dragRef.current.startX, e.clientX);
              const top = Math.min(dragRef.current.startY, e.clientY);
              const width = Math.abs(e.clientX - dragRef.current.startX);
              const height = Math.abs(e.clientY - dragRef.current.startY);
              const rect = { left, top, width, height };
              const region = detectRegionForPoint(left + width / 2, top + height / 2);
              openPopoverForCapture({
                rect,
                region,
                targetLabel: describeAreaElements(rect),
              });
            } else {
              setDragRect(null);
              const target = pickTargetElementAt(e.clientX, e.clientY) || dragRef.current.hoverTarget;
              if (!target) return;
              const r = target.getBoundingClientRect();
              const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
              const region = detectRegionForPoint(e.clientX, e.clientY);
              openPopoverForCapture({
                rect,
                region,
                targetLabel: describeElement(target),
              });
            }
          }}
        >
          {hoverRect && (
            <div
              style={{
                left: hoverRect.left,
                top: hoverRect.top,
                width: hoverRect.width,
                height: hoverRect.height,
              }}
              className="fixed pointer-events-none border-2 border-dashed border-[#EA580C] bg-[#EA580C]/10 rounded-md"
            >
              <span className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-[#EA580C] text-white text-[11px] font-bold whitespace-nowrap shadow">
                {hoverRect.label}
              </span>
            </div>
          )}
          {dragRect && (
            <div
              style={{
                left: dragRect.left,
                top: dragRect.top,
                width: dragRect.width,
                height: dragRect.height,
              }}
              className="fixed pointer-events-none border-2 border-[#EA580C] bg-[#EA580C]/15 rounded-md"
            />
          )}
        </div>
      )}

      {/* Inline Comment Popover */}
      {pendingCapture && (
        <div
          style={{ left: popPos.left, top: popPos.top }}
          className="fixed z-[85] w-[350px] max-w-[92vw] bg-white border border-[#EA580C] rounded-xl shadow-2xl p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-[#EA580C] uppercase">Новый комментарий</div>
              <div className="text-xs font-semibold text-[#111827] truncate mt-0.5">
                {pendingCapture.targetLabel}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingCapture(null);
                setDragRect(null);
                setAuthorError(false);
              }}
              className="text-xs text-[#6B7280] hover:text-[#111827] px-1"
            >
              ✕
            </button>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-[#374151]">
              Кто оставляет комментарий (имя / роль)
            </label>
            <input
              ref={authorInputRef}
              type="text"
              value={currentAuthorName}
              onChange={(e) => {
                onChangeAuthorName(e.target.value);
                if (e.target.value.trim()) setAuthorError(false);
              }}
              placeholder="Например: Анна (Системный аналитик)"
              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-[#111827] focus:outline-none ${
                authorError
                  ? "border-[#DC2626] bg-[#FEF2F2] focus:border-[#DC2626]"
                  : "border-[#D1D5DB] focus:border-[#EA580C]"
              }`}
            />
            {authorError && (
              <div className="text-[11px] font-semibold text-[#DC2626]">
                Укажите ваше имя, чтобы коллеги видели автора комментария
              </div>
            )}
          </div>

          <textarea
            ref={inputRef}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void savePendingComment();
              } else if (e.key === "Escape") {
                setPendingCapture(null);
                setDragRect(null);
                setAuthorError(false);
              }
            }}
            rows={3}
            placeholder="Опишите, что нужно поправить в этом месте..."
            className="w-full rounded-lg border border-[#D1D5DB] focus:border-[#EA580C] focus:outline-none p-2 text-xs text-[#111827]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#6B7280]">Ctrl+Enter · сохранить на сервер</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPendingCapture(null);
                  setDragRect(null);
                  setAuthorError(false);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6]"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={savingComment}
                onClick={() => void savePendingComment()}
                className="px-3 py-1.5 rounded-lg bg-[#EA580C] text-white text-xs font-bold hover:opacity-95 disabled:opacity-60"
              >
                {savingComment ? "Сохранение..." : "Сохранить"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Comments Summary & Multi-user Collection Drawer */}
      {drawerOpen && (
        <aside className="fixed right-0 top-0 bottom-0 w-[440px] max-w-[96vw] z-[90] bg-white border-l border-[#E5E7EB] shadow-2xl flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-[#111827]">
                  Комментарии коллег ({annotations.length} · {effectiveAuthors.length} чел.)
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  Все замечания сохраняются на сервере с указанием автора
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6]"
              >
                ✕
              </button>
            </div>

            {/* Current Author Identity Pill */}
            <div className="flex items-center justify-between gap-2 bg-white border border-[#E5E7EB] rounded-lg px-2.5 py-1.5 text-xs">
              {editingDrawerAuthor ? (
                <div className="flex items-center gap-1.5 flex-1">
                  <input
                    type="text"
                    value={currentAuthorName}
                    onChange={(e) => onChangeAuthorName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setEditingDrawerAuthor(false);
                    }}
                    placeholder="Ваше имя / роль"
                    className="flex-1 rounded border border-[#D1D5DB] px-2 py-0.5 text-xs focus:border-[#2563EB] focus:outline-none"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setEditingDrawerAuthor(false)}
                    className="px-2 py-0.5 rounded bg-[#2563EB] text-white text-[11px] font-semibold"
                  >
                    ОК
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: getAuthorColor(currentAuthorId) }}
                    />
                    <span className="text-[#6B7280] shrink-0">Вы:</span>
                    <span className="font-bold text-[#111827] truncate">
                      {currentAuthorName.trim() || "Не представились"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingDrawerAuthor(true)}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline shrink-0"
                  >
                    {currentAuthorName.trim() ? "Сменить имя" : "Указать имя"}
                  </button>
                </>
              )}
            </div>

            {/* Primary Action: Fetch all colleagues' comments + Clear actions */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleFetchColleaguesClick()}
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:opacity-95 disabled:opacity-60 whitespace-nowrap"
              >
                {isSyncing ? "⏳ Забираю..." : "🔄 Забрать комментарии коллег"}
              </button>
              {myAnnotationsCount > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearMyAnnotations()}
                  title="Удалить только ваши комментарии"
                  className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-semibold text-[#6B7280] hover:text-[#DC2626]"
                >
                  Очистить мои
                </button>
              )}
              {annotations.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Удалить все комментарии всех коллег с сервера?")) {
                      void onClearAllAnnotations();
                    }
                  }}
                  title="Удалить комментарии всех пользователей"
                  className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-semibold text-[#6B7280] hover:text-[#DC2626]"
                >
                  Очистить все
                </button>
              )}
            </div>

            {fetchFeedback && (
              <div className="text-[11px] font-bold text-[#059669]">{fetchFeedback}</div>
            )}

            {/* Per-Author Filter Chips */}
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
              <button
                type="button"
                onClick={() => setSelectedAuthor("all")}
                className={`px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                  selectedAuthor === "all"
                    ? "bg-[#111827] text-white border-[#111827]"
                    : "bg-white text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                }`}
              >
                Все коллеги ({annotations.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedAuthor("mine")}
                className={`px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                  selectedAuthor === "mine"
                    ? "bg-[#111827] text-white border-[#111827]"
                    : "bg-white text-[#374151] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                }`}
              >
                Только мои ({myAnnotationsCount})
              </button>
              {effectiveAuthors.map((u) => {
                const color = getAuthorColor(u.authorId || u.authorName);
                const active = selectedAuthor === u.authorId;
                return (
                  <button
                    key={`${u.authorId}-${u.authorName}`}
                    type="button"
                    onClick={() => setSelectedAuthor(active ? "all" : u.authorId)}
                    style={
                      active
                        ? { backgroundColor: color, borderColor: color, color: "#FFFFFF" }
                        : { borderColor: `${color}66` }
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                      active ? "" : "bg-white text-[#111827] hover:bg-[#F9FAFB]"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: active ? "#FFFFFF" : color }}
                    />
                    <span className="max-w-[120px] truncate">{u.authorName}</span>
                    <span className="opacity-80">({u.count})</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Comments List */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#F8F9FB]">
            {filteredAnnotations.length === 0 ? (
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 text-center text-xs text-[#6B7280] space-y-2">
                <div className="font-bold text-[#111827]">Комментариев пока нет</div>
                <div>
                  Нажмите <strong>«✎ Комментировать»</strong> вверху, укажите своё имя и кликните по любому
                  элементу — либо нажмите <strong>«🔄 Забрать комментарии коллег»</strong>, чтобы загрузить
                  свежие правки команды.
                </div>
              </div>
            ) : (
              filteredAnnotations.map((a) => {
                const color = getAuthorColor(a.authorId || a.authorName);
                const isMine = a.authorId === currentAuthorId;
                const timeStr = formatAnnotationTime(a.createdAt);
                return (
                  <div key={a.id} className="bg-white border border-[#E5E7EB] rounded-xl p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          style={{ backgroundColor: color }}
                          className="px-1.5 py-0.5 rounded text-white text-[11px] font-bold shrink-0"
                        >
                          #{a.number}
                        </span>
                        <span
                          style={{ color }}
                          className="font-bold truncate"
                          title={a.authorName}
                        >
                          {a.authorName || "Аноним"}
                        </span>
                        {isMine && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#4B5563] text-[10px] font-semibold shrink-0">
                            вы
                          </span>
                        )}
                        {timeStr && (
                          <span className="text-[10px] text-[#9CA3AF] shrink-0">{timeStr}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {a.screenKey !== currentScreenKey && (
                          <button
                            type="button"
                            onClick={() => onJumpToScreen(a.screenKey)}
                            className="text-[#2563EB] font-semibold hover:underline"
                          >
                            Перейти
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeleteAnnotation(a.id)}
                          title="Удалить комментарий"
                          className="text-[#6B7280] hover:text-[#DC2626] font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-[#6B7280] truncate">
                      {a.screenLabel} · {a.regionLabel} · {a.targetLabel}
                    </div>
                    <div className="text-xs text-[#111827] font-medium leading-relaxed whitespace-pre-wrap">
                      {a.comment}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Export / Collect Footer */}
          <div className="p-3.5 border-t border-[#E5E7EB] bg-white space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#374151]">
                Сводка ({selectedAuthorNameLabel}):
              </span>
              {copyFeedback && <span className="text-xs font-bold text-[#059669]">✓ Скопировано!</span>}
            </div>
            <textarea
              readOnly
              rows={4}
              value={formattedExportText}
              placeholder="Здесь появится сгруппированная по коллегам сводка комментариев..."
              className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] p-2 text-[11.5px] font-mono text-[#111827]"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!formattedExportText}
                onClick={handleCopyAll}
                className="flex-1 py-2 px-3 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:opacity-95 disabled:opacity-50"
              >
                📋 Скопировать ({filteredAnnotations.length})
              </button>
              <button
                type="button"
                disabled={filteredAnnotations.length === 0}
                onClick={() => handleDownloadFile("txt")}
                title="Скачать сводку текстовым файлом"
                className="py-2 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-50"
              >
                ⬇ .txt
              </button>
              <button
                type="button"
                disabled={filteredAnnotations.length === 0}
                onClick={() => handleDownloadFile("json")}
                title="Скачать структурированный JSON со всеми авторами"
                className="py-2 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-50"
              >
                ⬇ .json
              </button>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
