"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { UIConfigHistoryItem, UIConfigResponse, WorkspaceUIConfig } from "@/lib/types";

const DEFAULT_CONFIG: WorkspaceUIConfig = {
  theme: {
    preset: "light",
    accent_color: "#2563EB",
    density: "comfortable",
    font_scale: "md",
    border_radius: "rounded",
  },
  layout: {
    default_tab: "command",
    sidebar_collapsed: false,
    sidebar_width: 420,
    show_simulator_panel: true,
    show_quick_search: true,
    command_layout: "split",
  },
  navigation: [
    { id: "command", label: "Центр потоков", visible: true, order: 0 },
    { id: "ontology", label: "Онтология (OpenMetadata)", visible: true, order: 1 },
    { id: "docs", label: "Документация (Confluence)", visible: true, order: 2 },
    { id: "grilling", label: "Интервью и Гриллинг", visible: true, order: 3 },
    { id: "watchdog", label: "Watchdog Radar", visible: true, order: 4 },
  ],
  custom_widgets: [],
};

const PRESET_TOKENS: Record<
  WorkspaceUIConfig["theme"]["preset"],
  { app: string; surface: string; elevated: string; text: string; muted: string; border: string }
> = {
  light: {
    app: "#F8F9FB",
    surface: "#FFFFFF",
    elevated: "#F3F4F6",
    text: "#111827",
    muted: "#6B7280",
    border: "#E5E7EB",
  },
  sand: {
    app: "#F7F4ED",
    surface: "#FFFDF9",
    elevated: "#EFEAE0",
    text: "#1F2937",
    muted: "#6B7280",
    border: "#E5DEC9",
  },
  "high-contrast": {
    app: "#FFFFFF",
    surface: "#FFFFFF",
    elevated: "#F3F4F6",
    text: "#000000",
    muted: "#374151",
    border: "#111827",
  },
  dark: {
    app: "#0B0F19",
    surface: "#111827",
    elevated: "#1E293B",
    text: "#F1F5F9",
    muted: "#94A3B8",
    border: "#263244",
  },
  midnight: {
    app: "#040711",
    surface: "#0B1120",
    elevated: "#172036",
    text: "#E2E8F0",
    muted: "#8B9DC3",
    border: "#1E2A45",
  },
};

function applyThemeVars(cfg: WorkspaceUIConfig) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const tokens = PRESET_TOKENS[cfg.theme.preset] || PRESET_TOKENS.light;
  root.dataset.theme = cfg.theme.preset || "light";
  root.style.setProperty("--bg-app", tokens.app);
  root.style.setProperty("--bg-surface", tokens.surface);
  root.style.setProperty("--bg-elevated", tokens.elevated);
  root.style.setProperty("--text-primary", tokens.text);
  root.style.setProperty("--text-muted", tokens.muted);
  root.style.setProperty("--border-subtle", tokens.border);
  root.style.setProperty("--accent", cfg.theme.accent_color || "#2563EB");

  const radiusMap = { sharp: "0.25rem", rounded: "0.75rem", pill: "1.25rem" };
  root.style.setProperty("--radius-ui", radiusMap[cfg.theme.border_radius] || "0.75rem");

  const densityMap = { compact: "0.65rem", comfortable: "1rem", spacious: "1.35rem" };
  root.style.setProperty("--density-pad", densityMap[cfg.theme.density] || "1rem");

  const fontMap = { sm: "13px", md: "14px", lg: "16px" };
  root.style.setProperty("--font-scale", fontMap[cfg.theme.font_scale] || "14px");
}

interface UIConfigContextValue {
  config: WorkspaceUIConfig;
  activeMeta: UIConfigResponse | null;
  history: UIConfigHistoryItem[];
  loading: boolean;
  sendChatCommand: (message: string) => Promise<UIConfigResponse>;
  rollbackVersion: (versionId: number) => Promise<void>;
  resetConfig: () => Promise<void>;
  refreshUIConfig: () => Promise<void>;
}

const UIConfigContext = createContext<UIConfigContextValue>({
  config: DEFAULT_CONFIG,
  activeMeta: null,
  history: [],
  loading: false,
  sendChatCommand: async () => {
    throw new Error("UIConfigProvider missing");
  },
  rollbackVersion: async () => {},
  resetConfig: async () => {},
  refreshUIConfig: async () => {},
});

export function UIConfigProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<WorkspaceUIConfig>(DEFAULT_CONFIG);
  const [activeMeta, setActiveMeta] = useState<UIConfigResponse | null>(null);
  const [history, setHistory] = useState<UIConfigHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);

  const refreshUIConfig = useCallback(async () => {
    try {
      const [active, hist] = await Promise.all([api.getUIConfig(), api.getUIHistory()]);
      setActiveMeta(active);
      setConfig(active.config);
      setHistory(hist);
      applyThemeVars(active.config);
    } catch {
      applyThemeVars(DEFAULT_CONFIG);
    }
  }, []);

  useEffect(() => {
    refreshUIConfig();
  }, [refreshUIConfig]);

  const sendChatCommand = useCallback(
    async (message: string) => {
      setLoading(true);
      try {
        const res = await api.chatUIConfig(message);
        setActiveMeta(res);
        setConfig(res.config);
        applyThemeVars(res.config);
        const hist = await api.getUIHistory();
        setHistory(hist);
        return res;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const rollbackVersion = useCallback(async (versionId: number) => {
    setLoading(true);
    try {
      const res = await api.rollbackUIConfig(versionId);
      setActiveMeta(res);
      setConfig(res.config);
      applyThemeVars(res.config);
      const hist = await api.getUIHistory();
      setHistory(hist);
    } finally {
      setLoading(false);
    }
  }, []);

  const resetConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.resetUIConfig();
      setActiveMeta(res);
      setConfig(res.config);
      applyThemeVars(res.config);
      const hist = await api.getUIHistory();
      setHistory(hist);
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <UIConfigContext.Provider
      value={{
        config,
        activeMeta,
        history,
        loading,
        sendChatCommand,
        rollbackVersion,
        resetConfig,
        refreshUIConfig,
      }}
    >
      {children}
    </UIConfigContext.Provider>
  );
}

export function useUIConfig() {
  return useContext(UIConfigContext);
}
