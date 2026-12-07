"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  ClipboardList,
  Lightbulb,
  MessageCircle,
  Mic,
  MicOff,
  Pin,
  Play,
  Radio,
  Send,
  StopCircle,
} from "lucide-react";
import { api, getWsUrl } from "@/lib/api";
import type { CueCardItem, GrillingSessionItem, ProjectItem } from "@/lib/types";

export function GrillingAndInterviewView({
  project,
  onRefresh,
}: {
  project: ProjectItem | null;
  onRefresh: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<"interview" | "chat" | "live">("chat");

  // Interview Script state
  const [stakeholder, setStakeholder] = useState("Анна Волкова (Бизнес-заказчик)");
  const [focusTopic, setFocusTopic] = useState("SLA, 3DS-токенизация и интеграция с AUTH-CORE");
  const [script, setScript] = useState<any>(null);
  const [loadingScript, setLoadingScript] = useState(false);

  // Chat Grilling state
  const [persona, setPersona] = useState("tech_lead");
  const [chatSession, setChatSession] = useState<GrillingSessionItem | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);

  // Live Copilot state
  const [liveSession, setLiveSession] = useState<GrillingSessionItem | null>(null);
  const [liveInput, setLiveInput] = useState("");
  const [liveSpeaker, setLiveSpeaker] = useState("Заказчик");
  const [cueCards, setCueCards] = useState<CueCardItem[]>([]);
  const [liveTranscript, setLiveTranscript] = useState<{ speaker: string; text: string; timestamp?: string }[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [finalizeMsg, setFinalizeMsg] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      recognitionRef.current?.stop?.();
    };
  }, []);

  async function handleBuildScript() {
    if (!project) return;
    setLoadingScript(true);
    try {
      const res = await api.generateInterviewScript({
        project_id: project.id,
        stakeholder_name: stakeholder,
        focus_topic: focusTopic,
      });
      setScript(res);
    } finally {
      setLoadingScript(false);
    }
  }

  async function handleStartChat() {
    if (!project) return;
    setChatBusy(true);
    try {
      const sess = await api.startGrilling({ project_id: project.id, mode: "chat", persona });
      setChatSession(sess);
    } finally {
      setChatBusy(false);
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatSession || !chatInput.trim() || chatBusy) return;
    const text = chatInput.trim();
    setChatInput("");
    setChatBusy(true);
    try {
      const updated = await api.sendGrillingMessage(chatSession.id, text);
      setChatSession(updated);
      await onRefresh();
    } finally {
      setChatBusy(false);
    }
  }

  async function handleStartLive() {
    if (!project) return;
    setFinalizeMsg("");
    const sess = await api.startGrilling({ project_id: project.id, mode: "live", persona: "business_owner" });
    setLiveSession(sess);
    setCueCards(sess.cue_cards || []);
    setLiveTranscript([]);

    wsRef.current?.close();
    const ws = new WebSocket(getWsUrl(`/ws/grilling/${sess.id}`));
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === "cue_update" || msg.type === "demo_utterance") {
        if (msg.utterance) {
          setLiveTranscript((prev) => [...prev, msg.utterance]);
        }
        if (Array.isArray(msg.all_cards)) {
          setCueCards(msg.all_cards);
        }
        setLiveSession((prev) => (prev ? { ...prev, coverage_pct: msg.coverage_pct ?? prev.coverage_pct } : prev));
      }
    };
    wsRef.current = ws;
  }

  function sendLiveUtterance(speakerName: string, text: string) {
    if (!text.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    const utt = { speaker: speakerName, text: text.trim(), timestamp: new Date().toLocaleTimeString() };
    setLiveTranscript((prev) => [...prev, utt]);
    wsRef.current.send(JSON.stringify({ type: "utterance", ...utt }));
  }

  function handleRunDemoCall() {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: "run_demo_call" }));
  }

  function toggleMic() {
    if (micActive) {
      recognitionRef.current?.stop?.();
      setMicActive(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setFinalizeMsg("Web Speech API не поддерживается в этом браузере — используйте ручной ввод или демо-звонок.");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "ru-RU";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      const last = event.results[event.results.length - 1];
      if (last && last.isFinal) {
        sendLiveUtterance(liveSpeaker, last[0].transcript);
      }
    };
    rec.onerror = () => setMicActive(false);
    rec.start();
    recognitionRef.current = rec;
    setMicActive(true);
  }

  async function handleFinalizeLive() {
    if (!liveSession) return;
    recognitionRef.current?.stop?.();
    setMicActive(false);
    const res = await api.finalizeGrilling(liveSession.id);
    wsRef.current?.close();
    setFinalizeMsg(
      `Созвон завершён и сохранён как событие #${res.intake_result.event_id}. Предложений создано: ${res.intake_result.proposals_created.length}.`
    );
    await onRefresh();
  }

  return (
    <div className="space-y-3">
      <div className="ui-card flex flex-wrap items-center gap-2">
        <button
          onClick={() => setSubTab("chat")}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
            subTab === "chat" ? "bg-accent text-white" : "bg-elevated text-muted"
          }`}
        >
          <MessageCircle className="w-3.5 h-3.5" /> AI-Гриллинг аналитика (Чат)
        </button>
        <button
          onClick={() => setSubTab("live")}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
            subTab === "live" ? "bg-accent text-white" : "bg-elevated text-muted"
          }`}
        >
          <Radio className="w-3.5 h-3.5" /> Live-суфлёр на созвоне (WebSocket)
        </button>
        <button
          onClick={() => setSubTab("interview")}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
            subTab === "interview" ? "bg-accent text-white" : "bg-elevated text-muted"
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" /> Сценарий интервью с заказчиком
        </button>
      </div>

      {subTab === "interview" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 ui-card space-y-3">
            <h3 className="font-semibold text-sm">Параметры интервью</h3>
            <div className="space-y-2 text-xs">
              <label className="block text-muted">Стейкхолдер</label>
              <input
                value={stakeholder}
                onChange={(e) => setStakeholder(e.target.value)}
                className="w-full bg-elevated border border-subtle rounded-lg px-3 py-2"
              />
              <label className="block text-muted">Фокус-тема</label>
              <textarea
                value={focusTopic}
                onChange={(e) => setFocusTopic(e.target.value)}
                rows={3}
                className="w-full bg-elevated border border-subtle rounded-lg px-3 py-2"
              />
              <button
                onClick={handleBuildScript}
                disabled={loadingScript}
                className="w-full py-2 rounded-lg text-white font-medium"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loadingScript ? "Генерация..." : "Сформировать сценарий по пробелам онтологии"}
              </button>
            </div>
          </div>

          <div className="lg:col-span-8 ui-card space-y-3">
            {!script ? (
              <div className="text-xs text-muted py-12 text-center">
                Сценарий подтянет открытые вопросы и пробелы из графа онтологии проекта.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-base">{script.title}</h3>
                  <span className="px-2 py-0.5 rounded bg-elevated">{script.duration_minutes} мин</span>
                </div>
                <p className="text-muted">{script.objective}</p>
                <div className="p-2.5 rounded-lg bg-elevated/50 space-y-1">
                  <div className="font-semibold">Тайминг и повестка:</div>
                  {(script.agenda || []).map((a: string, i: number) => (
                    <div key={i}>• {a}</div>
                  ))}
                </div>
                <div className="space-y-2">
                  <div className="font-semibold">Вопросы для заказчика:</div>
                  {(script.questions || []).map((q: any) => (
                    <div key={q.order} className="p-2.5 rounded-lg bg-elevated/40 border border-subtle space-y-1">
                      <div className="font-semibold text-primary">
                        {q.order}. {q.question}
                      </div>
                      <div className="text-accent">Цель: {q.goal}</div>
                      <div className="text-muted">Дожим: {q.follow_up}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === "chat" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 ui-card space-y-3">
            <h3 className="font-semibold text-sm">Настройка AI-гриллинга</h3>
            <div className="text-xs space-y-2">
              <label className="block text-muted">Роль придирчивого оппонента</label>
              <select
                value={persona}
                onChange={(e) => setPersona(e.target.value)}
                className="w-full bg-elevated border border-subtle rounded-lg px-2.5 py-2"
              >
                <option value="tech_lead">Техлид / Архитектор</option>
                <option value="business_owner">Бизнес-заказчик (PO)</option>
                <option value="security_auditor">ИБ-аудитор</option>
                <option value="qa_edge_cases">QA / Edge-cases</option>
              </select>
              <button
                onClick={handleStartChat}
                disabled={chatBusy}
                className="w-full py-2 rounded-lg text-white font-medium"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Начать новую сессию гриллинга
              </button>
            </div>
            {chatSession && (
              <div className="space-y-2 pt-2 border-t border-subtle text-xs">
                <div className="flex justify-between">
                  <span>Закрытие пробелов:</span>
                  <strong>{chatSession.coverage_pct}%</strong>
                </div>
                <div className="w-full h-2 bg-elevated rounded-full overflow-hidden">
                  <div
                    className="h-full transition-all"
                    style={{ width: `${chatSession.coverage_pct}%`, backgroundColor: "var(--accent)" }}
                  />
                </div>
                <div className="text-muted">
                  Ваши ответы автоматически формируют предложения правок в онтологию и Confluence.
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-8 ui-card flex flex-col h-[540px]">
            {!chatSession ? (
              <div className="flex-1 flex items-center justify-center text-xs text-muted">
                Выберите роль слева и нажмите «Начать новую сессию гриллинга».
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 mb-3">
                  {chatSession.turns.map((t) => (
                    <div
                      key={t.id}
                      className={`p-3 rounded-lg text-xs max-w-[88%] ${
                        t.role === "analyst"
                          ? "ml-auto bg-accent text-white"
                          : "bg-elevated border border-subtle text-primary"
                      }`}
                    >
                      <div className="text-[10px] opacity-75 mb-1 font-semibold">{t.speaker || t.role}</div>
                      <div className="whitespace-pre-line">{t.content}</div>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleSendChat} className="flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ответьте с цифрами, таймаутами или критериями приёмки..."
                    className="flex-1 bg-elevated border border-subtle rounded-lg px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={chatBusy || !chatInput.trim()}
                    className="px-3 py-2 rounded-lg text-white text-xs flex items-center gap-1"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {subTab === "live" && (
        <div className="space-y-3">
          {finalizeMsg && (
            <div className="p-2.5 rounded-ui bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-300">
              {finalizeMsg}
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 ui-card flex flex-col h-[540px] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${wsConnected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`} />
                  Живой поток созвона
                </div>
                <div className="flex items-center gap-1.5">
                  {!liveSession || !wsConnected ? (
                    <button
                      onClick={handleStartLive}
                      className="px-2.5 py-1.5 rounded-lg text-white text-xs font-medium flex items-center gap-1"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      <Play className="w-3.5 h-3.5" /> Подключить Live-суфлёр
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={handleRunDemoCall}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 text-xs flex items-center gap-1"
                      >
                        <Play className="w-3.5 h-3.5" /> Запустить демо-звонок
                      </button>
                      <button
                        onClick={toggleMic}
                        className={`px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 ${
                          micActive ? "bg-rose-500 text-white" : "bg-elevated text-primary"
                        }`}
                      >
                        {micActive ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                        {micActive ? "Стоп микр." : "Микрофон"}
                      </button>
                      <button
                        onClick={handleFinalizeLive}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs flex items-center gap-1"
                      >
                        <StopCircle className="w-3.5 h-3.5" /> Завершить
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 bg-elevated/30 p-3 rounded-lg border border-subtle">
                {liveTranscript.length === 0 ? (
                  <div className="text-xs text-muted text-center py-10">
                    Нажмите «Подключить Live-суфлёр», затем «Запустить демо-звонок» или говорите в микрофон.
                  </div>
                ) : (
                  liveTranscript.map((u, idx) => (
                    <div key={idx} className="text-xs p-2 rounded bg-elevated/70">
                      <span className="font-semibold text-accent">{u.speaker}</span>
                      {u.timestamp && <span className="text-[10px] text-muted ml-2">{u.timestamp}</span>}
                      <div className="mt-0.5">{u.text}</div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex gap-2">
                <input
                  value={liveSpeaker}
                  onChange={(e) => setLiveSpeaker(e.target.value)}
                  className="w-32 bg-elevated border border-subtle rounded-lg px-2 py-1.5 text-xs"
                />
                <input
                  value={liveInput}
                  onChange={(e) => setLiveInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      sendLiveUtterance(liveSpeaker, liveInput);
                      setLiveInput("");
                    }
                  }}
                  placeholder="Введите реплику в поток..."
                  className="flex-1 bg-elevated border border-subtle rounded-lg px-3 py-1.5 text-xs"
                />
                <button
                  onClick={() => {
                    sendLiveUtterance(liveSpeaker, liveInput);
                    setLiveInput("");
                  }}
                  disabled={!wsConnected || !liveInput.trim()}
                  className="px-3 py-1.5 rounded-lg text-white text-xs disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 ui-card flex flex-col h-[540px] space-y-3">
              <h3 className="font-semibold text-sm">Подсказки суфлёра в реальном времени ({cueCards.length})</h3>
              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {cueCards.length === 0 ? (
                  <div className="text-xs text-muted text-center py-12">
                    Здесь появятся карточки противоречий, вопросы «Спросить сейчас» и зафиксированные факты.
                  </div>
                ) : (
                  [...cueCards].reverse().map((c, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-lg border text-xs space-y-1 ${
                        c.type === "contradiction"
                          ? "bg-rose-500/15 border-rose-500/40"
                          : c.type === "ask_now"
                          ? "bg-amber-500/15 border-amber-500/40"
                          : "bg-emerald-500/15 border-emerald-500/40"
                      }`}
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        {c.type === "contradiction" ? (
                          <AlertOctagon className="w-4 h-4 text-rose-400" />
                        ) : c.type === "ask_now" ? (
                          <Lightbulb className="w-4 h-4 text-amber-300" />
                        ) : (
                          <Pin className="w-4 h-4 text-emerald-400" />
                        )}
                        {c.title}
                      </div>
                      <p className="text-primary/90">{c.message}</p>
                      {c.citation && <div className="text-[10px] text-muted">Источник: {c.citation}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
