"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { AnnotationItem } from "@/lib/types";

export const ANNOTATIONS_STORAGE_KEY = "analytic_hub_v10_annotations";

export function loadSavedAnnotations(): AnnotationItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ANNOTATIONS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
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
  setAnnotations,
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
  setAnnotations: React.Dispatch<React.SetStateAction<AnnotationItem[]>>;
  currentScreenKey: string;
  currentScreenLabel: string;
  panelVisible: boolean;
  onJumpToScreen: (screenKey: string) => void;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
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
  const [copyFeedback, setCopyFeedback] = useState(false);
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
    }
  }, [annotateMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pendingCapture) {
          setPendingCapture(null);
          setDragRect(null);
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
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const savePendingComment = () => {
    const text = commentText.trim();
    if (!text || !pendingCapture) return;
    const scrolls = getRegionScrolls();
    const item: AnnotationItem = {
      id: `ann_${Date.now()}`,
      number: annotations.length + 1,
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
    };
    const next = [...annotations, item];
    setAnnotations(next);
    setPendingCapture(null);
    setDragRect(null);
  };

  const deleteAnnotation = (id: string) => {
    setAnnotations((prev) =>
      prev.filter((a) => a.id !== id).map((a, idx) => ({ ...a, number: idx + 1 }))
    );
  };

  const formattedExportText =
    annotations.length === 0
      ? ""
      : [
          "Правки по Analytic HUB (v10):",
          ...annotations.map(
            (a, idx) =>
              `${idx + 1}. [Экран: ${a.screenLabel} | ${a.regionLabel} | ${a.targetLabel}] — ${a.comment}`
          ),
        ].join("\n");

  const handleCopyAll = async () => {
    if (!formattedExportText) return;
    try {
      await navigator.clipboard.writeText(formattedExportText);
    } catch {}
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 2000);
  };

  // Compute popover placement safely inside viewport
  const popPos = (() => {
    if (!pendingCapture || typeof window === "undefined") return { left: 20, top: 80 };
    const popW = 330;
    const popH = 200;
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
  // Keep scrollTick dependency active for scroll synchronization
  void scrollTick;

  const visibleMarkers = annotations.filter((a) => a.screenKey === currentScreenKey);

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
          return (
            <div
              key={a.id}
              style={{
                left: Math.round(a.rect.left),
                top: Math.round(top),
                width: Math.round(a.rect.width),
                height: Math.round(a.rect.height),
              }}
              className="fixed border-2 border-[#EA580C] bg-[#EA580C]/10 rounded-md pointer-events-none"
            >
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                title={`#${a.number}: ${a.comment}`}
                className="pointer-events-auto absolute -top-3 -left-3 px-1.5 py-0.5 rounded-full bg-[#EA580C] text-white text-[11px] font-bold shadow cursor-pointer hover:scale-105 transition"
              >
                #{a.number}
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
          className="fixed z-[85] w-[330px] max-w-[92vw] bg-white border border-[#EA580C] rounded-xl shadow-2xl p-3.5 space-y-2.5"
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
              }}
              className="text-xs text-[#6B7280] hover:text-[#111827] px-1"
            >
              ✕
            </button>
          </div>
          <textarea
            ref={inputRef}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                savePendingComment();
              } else if (e.key === "Escape") {
                setPendingCapture(null);
                setDragRect(null);
              }
            }}
            rows={3}
            placeholder="Опишите, что нужно поправить в этом месте..."
            className="w-full rounded-lg border border-[#D1D5DB] focus:border-[#EA580C] focus:outline-none p-2 text-xs text-[#111827]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#6B7280]">Ctrl+Enter · сохранить</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPendingCapture(null);
                  setDragRect(null);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6]"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={savePendingComment}
                className="px-3 py-1.5 rounded-lg bg-[#EA580C] text-white text-xs font-bold hover:opacity-95"
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Comments Summary & Copy-for-Chat Drawer */}
      {drawerOpen && (
        <aside className="fixed right-0 top-0 bottom-0 w-[400px] max-w-[95vw] z-[90] bg-white border-l border-[#E5E7EB] shadow-2xl flex flex-col">
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-[#111827]">
                Комментарии к интерфейсу ({annotations.length})
              </div>
              <div className="text-[11px] text-[#6B7280]">Скопируйте сводку и отправьте в чат</div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAnnotations([])}
                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] bg-white text-xs text-[#6B7280] hover:text-[#DC2626]"
              >
                Очистить
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] bg-white text-xs font-semibold text-[#111827]"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#F8F9FB]">
            {annotations.length === 0 ? (
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 text-center text-xs text-[#6B7280] space-y-2">
                <div className="font-bold text-[#111827]">Комментариев пока нет</div>
                <div>
                  Нажмите <strong>«✎ Комментировать»</strong> вверху, затем кликните по любому элементу или
                  обведите прямоугольник мышкой.
                </div>
              </div>
            ) : (
              annotations.map((a, idx) => (
                <div key={a.id} className="bg-white border border-[#E5E7EB] rounded-xl p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#EA580C]">
                      <span className="px-1.5 py-0.5 rounded bg-[#EA580C] text-white text-[11px]">
                        #{idx + 1}
                      </span>
                      <span>{a.regionLabel}</span>
                    </span>
                    <div className="flex items-center gap-2">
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
                        onClick={() => deleteAnnotation(a.id)}
                        className="text-[#6B7280] hover:text-[#DC2626] font-bold"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-[#6B7280] truncate">
                    {a.screenLabel} · {a.targetLabel}
                  </div>
                  <div className="text-xs text-[#111827] font-medium leading-relaxed">{a.comment}</div>
                </div>
              ))
            )}
          </div>

          <div className="p-3.5 border-t border-[#E5E7EB] bg-white space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#374151]">Готовый текст для вставки в чат:</span>
              {copyFeedback && <span className="text-xs font-bold text-[#059669]">✓ Скопировано!</span>}
            </div>
            <textarea
              readOnly
              rows={4}
              value={formattedExportText}
              className="w-full rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] p-2 text-[11.5px] font-mono text-[#111827]"
            />
            <button
              type="button"
              onClick={handleCopyAll}
              className="w-full py-2 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:opacity-95"
            >
              📋 Скопировать всё для чата
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
