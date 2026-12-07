import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        app: "var(--bg-app)",
        surface: "var(--bg-surface)",
        elevated: "var(--bg-elevated)",
        primary: "var(--text-primary)",
        muted: "var(--text-muted)",
        subtle: "var(--border-subtle)",
        accent: "var(--accent)",
      },
      borderRadius: {
        ui: "var(--radius-ui)",
      },
    },
  },
  plugins: [],
};

export default config;
