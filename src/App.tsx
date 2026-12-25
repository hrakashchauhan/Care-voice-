import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActiveResidentAudio,
  ActiveResidentId,
  DebriefReportData,
  DiagnosticAudioState,
  DiagnosticEndpoint,
  DiagnosticNetworkState,
  MargaretMood,
  MemoryFact,
  MoodLevel,
  RoleplayEvaluatorState,
  SafetyPauseContext,
  ScreenId,
  ProviderInfo,
  SavedDebriefRun,
  SpeechLocale,
  StudentRole,
  TtsEngine,
  TranscriptTurn,
  TurnTelemetry,
  TrustHistoryEntry,
  TurnPayload,
  UsageMetrics,
} from "./types/carevoice";
import {
  clampTrust,
  formatClock,
  formatToneLabel,
  getMoodFromTrust,
} from "./utils/simulationLogic";
import { RESIDENTS } from "./data/residents";
import { ScenarioBrief } from "./components/ScenarioBrief";
import { ResidentLibraryModal } from "./components/ResidentLibraryModal";
import { PortraitStudyModal } from "./components/PortraitStudyModal";
import { HowItWorksModal } from "./components/HowItWorksModal";
import { LiveRoleplayStudio } from "./components/LiveRoleplayStudio";
import { SafetyPauseOverlay } from "./components/SafetyPauseOverlay";
import { DebriefReport } from "./components/DebriefReport";
import { FullConversationReview } from "./components/FullConversationReview";
import { DiagnosticOverlay } from "./components/DiagnosticOverlay";
import { useLocalSessionPersistence } from "./hooks/useLocalSessionPersistence";
import { getPreferredSpeechInput, voiceAudio } from "./utils/audio";
import {
  appendDiagnosticTrace,
  createDiagnosticNetworkState,
  recordDiagnosticError,
  updateDiagnosticFallback,
} from "./utils/diagnostics";

function createInitialState(residentId: ActiveResidentId): {
  transcript: TranscriptTurn[];
  evaluator: RoleplayEvaluatorState;
} {
  const resident = RESIDENTS[residentId];
  return {
    transcript: [],
    evaluator: {
      trust: resident.initialTrust,
      lastDelta: 0,
      lastImpact: "No turns analyzed yet",
      moodLevel: resident.initialMoodLevel,
      moodLabel: resident.initialMoodLabel,
      margaretMood: "hesitant",
      detectedTone: "Not analyzed",
      toneNote: "Your first interaction will appear here.",
      memoryFacts: [],
      recalledToast: null,
      safetyStatus: "Clear",
      safetyNote: "No learner turns captured yet.",
      turnCount: 0,
      sessionTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: null,
    },
  };
}

function restoreSessionTurns(
  value: unknown,
  residentId: ActiveResidentId
): TranscriptTurn[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const turn = entry as Record<string, unknown>;
    if (
      (turn.speaker !== "student" && turn.speaker !== "resident") ||
      typeof turn.text !== "string"
    ) return [];
    const trust = clampTrust(Number(turn.trust ?? RESIDENTS[residentId].initialTrust));
    const mood = getMoodFromTrust(residentId, trust);
    const trustDelta = Number.isFinite(Number(turn.trustDelta))
      ? Number(turn.trustDelta)
      : undefined;
    const timestamp = typeof turn.timestamp === "string" ? turn.timestamp : "00:00";
    const [minutes, seconds] = timestamp.split(":").map(Number);
    const secondsElapsed = Number.isFinite(minutes) && Number.isFinite(seconds)
      ? Math.max(0, minutes * 60 + seconds)
      : 0;
    const memoryLabel = typeof turn.memoryCheckLabel === "string"
      ? turn.memoryCheckLabel
      : undefined;
    const turningPointLabel = typeof turn.turningPointLabel === "string"
      ? turn.turningPointLabel
      : typeof turn.impactReason === "string"
      ? turn.impactReason
      : undefined;
    const voiceStyleCue = typeof turn.voiceStyleCue === "string"
      ? turn.voiceStyleCue
      : undefined;
    const studentAudioId = typeof turn.studentAudioId === "string"
      ? turn.studentAudioId
      : undefined;
    const telemetry =
      turn.telemetry && typeof turn.telemetry === "object"
        ? (turn.telemetry as TurnTelemetry)
        : undefined;
    const savedSeconds = typeof turn.seconds === "number" && Number.isFinite(turn.seconds)
      ? Math.max(0, turn.seconds)
      : secondsElapsed;
    return [{
      id: typeof turn.id === "string" && turn.id ? turn.id : `restored-${index}`,
      speaker: turn.speaker,
      text: turn.text,
      timestamp,
      seconds: savedSeconds,
      trust,
      moodLevel: mood.level,
      trustDelta,
      isTurningPoint:
        typeof turn.isTurningPoint === "boolean"
          ? turn.isTurningPoint
          : trustDelta !== undefined && Math.abs(trustDelta) >= 2,
      turningPointLabel,
      isMemoryCheck: Boolean(memoryLabel),
      memoryCheckLabel: memoryLabel,
      voiceStyleCue,
      isFacilitator: turn.isFacilitator === true,
      ...(studentAudioId ? { studentAudioId } : {}),
      ...(telemetry ? { telemetry } : {}),
    }];
  });
}

function restoreTrustHistory(value: unknown, residentId: ActiveResidentId): TrustHistoryEntry[] {
  if (!Array.isArray(value)) {
    return [{
      turn: 0,
      trustScore: RESIDENTS[residentId].initialTrust,
      mood: RESIDENTS[residentId].initialMoodLabel,
      impactReason: "Session opening baseline",
    }];
  }
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (
      !Number.isInteger(item.turn) ||
      typeof item.trustScore !== "number" ||
      typeof item.mood !== "string"
    ) return [];
    return [{
      turn: Number(item.turn),
      trustScore: clampTrust(item.trustScore),
      mood: item.mood,
      impactReason: typeof item.impactReason === "string" ? item.impactReason : "",
    }];
  });
}

function restoredMoodKey(
  trust: number,
  distressTriggered: boolean,
  candidate: unknown
): MargaretMood {
  const allowed: MargaretMood[] = [
    "defensive",
    "hesitant",
    "cautiously_open",
    "reassured",
    "paused_facilitator",
  ];
  if (typeof candidate === "string" && allowed.includes(candidate as MargaretMood)) {
    return candidate as MargaretMood;
  }
  if (distressTriggered) return "paused_facilitator";
  if (trust <= 2) return "defensive";
  if (trust <= 5) return "hesitant";
  if (trust <= 8) return "cautiously_open";
  return "reassured";
}

function getInitialQueryParams(): {
  autostart: boolean;
  residentOverride: ActiveResidentId | null;
  modeOverride: "voice" | "text" | null;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const resParam = params.get("resident");
    const modeParam = params.get("mode");
    return {
      autostart: params.get("autostart") === "1",
      residentOverride:
        resParam === "arthur" || resParam === "margaret" ? resParam : null,
      modeOverride:
        modeParam === "text" || modeParam === "voice" ? modeParam : null,
    };
  } catch {
    return { autostart: false, residentOverride: null, modeOverride: null };
  }
}

function buildToneNote(payload: TurnPayload, finalStudentText: string): string {
  const metrics = payload.speechMetrics;
  if (!metrics) {
    return "Text composer turn";
  }
  const words =
    finalStudentText.trim().split(/\s+/).filter(Boolean).length || metrics.wordCount;
  const wpm =
    metrics.wordsPerMinute > 0
      ? Math.round(metrics.wordsPerMinute)
      : metrics.durationMs > 0 && words > 0
      ? Math.round((words * 60000) / metrics.durationMs)
      : 0;
  if (metrics.interruptedResident) {
    return wpm > 0 ? `Interrupted resident · ${wpm} WPM` : "Interrupted resident";
  }
  if (wpm > 0) {
    const paceLabel =
      wpm >= 175 ? "Rapid pace" : wpm < 110 ? "Unhurried pace" : "Steady pace";
    return `${wpm} WPM · ${paceLabel}`;
  }
  return payload.audioBase64 ? "Voice response recorded" : "Voice transcript captured";
}

export default function App() {
  const [queryInit] = useState(getInitialQueryParams);
  const [screen, setScreen] = useState<ScreenId>("brief");
  const [residentId, setResidentId] = useState<ActiveResidentId>(
    queryInit.residentOverride ?? "margaret"
  );
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const {
    unfinishedSession,
    visitMemory,
    setVisitMemory,
    saveActiveSession,
    clearActiveSession,
    saveCompletedRun,
    clearAllLocalData,
    getPriorMemoryFacts,
    getRunsForResident,
  } = useLocalSessionPersistence();
  const [studentRole, setStudentRole] = useState<StudentRole>("unspecified");
  const [inputMode, setInputMode] = useState<"voice" | "text">(
    queryInit.modeOverride ?? "voice"
  );
  const [speechLocale, setSpeechLocale] = useState<SpeechLocale>("en-AU");
  const [ttsEngine] = useState<TtsEngine>("system");
  const [debugVisible, setDebugVisible] = useState(
    () => new URLSearchParams(window.location.search).get("debug") === "1"
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [portraitStudyOpen, setPortraitStudyOpen] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [safetyPauseContext, setSafetyPauseContext] =
    useState<SafetyPauseContext>({ trigger: "student" });

  const initial = createInitialState(residentId);
  const [openingLine, setOpeningLine] = useState<string>("");
  const [providerInfo, setProviderInfo] = useState<ProviderInfo | null>(null);
  const [diagnosticNetwork, setDiagnosticNetwork] =
    useState<DiagnosticNetworkState>(createDiagnosticNetworkState);
  const [diagnosticAudio, setDiagnosticAudio] = useState<DiagnosticAudioState>({
    mic: "Ready",
    stt:
      inputMode === "text"
        ? "Text"
        : typeof window !== "undefined"
          ? getPreferredSpeechInput(window)
          : "Audio",
    tts: "Idle",
    audioContext: voiceAudio.getAudioContextState(),
    ttsError: null,
  });
  const [openingVoiceStyleCue, setOpeningVoiceStyleCue] = useState<string>("");
  const [activeResidentAudio, setActiveResidentAudio] =
    useState<ActiveResidentAudio | null>(null);

  const [transcript, setTranscript] = useState<TranscriptTurn[]>(
    initial.transcript
  );
  const [evaluator, setEvaluator] = useState<RoleplayEvaluatorState>(
    initial.evaluator
  );
  const [trustHistory, setTrustHistory] = useState<TrustHistoryEntry[]>(() => [
    {
      turn: 0,
      trustScore: RESIDENTS[residentId].initialTrust,
      mood: RESIDENTS[residentId].initialMoodLabel,
      impactReason: "Session opening baseline",
    },
  ]);
  const [distressTriggered, setDistressTriggered] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!sessionId || !sessionToken || screen !== "roleplay") return;
    if (!transcript.some((turn) => turn.speaker === "student")) return;
    saveActiveSession({
      sessionId,
      sessionToken,
      residentId,
      studentRole,
      accentLocale: speechLocale,
      transcript,
      trustScore: evaluator.trust,
      trustHistory,
      memoryFacts: evaluator.memoryFacts,
      elapsedSeconds,
      distressTriggered,
      openingLine,
      savedAt: Date.now(),
    });
  }, [
    screen,
    sessionId,
    sessionToken,
    residentId,
    studentRole,
    speechLocale,
    transcript,
    evaluator,
    trustHistory,
    elapsedSeconds,
    distressTriggered,
    openingLine,
    saveActiveSession,
  ]);
  const [isStartingSession, setIsStartingSession] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [isThinking, setIsThinking] = useState(false);
  const [isGeneratingDebrief, setIsGeneratingDebrief] = useState(false);
  const [debriefReport, setDebriefReport] =
    useState<DebriefReportData | null>(null);
  const [debriefError, setDebriefError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const autostartDoneRef = useRef(false);
  const pendingTurn = useRef<AbortController | null>(null);
  const cancelTurn = () => {
    pendingTurn.current?.abort();
    pendingTurn.current = null;
    setIsThinking(false);
  };

  useEffect(() => {
    const handleDebugShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        setDebugVisible((visible) => !visible);
      }
    };
    window.addEventListener("keydown", handleDebugShortcut);
    return () => window.removeEventListener("keydown", handleDebugShortcut);
  }, []);

  const updateDiagnosticAudio = useCallback(
    (update: Partial<DiagnosticAudioState>) => {
      setDiagnosticAudio((current) => {
        const sameTurnWithServerTts =
          Boolean(current.ttsTurnId) &&
          update.ttsTurnId === current.ttsTurnId &&
          typeof current.ttsMs === "number" &&
          current.ttsMs > 0;
        const preserveServerTts =
          sameTurnWithServerTts &&
          (typeof update.ttsMs !== "number" ||
            update.ttsMs === 0 ||
            update.tts === "SpeechSynth");
        return {
          ...current,
          ...update,
          ...(preserveServerTts ? { ttsMs: current.ttsMs } : {}),
        };
      });
      if (typeof update.ttsMs === "number" && update.ttsTurnId) {
        const ttsMs = Math.max(0, Math.round(update.ttsMs));
        setTranscript((current) => current.map((turn) => {
          if (turn.id !== update.ttsTurnId || !turn.telemetry) return turn;
          const previous = turn.telemetry;
          if (previous.metrics.ttsMs > 0) return turn;
          const totalWithoutTts = previous.metrics.totalReplyMs - previous.metrics.ttsMs;
          const nextTotal = totalWithoutTts + ttsMs;
          const nextNetworkMs = Math.max(
            0,
            nextTotal -
              (previous.metrics.sttMs +
                previous.metrics.ragMs +
                previous.metrics.llmMs +
                ttsMs)
          );
          return {
            ...turn,
            telemetry: {
              ...previous,
              metrics: {
                ...previous.metrics,
                ttsMs,
                networkMs: nextNetworkMs,
                totalReplyMs: nextTotal,
              },
            },
          };
        }));
      }
    },
    []
  );

  useEffect(() => {
    updateDiagnosticAudio({
      stt:
        inputMode === "text"
          ? "Text"
          : typeof window !== "undefined"
            ? getPreferredSpeechInput(window)
            : "Audio",
    });
  }, [inputMode, updateDiagnosticAudio]);

  const requestWithDiagnostics = useCallback(
    async (endpoint: DiagnosticEndpoint, options: RequestInit) => {
      const startedAt = performance.now();
      try {
        const response = await fetch(endpoint, { ...options, cache: "no-store" });
        setDiagnosticNetwork((current) =>
          appendDiagnosticTrace(current, {
            endpoint,
            status: response.status,
            latencyMs: Math.round(performance.now() - startedAt),
            fallback: response.ok ? "Pending" : "Unknown",
          })
        );
        return response;
      } catch (error) {
        setDiagnosticNetwork((current) =>
          recordDiagnosticError(
            appendDiagnosticTrace(current, {
              endpoint,
              status: null,
              latencyMs: Math.round(performance.now() - startedAt),
              fallback: "Not used",
            }),
            null
          )
        );
        throw error;
      }
    },
    []
  );

  const recordFallbackStatus = (fallbackUsed: boolean) => {
    setDiagnosticNetwork((current) =>
      updateDiagnosticFallback(current, fallbackUsed ? "Used" : "Not used")
    );
  };

  const stopSessionAudio = () => {
    voiceAudio.stop();
    setDiagnosticAudio((current) => ({
      ...current,
      tts: "Idle",
      audioContext: voiceAudio.getAudioContextState(),
      ttsError: null,
    }));
  };

  // Live session timer ticks ONLY during active roleplay (pauses cleanly in View 3)
  useEffect(() => {
    if (screen !== "roleplay") return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const resetSession = (
    nextResident: ActiveResidentId = residentId,
    options?: { clearSavedActive?: boolean }
  ) => {
    if (options?.clearSavedActive !== false) {
      clearActiveSession();
    }
    voiceAudio.clearSessionCache();
    const fresh = createInitialState(nextResident);
    setTranscript(fresh.transcript);
    setSessionId(null);
    setSessionToken(null);
    setEvaluator(fresh.evaluator);
    setTrustHistory([
      {
        turn: 0,
        trustScore: RESIDENTS[nextResident].initialTrust,
        mood: RESIDENTS[nextResident].initialMoodLabel,
        impactReason: "Session opening baseline",
      },
    ]);
    setDistressTriggered(false);
    setOpeningLine("");
    setProviderInfo(null);
    setOpeningVoiceStyleCue("");
    setActiveResidentAudio(null);
    setElapsedSeconds(0);
    setDebriefReport(null);
    setDebriefError(null);
    setErrorMessage(null);
    setStartError(null);
    setSafetyPauseContext({ trigger: "student" });
    setIsThinking(false);
    setIsGeneratingDebrief(false);
  };

  const handleSelectResident = (id: ActiveResidentId) => {
    setResidentId(id);
    if (getPriorMemoryFacts(id).length === 0) {
      setVisitMemory("fresh");
    }
    resetSession(id, { clearSavedActive: false });
  };

  const handleStartSession = async () => {
    if (isStartingSession) return;
    resetSession(residentId);
    setIsStartingSession(true);
    setStartError(null);

    try {
      const res = await requestWithDiagnostics("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          residentId,
          studentRole,
          accentLocale: speechLocale,
          skipTts: false,
          priorMemoryFacts:
            visitMemory === "continue" ? getPriorMemoryFacts(residentId) : [],
        }),
      });

      const data = (await res.json()) as {
        sessionId?: string;
        sessionToken?: string;
        openingLine?: string;
        trustScore?: number;
        mood?: MargaretMood;
        moodLevel?: MoodLevel;
        moodLabel?: string;
        voiceStyleCue?: string;
        resolvedVoiceId?: string;
        voiceGender?: "female" | "male";
        audioBase64?: string | null;
        audioMimeType?: string | null;
        ttsFallbackReason?: string | null;
        metrics?: { ttsMs?: number };
        usage?: UsageMetrics;
        provider?: string;
        model?: string;
        fallbackUsed?: boolean;
        transcript?: unknown;
        trustHistory?: unknown;
        memoryFacts?: MemoryFact[];
        turnCount?: number;
        elapsedSeconds?: number;
        distressTriggered?: boolean;
        error?: string;
      };
      if (typeof data.fallbackUsed === "boolean") {
        recordFallbackStatus(data.fallbackUsed);
      }

      if (!res.ok) {
        setDiagnosticNetwork((current) =>
          recordDiagnosticError(current, res.status, data?.error)
        );
        throw new Error(
          data?.error || "Unable to prepare the resident session right now."
        );
      }

      const startLine = String(data.openingLine || "").trim();
      if (!startLine) {
        throw new Error("The resident opening could not be generated. Please try again.");
      }
      setSessionId(String(data.sessionId));
      if (!data.sessionToken) throw new Error("The server did not return a verified session token.");
      setSessionToken(data.sessionToken);
      const startTrust = clampTrust(Number(data.trustScore ?? 4));
      const moodDisplay = getMoodFromTrust(residentId, startTrust);
      const moodLevel =
        data.moodLevel === 1 ||
        data.moodLevel === 2 ||
        data.moodLevel === 3 ||
        data.moodLevel === 4
          ? data.moodLevel
          : moodDisplay.level;
      const usage = data.usage;
      const openingAudioId = `opening-${Date.now()}`;
      const openingVoiceGender: "female" | "male" =
        data.voiceGender === "male" || data.voiceGender === "female"
          ? data.voiceGender
          : residentId === "arthur"
          ? "male"
          : "female";
      const openingVoiceId =
        typeof data.resolvedVoiceId === "string" && data.resolvedVoiceId
          ? data.resolvedVoiceId
          : residentId === "arthur"
          ? "daniel"
          : "diana";
      const openingTtsMs =
        typeof data.metrics?.ttsMs === "number"
          ? Math.max(0, Math.round(data.metrics.ttsMs))
          : 0;
      voiceAudio.cacheTurnAudio(
        openingAudioId,
        data.audioBase64 ?? null,
        data.audioMimeType ?? null
      );

      setOpeningLine(startLine);
      setOpeningVoiceStyleCue(String(data.voiceStyleCue || ""));
      setProviderInfo(
        data.provider && data.model
          ? { provider: data.provider, model: data.model }
          : null
      );
      setEvaluator((prev) => ({
        ...prev,
        trust: startTrust,
        moodLevel,
        moodLabel: String(data.moodLabel || moodDisplay.label),
        margaretMood: restoredMoodKey(
          startTrust,
          data.distressTriggered === true,
          data.mood
        ),
        memoryFacts: Array.isArray(data.memoryFacts) ? data.memoryFacts : [],
        turnCount: Number(data.turnCount ?? 0),
        sessionTokens: usage?.totalTokens ?? 0,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        estimatedCostUsd: usage?.estimatedCostUsd ?? null,
      }));
      setTrustHistory([
        ...restoreTrustHistory(data.trustHistory, residentId),
      ]);
      setTranscript(restoreSessionTurns(data.transcript, residentId));
      setElapsedSeconds(Number(data.elapsedSeconds ?? 0));
      setDistressTriggered(data.distressTriggered === true);
      updateDiagnosticAudio({
        voiceGender: openingVoiceGender,
        ttsTurnId: openingAudioId,
        ...(openingTtsMs > 0 ? { ttsMs: openingTtsMs } : {}),
      });
      setActiveResidentAudio({
        id: openingAudioId,
        text: startLine,
        moodLevel,
        audioBase64: data.audioBase64 ?? null,
        audioMimeType: data.audioMimeType ?? null,
        voiceStyleCue: data.voiceStyleCue,
        ttsFallbackReason: data.ttsFallbackReason,
        resolvedVoiceId: openingVoiceId,
        voiceGender: openingVoiceGender,
      });
      setScreen("roleplay");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to connect to the simulation server. Please try again.";
      setDiagnosticNetwork((current) =>
        recordDiagnosticError(current, current.httpStatus, msg)
      );
      setStartError(msg);
    } finally {
      setIsStartingSession(false);
    }
  };

  useEffect(() => {
    if (queryInit.autostart && !autostartDoneRef.current) {
      autostartDoneRef.current = true;
      void handleStartSession();
    }
  }, [queryInit.autostart]);

  const handlePracticeAgain = () => {
    stopSessionAudio();
    resetSession(residentId);
    setScreen("brief");
  };

  const handleResumeLocalSession = () => {
    const saved = unfinishedSession;
    if (!saved) return;
    const restoredTranscript = restoreSessionTurns(saved.transcript, saved.residentId);
    const restoredTrustHistory = restoreTrustHistory(saved.trustHistory, saved.residentId);
    const mood = getMoodFromTrust(saved.residentId, saved.trustScore);
    const studentTurns = restoredTranscript.filter((t) => t.speaker === "student");
    const lastStudentTurn = studentTurns.at(-1);
    const lastHistoryEntry = restoredTrustHistory.at(-1);
    const voiceGender: "female" | "male" =
      saved.residentId === "arthur" ? "male" : "female";

    setResidentId(saved.residentId);
    setStudentRole(saved.studentRole);
    setSpeechLocale(saved.accentLocale);
    setSessionId(saved.sessionId);
    setSessionToken(saved.sessionToken);
    setOpeningLine(saved.openingLine);
    setTranscript(restoredTranscript);
    setTrustHistory(restoredTrustHistory);
    updateDiagnosticAudio({ voiceGender });
    setEvaluator((prev) => ({
      ...prev,
      trust: saved.trustScore,
      lastDelta: lastStudentTurn?.trustDelta ?? 0,
      lastImpact:
        lastHistoryEntry?.impactReason ||
        lastStudentTurn?.turningPointLabel ||
        prev.lastImpact,
      moodLevel: mood.level,
      moodLabel: mood.label,
      margaretMood: restoredMoodKey(
        saved.trustScore,
        saved.distressTriggered,
        undefined
      ),
      memoryFacts: saved.memoryFacts,
      safetyStatus: saved.distressTriggered ? "Check-In" : "Clear",
      safetyNote: saved.distressTriggered
        ? "Paused for student wellbeing check-in"
        : prev.safetyNote,
      turnCount: studentTurns.length,
    }));
    setElapsedSeconds(saved.elapsedSeconds);
    setDistressTriggered(saved.distressTriggered);
    setErrorMessage(null);
    setStartError(null);
    setActiveResidentAudio(null);
    setScreen("roleplay");
  };

  const handleOpenSavedRun = (run: SavedDebriefRun) => {
    const restoredTranscript = restoreSessionTurns(run.transcript, run.residentId);
    const mood = getMoodFromTrust(run.residentId, run.finalTrust);
    const studentTurns = restoredTranscript.filter((t) => t.speaker === "student");
    const lastSeconds = restoredTranscript.at(-1)?.seconds ?? 0;
    const hadPause = restoredTranscript.some((turn) => turn.isFacilitator);

    stopSessionAudio();
    setResidentId(run.residentId);
    setSessionId(null);
    setSessionToken(null);
    setTranscript(restoredTranscript);
    setTrustHistory(restoreTrustHistory(undefined, run.residentId));
    setElapsedSeconds(lastSeconds);
    setDistressTriggered(hadPause);
    setEvaluator((prev) => ({
      ...prev,
      trust: clampTrust(run.finalTrust),
      moodLevel: mood.level,
      moodLabel: run.moodLabel || mood.label,
      margaretMood: restoredMoodKey(run.finalTrust, hadPause, undefined),
      memoryFacts: Array.isArray(run.memoryFacts) ? run.memoryFacts : [],
      safetyStatus: hadPause ? "Check-In" : "Clear",
      safetyNote: hadPause
        ? "Paused for student wellbeing check-in"
        : "Safety check completed for this session.",
      turnCount: studentTurns.length,
    }));
    setDebriefError(null);
    setIsGeneratingDebrief(false);
    setDebriefReport(run.feedback ?? null);
    setScreen("debrief");
  };

  const handleEnterSafetyPause = (
    trigger: SafetyPauseContext["trigger"] = "student",
    reason?: string,
    facilitatorMessage?: string,
    audioBase64?: string | null,
    audioMimeType?: string | null,
    turnId?: string
  ) => {
    stopSessionAudio();
    if (trigger === "student") cancelTurn();
    setActiveResidentAudio(null);
    setErrorMessage(null);
    setSafetyPauseContext({
      trigger,
      reason,
      facilitatorMessage,
      audioBase64: audioBase64 ?? null,
      audioMimeType: audioMimeType ?? null,
      turnId,
    });
    setScreen("safety-pause");
  };

  const handleResumeFromSafetyPause = () => {
    setEvaluator(prev => {
      const mood = getMoodFromTrust(residentId, prev.trust);
      return {...prev, moodLevel:mood.level, moodLabel:mood.label,
        margaretMood: (["defensive","hesitant","cautiously_open","reassured"] as const)[mood.level-1]};
    });
    stopSessionAudio();
    setErrorMessage(null);
    setScreen("roleplay");
  };

  const handleSendTurn = async (payload: TurnPayload) => {
    if (isThinking || isGeneratingDebrief) return;
    if (evaluator.turnCount >= 20) {
      setErrorMessage("20 turns completed. End the session for feedback.");
      return;
    }

    const typedText = payload.fallbackText?.trim();
    const hasAudio = Boolean(payload.audioBase64 && payload.mimeType);
    if (!hasAudio && !typedText) return;
    if (!sessionId || !sessionToken) {
      setErrorMessage("Your practice session is not available. Return to the brief and start again.");
      return;
    }

    setErrorMessage(null);
    const nowSeconds = elapsedSeconds;
    const optimisticStudentId = `student-${Date.now()}`;
    const requestId = crypto.randomUUID();

    if (typedText) {
      const optimisticTurn: TranscriptTurn = {
        id: optimisticStudentId,
        speaker: "student",
        text: typedText,
        timestamp: formatClock(nowSeconds),
        seconds: nowSeconds,
        trust: evaluator.trust,
        moodLevel: evaluator.moodLevel,
        ...(payload.studentAudioId ? { studentAudioId: payload.studentAudioId } : {}),
      };
      setTranscript((prev) => [...prev, optimisticTurn]);
    }

    setIsThinking(true);
    const controller = new AbortController();
    pendingTurn.current = controller;
    const requestStartedAt = performance.now();

    try {
      const res = await requestWithDiagnostics("/api/turn", {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          sessionToken,
          residentId,
          studentRole,
          accentLocale: speechLocale,
          history: transcript.filter((turn) => !turn.isFacilitator).slice(-16).map((turn) => ({ speaker: turn.speaker, text: turn.text, trust: turn.trust })),
          trustScore: evaluator.trust,
          memoryFacts: evaluator.memoryFacts,
          distressTriggered,
          requestId,
          elapsedSeconds: nowSeconds,
          audioBase64: payload.audioBase64,
          mimeType: payload.mimeType,
          fallbackText: typedText,
          clientSttMs: payload.sttMs,
          speechMetrics: payload.speechMetrics,
        }),
      });

      const data = await res.json();
      const requestLatencyMs = Math.round(performance.now() - requestStartedAt);
      if (controller.signal.aborted) return;
      if (typeof data.fallbackUsed === "boolean") {
        recordFallbackStatus(data.fallbackUsed);
      }
      if (!res.ok) {
        setDiagnosticNetwork((current) =>
          recordDiagnosticError(current, res.status, data?.error)
        );
        throw new Error(data?.error || "Unable to get resident response.");
      }
      if (typeof data.sessionToken !== "string") throw new Error("The verified session state was not returned.");
      setSessionToken(data.sessionToken);

      const delta = Math.max(
        -3,
        Math.min(2, Math.round(Number(data.trust_delta ?? 0)))
      );
      const newTrust = clampTrust(
        Number(data.newTrust ?? evaluator.trust + delta)
      );
      const moodDisplay = getMoodFromTrust(residentId, newTrust);
      const newMoodLevel: MoodLevel =
        data.moodLevel === 1 ||
        data.moodLevel === 2 ||
        data.moodLevel === 3 ||
        data.moodLevel === 4
          ? data.moodLevel
          : moodDisplay.level;
      const newMoodLabel = String(data.moodLabel || moodDisplay.label);

      const mergedFacts: MemoryFact[] = Array.isArray(data.memoryFacts)
        ? data.memoryFacts.slice(-12)
        : evaluator.memoryFacts;

      const responseSeconds = nowSeconds;
      const finalStudentText = String(data.student_transcript || typedText || "").trim();
      const studentTurn: TranscriptTurn | null = finalStudentText
        ? {
            id: optimisticStudentId,
            speaker: "student",
            text: finalStudentText,
            timestamp: formatClock(nowSeconds),
            seconds: nowSeconds,
            trust: newTrust,
            moodLevel: newMoodLevel,
            trustDelta: delta,
            isTurningPoint: Math.abs(delta) >= 2,
            turningPointLabel:
              Math.abs(delta) >= 2 ? String(data.impact_reason || "") : undefined,
            ...(payload.studentAudioId ? { studentAudioId: payload.studentAudioId } : {}),
          }
        : null;

      const recalledLabel = data.recalled_memory
        ? String(data.recalled_memory).trim()
        : null;
      const spokenReply = String(data.spoken_reply || "").trim();
      const residentTurnId = `resident-${Date.now() + 1}`;
      const rawMetrics = data.metrics && typeof data.metrics === "object"
        ? data.metrics as Record<string, unknown>
        : {};
      const toMetric = (name: string) => Math.max(0, Math.round(Number(rawMetrics[name]) || 0));
      const policyClauses = Array.isArray(data.policyClauses)
        ? data.policyClauses.flatMap((clause: unknown) => {
            if (!clause || typeof clause !== "object") return [];
            const item = clause as Record<string, unknown>;
            return typeof item.id === "string" && typeof item.title === "string"
              ? [{ id: item.id, title: item.title }]
              : [];
          })
        : [];
      const sttMs = toMetric("sttMs");
      const ragMs = toMetric("ragMs");
      const llmMs = toMetric("llmMs");
      const ttsMs = toMetric("ttsMs");
      const totalReplyMs = Math.max(
        toMetric("totalReplyMs"),
        requestLatencyMs + Math.max(0, Math.round(Number(payload.sttMs) || 0))
      );
      const networkMs = Math.max(0, totalReplyMs - (sttMs + ragMs + llmMs + ttsMs));
      const turnTelemetry: TurnTelemetry = {
        metrics: {
          sttMs,
          ragMs,
          llmMs,
          ttsMs,
          networkMs,
          totalReplyMs,
        },
        provider: typeof data.provider === "string" ? data.provider : "Unknown",
        model: typeof data.model === "string" ? data.model : "Unknown",
        fallbackUsed: data.fallbackUsed === true,
        policyClauses,
      };

      const isDistressTriggered = data.student_distress_detected === true;

      const residentTurn: TranscriptTurn = {
        id: residentTurnId,
        speaker: "resident",
        text: spokenReply,
        timestamp: formatClock(responseSeconds),
        seconds: responseSeconds,
        trust: newTrust,
        moodLevel: newMoodLevel,
        isMemoryCheck: Boolean(recalledLabel),
        memoryCheckLabel: recalledLabel || undefined,
        voiceStyleCue: data.voice_style_cue
          ? String(data.voice_style_cue)
          : undefined,
        isFacilitator: isDistressTriggered,
        telemetry: turnTelemetry,
      };

      setTranscript((prev) => {
        const withStudent = studentTurn
          ? prev.some((t) => t.id === optimisticStudentId)
            ? prev.map((t) => (t.id === optimisticStudentId ? studentTurn : t))
            : [...prev, studentTurn]
          : prev.filter((t) => t.id !== optimisticStudentId);
        return [...withStudent, residentTurn];
      });
      if (typeof data.provider === "string" && typeof data.model === "string") {
        setProviderInfo({ provider: data.provider, model: data.model });
      }

      const turnUsage = (data.usage ?? {}) as Partial<UsageMetrics>;
      const nextSessionTokens =
        evaluator.sessionTokens + (Number(turnUsage.totalTokens) || 0);
      const nextInputTokens =
        evaluator.inputTokens + (Number(turnUsage.inputTokens) || 0);
      const nextOutputTokens =
        evaluator.outputTokens + (Number(turnUsage.outputTokens) || 0);
      const nextEstimatedCost =
        evaluator.estimatedCostUsd === null || turnUsage.estimatedCostUsd == null
          ? null
          : Number((evaluator.estimatedCostUsd + turnUsage.estimatedCostUsd).toFixed(6));

      const nextSafetyStatus: "Clear" | "Check-In" = isDistressTriggered
        ? "Check-In"
        : "Clear";
      const nextTurnCount = Math.max(
        evaluator.turnCount + 1,
        Number(data.turnCount ?? 0)
      );

      voiceAudio.cacheTurnAudio(
        residentTurnId,
        data.audioBase64 ?? null,
        data.audioMimeType ?? null
      );

      setTrustHistory(restoreTrustHistory(data.trustHistory, residentId));

      if (isDistressTriggered) {
        setDistressTriggered(true);
      }

      const resolvedVoiceGender: "female" | "male" =
        data.voiceGender === "male" || data.voiceGender === "female"
          ? data.voiceGender
          : isDistressTriggered
          ? "female"
          : residentId === "arthur"
          ? "male"
          : "female";
      const resolvedVoiceId =
        typeof data.resolvedVoiceId === "string" && data.resolvedVoiceId
          ? data.resolvedVoiceId
          : isDistressTriggered
          ? "autumn"
          : residentId === "arthur"
          ? "daniel"
          : "diana";

      updateDiagnosticAudio({
        voiceGender: resolvedVoiceGender,
        ttsTurnId: residentTurnId,
        ...(ttsMs > 0 ? { ttsMs } : {}),
      });

      setEvaluator({
        trust: newTrust,
        lastDelta: delta,
        lastImpact: String(data.impact_reason),
        moodLevel: newMoodLevel,
        moodLabel: newMoodLabel,
        margaretMood: restoredMoodKey(
          newTrust,
          isDistressTriggered,
          data.margaret_mood
        ),
        detectedTone: formatToneLabel(data.tone_assessment),
        toneNote: buildToneNote(payload, finalStudentText),
        memoryFacts: mergedFacts,
        recalledToast: recalledLabel,
        safetyStatus: nextSafetyStatus,
        safetyNote: isDistressTriggered
          ? "Paused for student wellbeing check-in"
          : "Safety check completed for this turn.",
        turnCount: nextTurnCount,
        sessionTokens: nextSessionTokens,
        inputTokens: nextInputTokens,
        outputTokens: nextOutputTokens,
        estimatedCostUsd: nextEstimatedCost,
      });

      if (isDistressTriggered) {
        handleEnterSafetyPause(
          "safety-check",
          String(data.impact_reason),
          spokenReply,
          data.audioBase64 ?? null,
          data.audioMimeType ?? null,
          residentTurnId
        );
      } else {
        setActiveResidentAudio({
          id: residentTurnId,
          text: spokenReply,
          moodLevel: newMoodLevel,
          audioBase64: data.audioBase64 ?? null,
          audioMimeType: data.audioMimeType ?? null,
          voiceStyleCue: data.voice_style_cue,
          ttsFallbackReason: typeof data.ttsFallbackReason === "string" ? data.ttsFallbackReason : null,
          resolvedVoiceId,
          voiceGender: resolvedVoiceGender,
        });
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setTranscript(prev => prev.filter(t => t.id !== optimisticStudentId));
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "Connection paused while reaching the simulation server. Please try again.";
      setDiagnosticNetwork((current) =>
        recordDiagnosticError(current, current.httpStatus, msg)
      );
      setErrorMessage(msg);
      if (typedText) {
        setTranscript((prev) =>
          prev.filter((t) => t.id !== optimisticStudentId)
        );
      }
    } finally {
      if (pendingTurn.current === controller) cancelTurn();
    }
  };

  const handleEndSession = async () => {
    if (isGeneratingDebrief) return;
    const dialogue = transcript.filter((t, i) => !t.isFacilitator && !transcript[i+1]?.isFacilitator);
    const hasStudentTurn = dialogue.some((t) => t.speaker === "student");
    if (!sessionId || !sessionToken) {
      setDebriefError("This practice is no longer active. Start a new practice to continue.");
      return;
    }

    stopSessionAudio();
    setErrorMessage(null);
    setDebriefError(null);

    if (!hasStudentTurn) {
      setDebriefReport(null);
      setDebriefError(null);
      setIsGeneratingDebrief(false);
      try {
        const response = await requestWithDiagnostics("/api/session/finish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, sessionToken }),
        });
        if (!response.ok) {
          const data = await response.json();
          throw new Error(data.error || "Could not save the completed practice.");
        }
        setSessionId(null);
        setSessionToken(null);
        clearActiveSession();
      } catch (error) {
        setDebriefError(error instanceof Error ? error.message : "Could not save the completed practice.");
      }
      setScreen("debrief");
      return;
    }

    // Move immediately into View 4 with calm editorial skeleton shimmer while generating debrief
    setDebriefReport(null);
    setIsGeneratingDebrief(true);
    setScreen("debrief");

    try {
      const res = await requestWithDiagnostics("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, sessionToken, history: transcript.filter((turn) => !turn.isFacilitator).slice(-16).map((turn) => ({ speaker: turn.speaker, text: turn.text, trust: turn.trust })) }),
      });

      const data = await res.json();
      if (typeof data.fallbackUsed === "boolean") {
        recordFallbackStatus(data.fallbackUsed);
      }
      if (!res.ok) {
        setDiagnosticNetwork((current) =>
          recordDiagnosticError(current, res.status, data?.error)
        );
        throw new Error(
          data?.error || "Could not generate debrief feedback right now."
        );
      }

      if (data.usage) {
        const fbUsage = data.usage as Partial<UsageMetrics>;
        setEvaluator((prev) => ({
          ...prev,
          sessionTokens:
            prev.sessionTokens + (Number(fbUsage.totalTokens) || 0),
          inputTokens: prev.inputTokens + (Number(fbUsage.inputTokens) || 0),
          outputTokens:
            prev.outputTokens + (Number(fbUsage.outputTokens) || 0),
          estimatedCostUsd:
            prev.estimatedCostUsd === null || fbUsage.estimatedCostUsd == null
              ? null
              : Number((prev.estimatedCostUsd + fbUsage.estimatedCostUsd).toFixed(6)),
        }));
      }
      if (typeof data.provider === "string" && typeof data.model === "string") {
        setProviderInfo({ provider: data.provider, model: data.model });
      }

      const report = data as DebriefReportData;
      setDebriefReport(report);
      saveCompletedRun({
        id: sessionId,
        completedAt: new Date().toISOString(),
        residentId,
        finalTrust: evaluator.trust,
        moodLabel: evaluator.moodLabel,
        memoryFacts: evaluator.memoryFacts,
        summaryHeadline: data.summary_headline ?? "Practice conversation",
        keyTakeaway: data.key_takeaway ?? "",
        transcript,
        feedback: report,
      });
      setSessionId(null);
      setSessionToken(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to generate debrief report. Please try again.";
      setDiagnosticNetwork((current) =>
        recordDiagnosticError(current, current.httpStatus, msg)
      );
      setDebriefError(msg);
    } finally {
      setIsGeneratingDebrief(false);
    }
  };

  return (
    <>
      {screen === "brief" && (
        <ScenarioBrief
          residentId={residentId}
          studentRole={studentRole}
          speechLocale={speechLocale}
          useTextFallback={inputMode === "text"}
          isStartingSession={isStartingSession}
          startError={startError}
          onDismissStartError={() => setStartError(null)}
          onToggleTextFallback={() =>
            setInputMode((prev) => (prev === "text" ? "voice" : "text"))
          }
          onChangeStudentRole={setStudentRole}
          onChangeSpeechLocale={setSpeechLocale}
          onOpenLibrary={() => setLibraryOpen(true)}
          onOpenHowItWorks={() => setHowItWorksOpen(true)}
          onOpenPortraitStudy={() => setPortraitStudyOpen(true)}
          onStartSession={() => void handleStartSession()}
          unfinishedSession={
            unfinishedSession &&
            Array.isArray(unfinishedSession.transcript) &&
            unfinishedSession.transcript.some((turn) => turn.speaker === "student")
              ? {
                  residentId: unfinishedSession.residentId,
                  turns: unfinishedSession.transcript.filter(
                    (turn) => turn.speaker === "student"
                  ).length,
                  moodLabel: getMoodFromTrust(
                    unfinishedSession.residentId,
                    unfinishedSession.trustScore
                  ).label,
                }
              : null
          }
          onResumeSession={handleResumeLocalSession}
          onStartFresh={() => {
            clearActiveSession();
            setVisitMemory("fresh");
          }}
          visitMemory={visitMemory}
          onVisitMemoryChange={setVisitMemory}
          priorMemoryFacts={getPriorMemoryFacts(residentId)}
          pastRuns={getRunsForResident(residentId)}
          localRunCount={getRunsForResident(residentId).length}
          onOpenSavedRun={handleOpenSavedRun}
          onClearLocalData={clearAllLocalData}
        />
      )}

      {screen === "roleplay" && (
        <LiveRoleplayStudio
          residentId={residentId}
          studentRole={studentRole}
          speechLocale={speechLocale}
          ttsEngine={ttsEngine}
          elapsedSeconds={elapsedSeconds}
          openingLine={openingLine}
          openingVoiceStyleCue={openingVoiceStyleCue}
          activeResidentAudio={activeResidentAudio}
          providerInfo={providerInfo}
          transcript={transcript}
          evaluator={evaluator}
          isThinking={isThinking}
          isGeneratingDebrief={isGeneratingDebrief}
          inputMode={inputMode}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onDismissRecalledToast={() =>
            setEvaluator((prev) =>
              prev.recalledToast ? { ...prev, recalledToast: null } : prev
            )
          }
          onChangeInputMode={setInputMode}
          onSendTurn={(payload) => void handleSendTurn(payload)}
          onDiagnosticAudioChange={updateDiagnosticAudio}
          onOpenSafetyPause={() => handleEnterSafetyPause("student")}
          onEndSession={() => void handleEndSession()}
          onBackToBrief={() => {
            cancelTurn();
            stopSessionAudio();
            setScreen("brief");
          }}
        />
      )}

      {screen === "safety-pause" && (
        <SafetyPauseOverlay
          residentId={residentId}
          elapsedSeconds={elapsedSeconds}
          pauseContext={safetyPauseContext}
          speechLocale={speechLocale}
          onDiagnosticAudioChange={updateDiagnosticAudio}
          isGeneratingDebrief={isGeneratingDebrief}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onResumeSession={handleResumeFromSafetyPause}
          onExitToSummary={() => void handleEndSession()}
        />
      )}

      {screen === "debrief" && (
        <DebriefReport
          residentId={residentId}
          durationSeconds={elapsedSeconds}
          transcript={transcript}
          report={debriefReport}
          isLoading={isGeneratingDebrief}
          errorMessage={debriefError}
          onRetry={() => void handleEndSession()}
          onViewTranscript={() => setScreen("review")}
          onPracticeAgain={handlePracticeAgain}
        />
      )}

      {screen === "review" && (
        <FullConversationReview
          residentId={residentId}
          durationSeconds={elapsedSeconds}
          transcript={transcript}
          memoryFacts={evaluator.memoryFacts}
          finalTrust={evaluator.trust}
          safetyStatus={evaluator.safetyStatus}
          speechLocale={speechLocale}
          studentRole={studentRole}
          onBackToDebrief={() => setScreen("debrief")}
          onPracticeAgain={handlePracticeAgain}
        />
      )}

      <ResidentLibraryModal
        open={libraryOpen}
        activeResidentId={residentId}
        onSelectResident={handleSelectResident}
        onClose={() => setLibraryOpen(false)}
        onOpenPortraitStudy={() => setPortraitStudyOpen(true)}
      />

      <PortraitStudyModal
        open={portraitStudyOpen}
        onClose={() => setPortraitStudyOpen(false)}
      />

      <HowItWorksModal
        open={howItWorksOpen}
        onClose={() => setHowItWorksOpen(false)}
      />
      {debugVisible && (
        <DiagnosticOverlay
          providerInfo={providerInfo}
          network={diagnosticNetwork}
          audio={diagnosticAudio}
          turn={evaluator.turnCount}
          trust={evaluator.trust}
          mood={evaluator.moodLabel}
          distressFlag={distressTriggered}
          memoryCount={evaluator.memoryFacts.length}
          telemetry={[...transcript].reverse().find((turn) => turn.telemetry)?.telemetry ?? null}
        />
      )}
    </>
  );
}
