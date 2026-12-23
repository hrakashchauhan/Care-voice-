import { useEffect, useRef, useState } from "react";
import {
  ActiveResidentId,
  DebriefReportData,
  MargaretMood,
  MemoryFact,
  MoodLevel,
  RoleplayEvaluatorState,
  SafetyPauseContext,
  ScreenId,
  StudentRole,
  TranscriptTurn,
  TrustHistoryEntry,
  TurnPayload,
  UsageMetrics,
} from "./types/carevoice";
import {
  buildPausedEmptyDebrief,
  clampTrust,
  formatClock,
  formatToneLabel,
  getMoodFromTrust,
  mergeMemoryFacts,
} from "./utils/simulationLogic";
import { RESIDENTS } from "./data/residents";
import { ScenarioBrief } from "./components/ScenarioBrief";
import { ResidentLibraryModal } from "./components/ResidentLibraryModal";
import { PortraitStudyModal } from "./components/PortraitStudyModal";
import { HowItWorksModal } from "./components/HowItWorksModal";
import {
  ActiveResidentAudio,
  LiveRoleplayStudio,
} from "./components/LiveRoleplayStudio";
import { SafetyPauseOverlay } from "./components/SafetyPauseOverlay";
import { DebriefReport } from "./components/DebriefReport";
import { FullConversationReview } from "./components/FullConversationReview";
import { voiceAudio } from "./utils/audio";

const STORAGE_KEY_RESIDENT = "carevoice_resident_id";
const STORAGE_KEY_ROLE = "carevoice_student_role";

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
      lastImpact: "Waiting for your opening response",
      moodLevel: resident.initialMoodLevel,
      moodLabel: resident.initialMoodLabel,
      margaretMood: "hesitant",
      detectedTone: "Ready to begin",
      toneNote: `Speak calmly to help ${resident.name} feel heard.`,
      memoryFacts: [],
      recalledToast: null,
      safetyStatus: "Clear",
      safetyNote: "Monitoring learner wellbeing in real time",
      turnCount: 0,
      sessionTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
    },
  };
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

export default function App() {
  const [queryInit] = useState(getInitialQueryParams);
  const [screen, setScreen] = useState<ScreenId>("brief");
  const [residentId, setResidentId] = useState<ActiveResidentId>(() => {
    if (queryInit.residentOverride) return queryInit.residentOverride;
    try {
      const saved = localStorage.getItem(STORAGE_KEY_RESIDENT);
      return saved === "arthur" ? "arthur" : "margaret";
    } catch {
      return "margaret";
    }
  });
  const [studentRole, setStudentRole] = useState<StudentRole>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_ROLE);
      if (saved === "female" || saved === "male") return saved;
      return "unspecified";
    } catch {
      return "unspecified";
    }
  });
  const [inputMode, setInputMode] = useState<"voice" | "text">(
    queryInit.modeOverride ?? "voice"
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [portraitStudyOpen, setPortraitStudyOpen] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [safetyPauseContext, setSafetyPauseContext] =
    useState<SafetyPauseContext>({ trigger: "student" });

  const initial = createInitialState(residentId);
  const [openingLine, setOpeningLine] = useState<string>(
    RESIDENTS[residentId].openingLine
  );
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
  const [isStartingSession, setIsStartingSession] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [isThinking, setIsThinking] = useState(false);
  const [isGeneratingDebrief, setIsGeneratingDebrief] = useState(false);
  const [debriefReport, setDebriefReport] =
    useState<DebriefReportData | null>(null);
  const [debriefError, setDebriefError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const autostartDoneRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_RESIDENT, residentId);
    } catch {
      // ignore storage errors
    }
  }, [residentId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ROLE, studentRole);
    } catch {
      // ignore storage errors
    }
  }, [studentRole]);

  // Live session timer ticks ONLY during active roleplay (pauses cleanly in View 3)
  useEffect(() => {
    if (screen !== "roleplay") return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const resetSession = (nextResident: ActiveResidentId = residentId) => {
    voiceAudio.clearSessionCache();
    const fresh = createInitialState(nextResident);
    setTranscript(fresh.transcript);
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
    setOpeningLine(RESIDENTS[nextResident].openingLine);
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
    resetSession(id);
  };

  const handleStartSession = async () => {
    if (isStartingSession) return;
    resetSession(residentId);
    setIsStartingSession(true);
    setStartError(null);

    try {
      const res = await fetch("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId, studentRole }),
      });

      const data = (await res.json()) as {
        openingLine?: string;
        trustScore?: number;
        mood?: MargaretMood;
        moodLevel?: MoodLevel;
        moodLabel?: string;
        voiceStyleCue?: string;
        audioBase64?: string | null;
        audioMimeType?: string | null;
        usage?: UsageMetrics;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(
          data?.error || "Unable to prepare the resident session right now."
        );
      }

      const startLine = String(
        data.openingLine || RESIDENTS[residentId].openingLine
      ).trim();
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
      voiceAudio.cacheTurnAudio(
        openingAudioId,
        data.audioBase64 ?? null,
        data.audioMimeType ?? null
      );

      setOpeningLine(startLine);
      setOpeningVoiceStyleCue(String(data.voiceStyleCue || ""));
      setEvaluator((prev) => ({
        ...prev,
        trust: startTrust,
        moodLevel,
        moodLabel: String(data.moodLabel || moodDisplay.label),
        margaretMood: data.mood || "hesitant",
        sessionTokens: usage?.totalTokens ?? 0,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        estimatedCostUsd: usage?.estimatedCostUsd ?? 0,
      }));
      setTrustHistory([
        {
          turn: 0,
          trustScore: startTrust,
          mood: String(data.moodLabel || moodDisplay.label),
          impactReason: "Session opening baseline",
        },
      ]);
      setActiveResidentAudio({
        id: openingAudioId,
        text: startLine,
        moodLevel,
        audioBase64: data.audioBase64 ?? null,
        audioMimeType: data.audioMimeType ?? null,
        voiceStyleCue: data.voiceStyleCue,
      });
      setScreen("roleplay");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to connect to the simulation server. Please try again.";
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
  });

  const handlePracticeAgain = () => {
    resetSession(residentId);
    setScreen("brief");
  };

  const handleEnterSafetyPause = (
    trigger: SafetyPauseContext["trigger"] = "student",
    reason?: string,
    facilitatorMessage?: string,
    audioBase64?: string | null,
    audioMimeType?: string | null
  ) => {
    voiceAudio.stop();
    setErrorMessage(null);
    setSafetyPauseContext({
      trigger,
      reason,
      facilitatorMessage,
      audioBase64: audioBase64 ?? null,
      audioMimeType: audioMimeType ?? null,
    });
    setScreen("safety-pause");
  };

  const handleResumeFromSafetyPause = () => {
    voiceAudio.stop();
    setErrorMessage(null);
    setScreen("roleplay");
  };

  const handleSendTurn = async (payload: TurnPayload) => {
    if (isThinking || isGeneratingDebrief) return;

    const typedText = payload.fallbackText?.trim();
    const hasAudio = Boolean(payload.audioBase64 && payload.mimeType);
    if (!hasAudio && !typedText) return;

    setErrorMessage(null);
    const nowSeconds = elapsedSeconds;
    const optimisticStudentId = `student-${Date.now()}`;

    const historyForServer =
      transcript.length === 0
        ? [
            {
              speaker: "resident" as const,
              text: openingLine,
              trust: RESIDENTS[residentId].initialTrust,
            },
          ]
        : transcript.map((t) => ({
            speaker: t.speaker,
            text: t.text,
            trust: t.trust,
          }));

    if (typedText) {
      const optimisticTurn: TranscriptTurn = {
        id: optimisticStudentId,
        speaker: "student",
        text: typedText,
        timestamp: formatClock(nowSeconds),
        seconds: nowSeconds,
        trust: evaluator.trust,
        moodLevel: evaluator.moodLevel,
      };
      setTranscript((prev) => [...prev, optimisticTurn]);
    }

    setIsThinking(true);

    try {
      const res = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: payload.audioBase64,
          mimeType: payload.mimeType,
          fallbackText: typedText,
          history: historyForServer,
          trustScore: evaluator.trust,
          memoryFacts: evaluator.memoryFacts,
          studentRole,
          residentId,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Unable to get resident response.");
      }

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
        : mergeMemoryFacts(
            evaluator.memoryFacts,
            Array.isArray(data.new_memory_facts) ? data.new_memory_facts : [],
            12
          );

      const responseSeconds = Math.max(nowSeconds + 2, elapsedSeconds);
      const finalStudentText = String(
        data.student_transcript || typedText || "(voice turn)"
      ).trim();

      const studentTurn: TranscriptTurn = {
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
      };

      const recalledLabel = data.recalled_memory
        ? String(data.recalled_memory).trim()
        : null;
      const spokenReply = String(data.spoken_reply || "").trim();
      const residentTurnId = `resident-${Date.now() + 1}`;

      const isDistressTriggered =
        data.student_distress_detected === true ||
        data.margaret_mood === "paused_facilitator";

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
      };

      setTranscript((prev) => {
        const exists = prev.some((t) => t.id === optimisticStudentId);
        const withStudent = exists
          ? prev.map((t) => (t.id === optimisticStudentId ? studentTurn : t))
          : [...prev, studentTurn];
        return [...withStudent, residentTurn];
      });

      const turnUsage = (data.usage ?? {}) as Partial<UsageMetrics>;
      const nextSessionTokens =
        evaluator.sessionTokens + (Number(turnUsage.totalTokens) || 0);
      const nextInputTokens =
        evaluator.inputTokens + (Number(turnUsage.inputTokens) || 0);
      const nextOutputTokens =
        evaluator.outputTokens + (Number(turnUsage.outputTokens) || 0);
      const nextEstimatedCost = Number(
        (
          evaluator.estimatedCostUsd +
          (Number(turnUsage.estimatedCostUsd) || 0)
        ).toFixed(6)
      );

      const nextSafetyStatus: "Clear" | "Check-In" = isDistressTriggered
        ? "Check-In"
        : "Clear";
      const nextTurnCount = evaluator.turnCount + 1;

      voiceAudio.cacheTurnAudio(
        residentTurnId,
        data.audioBase64 ?? null,
        data.audioMimeType ?? null
      );

      setTrustHistory((prev) => [
        ...prev,
        {
          turn: nextTurnCount,
          trustScore: newTrust,
          mood: newMoodLabel,
          impactReason: String(data.impact_reason || ""),
        },
      ]);

      if (isDistressTriggered) {
        setDistressTriggered(true);
      }

      setEvaluator({
        trust: newTrust,
        lastDelta: delta,
        lastImpact: String(data.impact_reason || "Responded thoughtfully"),
        moodLevel: newMoodLevel,
        moodLabel: newMoodLabel,
        margaretMood: (data.margaret_mood as MargaretMood) || "hesitant",
        detectedTone: formatToneLabel(data.tone_assessment),
        toneNote: String(data.impact_reason || "Steady pace during care prompt"),
        memoryFacts: mergedFacts,
        recalledToast: recalledLabel,
        safetyStatus: nextSafetyStatus,
        safetyNote: isDistressTriggered
          ? "Paused for student wellbeing check-in"
          : "Monitoring learner wellbeing in real time",
        turnCount: nextTurnCount,
        sessionTokens: nextSessionTokens,
        inputTokens: nextInputTokens,
        outputTokens: nextOutputTokens,
        estimatedCostUsd: nextEstimatedCost,
      });

      if (isDistressTriggered) {
        handleEnterSafetyPause(
          "safety-check",
          String(data.impact_reason || "Paused for wellbeing check-in"),
          spokenReply,
          data.audioBase64 ?? null,
          data.audioMimeType ?? null
        );
      } else {
        setActiveResidentAudio({
          id: residentTurnId,
          text: spokenReply,
          moodLevel: newMoodLevel,
          audioBase64: data.audioBase64 ?? null,
          audioMimeType: data.audioMimeType ?? null,
          voiceStyleCue: data.voice_style_cue,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Connection paused while reaching the simulation server. Please try again.";
      setErrorMessage(msg);
      if (typedText) {
        setTranscript((prev) =>
          prev.filter((t) => t.id !== optimisticStudentId)
        );
      }
    } finally {
      setIsThinking(false);
    }
  };

  const handleEndSession = async (allowEmptyPauseSummary = false) => {
    if (isGeneratingDebrief) return;
    const hasStudentTurn = transcript.some((t) => t.speaker === "student");

    if (!hasStudentTurn && !allowEmptyPauseSummary) {
      setErrorMessage(
        `Share at least one response with ${RESIDENTS[residentId].name} first so we can prepare your debrief feedback.`
      );
      return;
    }

    voiceAudio.stop();
    setErrorMessage(null);
    setDebriefError(null);

    if (!hasStudentTurn && allowEmptyPauseSummary) {
      setDebriefReport(buildPausedEmptyDebrief(RESIDENTS[residentId].name));
      setScreen("debrief");
      return;
    }

    // Move immediately into View 4 with calm editorial skeleton shimmer while generating debrief
    setDebriefReport(null);
    setIsGeneratingDebrief(true);
    setScreen("debrief");

    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          residentId,
          durationSeconds: Math.max(1, elapsedSeconds),
          transcript: transcript.map((t) => ({
            speaker: t.speaker,
            text: t.text,
            timestamp: t.timestamp,
            trust: t.trust,
            trustDelta: t.trustDelta,
            isFacilitator: t.isFacilitator,
          })),
          memoryFacts: evaluator.memoryFacts,
          trustHistory,
          distressTriggered,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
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
          estimatedCostUsd: Number(
            (
              prev.estimatedCostUsd + (Number(fbUsage.estimatedCostUsd) || 0)
            ).toFixed(6)
          ),
        }));
      }

      setDebriefReport(data as DebriefReportData);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to generate debrief report. Please try again.";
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
          useTextFallback={inputMode === "text"}
          isStartingSession={isStartingSession}
          startError={startError}
          onDismissStartError={() => setStartError(null)}
          onToggleTextFallback={() =>
            setInputMode((prev) => (prev === "text" ? "voice" : "text"))
          }
          onChangeStudentRole={setStudentRole}
          onOpenLibrary={() => setLibraryOpen(true)}
          onOpenHowItWorks={() => setHowItWorksOpen(true)}
          onOpenPortraitStudy={() => setPortraitStudyOpen(true)}
          onStartSession={() => void handleStartSession()}
        />
      )}

      {screen === "roleplay" && (
        <LiveRoleplayStudio
          residentId={residentId}
          elapsedSeconds={elapsedSeconds}
          openingLine={openingLine}
          openingVoiceStyleCue={openingVoiceStyleCue}
          activeResidentAudio={activeResidentAudio}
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
          onOpenSafetyPause={() => handleEnterSafetyPause("student")}
          onEndSession={() => void handleEndSession(false)}
          onBackToBrief={() => {
            voiceAudio.stop();
            setScreen("brief");
          }}
        />
      )}

      {screen === "safety-pause" && (
        <SafetyPauseOverlay
          residentId={residentId}
          elapsedSeconds={elapsedSeconds}
          pauseContext={safetyPauseContext}
          isGeneratingDebrief={isGeneratingDebrief}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onResumeSession={handleResumeFromSafetyPause}
          onExitToSummary={() => void handleEndSession(true)}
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
          onRetry={() => void handleEndSession(true)}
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
    </>
  );
}
