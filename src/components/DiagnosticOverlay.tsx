import { useState } from "react";
import { DiagnosticAudioState, DiagnosticNetworkState, ProviderInfo, TurnTelemetry } from "../types/carevoice";

interface DiagnosticOverlayProps {
  providerInfo: ProviderInfo | null;
  network: DiagnosticNetworkState;
  audio: DiagnosticAudioState;
  turn: number;
  trust: number;
  mood: string;
  distressFlag: boolean;
  memoryCount: number;
  telemetry: TurnTelemetry | null;
}

export function DiagnosticOverlay({
  providerInfo,
  network,
  audio,
  turn,
  trust,
  mood,
  distressFlag,
  memoryCount,
  telemetry,
}: DiagnosticOverlayProps) {
  const [copyState, setCopyState] = useState("");

  const diagnosticJson = {
    provider: {
      name: providerInfo?.provider ?? "—",
      model: providerInfo?.model ?? "—",
    },
    request: {
      endpoint: network.endpoint,
      httpStatus: network.httpStatus,
      latencyMs: network.latencyMs,
      fallback: network.fallback,
      trace: network.trace,
    },
    audio,
    simulation: { turn, trust, mood, distressFlag, memoryCount },
    latestTurn: telemetry,
    lastError: network.lastError,
  };

  const copyDiagnostics = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnosticJson, null, 2));
      setCopyState("Copied");
    } catch {
      setCopyState("Clipboard unavailable");
    }
    window.setTimeout(() => setCopyState(""), 1800);
  };

  return (
    <aside
      aria-label="Developer diagnostics"
      className="fixed right-3 top-3 z-[100] w-[min(320px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] overflow-auto rounded-2xl border border-white/20 bg-slate-950/95 p-3 font-mono text-[11px] leading-4 text-slate-100 shadow-2xl backdrop-blur-md"
    >
      <header className="mb-2 flex items-center justify-between gap-2 border-b border-white/15 pb-2">
        <strong className="text-xs tracking-wide text-emerald-300">Developer diagnostics</strong>
      </header>
      <dl className="grid grid-cols-[74px_1fr] gap-x-2 gap-y-1">
        <dt className="text-slate-400">Provider</dt>
        <dd className="break-all">{providerInfo ? `${providerInfo.provider} · ${providerInfo.model}` : "—"}</dd>
        <dt className="text-slate-400">Last HTTP / ms</dt>
        <dd>{network.httpStatus ?? "—"} / {network.latencyMs ?? "—"}</dd>
        <dt className="text-slate-400">Endpoint</dt>
        <dd>{network.endpoint ?? "—"}</dd>
        <dt className="text-slate-400">Fallback</dt>
        <dd>{network.fallback}</dd>
        <dt className="text-slate-400">Audio</dt>
        <dd>Mic: {audio.mic} · STT: {audio.stt}</dd>
        <dt className="text-slate-400">Playback</dt>
        <dd>TTS: {audio.tts} · Context: {audio.audioContext}</dd>
        <dt className="text-slate-400">Voice</dt>
        <dd>{audio.voiceName ?? "—"} · {audio.voiceGender ?? "—"}</dd>
        <dt className="text-slate-400">Simulation</dt>
        <dd>Turn {turn} · Trust {trust}/10 · {mood}</dd>
        <dt className="text-slate-400">Safety / memory</dt>
        <dd>DistressFlag: {String(distressFlag)} · MemoryCount: {memoryCount}</dd>
        {telemetry && (
          <>
            <dt className="text-slate-400">Turn timing</dt>
            <dd>STT {telemetry.metrics.sttMs} · RAG {telemetry.metrics.ragMs} · LLM {telemetry.metrics.llmMs} · TTS {telemetry.metrics.ttsMs} · Total {telemetry.metrics.totalReplyMs} ms</dd>
            <dt className="text-slate-400">Policy</dt>
            <dd>{telemetry.policyClauses.map((clause) => clause.id).join(", ") || "No clauses"}</dd>
            <dt className="text-slate-400">Provider</dt>
            <dd>{telemetry.provider} · {telemetry.fallbackUsed ? "fallback used" : "primary"}</dd>
          </>
        )}
      </dl>
      <p className="mt-2 break-words border-t border-white/15 pt-2 text-amber-200" role="status">
        Last error: {network.lastError ?? "None"}
      </p>
      {audio.ttsError && (
        <p className="mt-1 break-words text-amber-200" role="status">Voice fallback: {audio.ttsError}</p>
      )}
      <details className="mt-2 text-slate-300">
        <summary className="cursor-pointer">Recent request trace</summary>
        <ul className="mt-1 space-y-0.5">
          {network.trace.map((entry, index) => (
            <li key={`${entry.endpoint}-${index}`}>
              {entry.endpoint} · {entry.status ?? "—"} · {entry.latencyMs} ms · {entry.fallback}
            </li>
          ))}
        </ul>
      </details>
      <button
        type="button"
        onClick={() => void copyDiagnostics()}
        className="mt-2 min-h-11 w-full rounded-lg bg-emerald-700 px-3 py-2 font-sans font-semibold text-white hover:bg-emerald-600"
      >
        Copy Diagnostic JSON
      </button>
      {copyState && <span className="mt-1 block text-center text-emerald-200">{copyState}</span>}
    </aside>
  );
}
