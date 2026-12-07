import type { Metadata } from "next";
import "./globals.css";
import { UIConfigProvider } from "@/context/UIConfigContext";

export const metadata: Metadata = {
  title: "Analytic HUB — Единое окно аналитика",
  description: "AI-рабочее место аналитика с динамической онтологией, GraphRAG, Confluence и Watchdog",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <UIConfigProvider>{children}</UIConfigProvider>
      </body>
    </html>
  );
}
