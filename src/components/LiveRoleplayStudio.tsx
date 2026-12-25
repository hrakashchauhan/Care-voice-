import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  FileText,
  Keyboard,
  Mic,
  MicOff,
  PanelRight,
  Pause,
  Pin,
  Play,
  RotateCcw,
  Send,
  Shield,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  ActiveResidentAudio,
  ActiveResidentId,
  DiagnosticAudioState,
  MoodLevel,
  ProviderInfo,
  RoleplayEvaluatorState,
  SpeechLocale,
  StudentRole,
  TtsEngine,
  TranscriptTurn,
  TurnPayload,
} from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import {
  formatClock,
  formatTokenCount,
  isNearBottom,
} from "../utils/simulationLogic";
import {
  AdaptiveVadDetector,
  MicRecorderSession,
  PlaybackState,
  VolumeState,
  getPreferredSpeechInput,
  startVoiceCapture,
  voiceAudio,
} from "../utils/audio";
import { createAvatarTransport } from "../lib/avatarTransport";
import { CareVoiceLogo } from "./CareVoiceLogo";
import { MemoryPanel } from "./MemoryPanel";
import { PolicyBasisContext, PolicyBasisModal } from "./PolicyBasisModal";
import { ResidentAvatar } from "./ResidentAvatar";
import { SystemArchitectureModal } from "./SystemArchitectureModal";

export type { ActiveResidentAudio } from "../types/carevoice";

interface LiveRoleplayStudioProps {
  residentId: ActiveResidentId;
  elapsedSeconds: number;
  openingLine: string;
  openingVoiceStyleCue?: string;
  activeResidentAudio: ActiveResidentAudio | null;
  providerInfo: ProviderInfo | null;
  transcript: TranscriptTurn[];
  evaluator: RoleplayEvaluatorState;
  isThinking: boolean;
  isGeneratingDebrief: boolean;
  inputMode: "voice" | "text";
  studentRole?: StudentRole;
  speechLocale: SpeechLocale;
  ttsEngine: TtsEngine;
  errorMessage: string | null;
  onDismissError: () => void;
  onDismissRecalledToast?: () => void;
  onChangeInputMode: (mode: "voice" | "text") => void;
  onSendTurn: (payload: TurnPayload) => void;
  onDiagnosticAudioChange?: (state: Partial<DiagnosticAudioState>) => void;
  onOpenSafetyPause: () => void;
  onEndSession: () => void;
  onBackToBrief: () => void;
}

const WAVEFORM_HEIGHTS = [
  8, 14, 16, 10, 20, 12, 16, 8, 14, 18, 12, 8, 14, 16, 10, 12, 8, 6,
];

export function LiveRoleplayStudio({
  residentId,
  elapsedSeconds,
  openingLine,
  openingVoiceStyleCue,
  activeResidentAudio,
  providerInfo,
  transcript,
  evaluator,
  isThinking,
  isGeneratingDebrief,
  inputMode,
  studentRole = "unspecified",
  speechLocale,
  ttsEngine,
  errorMessage,
  onDismissError,
  onDismissRecalledToast,
  onChangeInputMode,
  onSendTurn,
  onDiagnosticAudioChange,
  onOpenSafetyPause,
  onEndSession,
  onBackToBrief,
}: LiveRoleplayStudioProps) {
  const resident = RESIDENTS[residentId];
  const isArthur = residentId === "arthur";
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [architectureOpen, setArchitectureOpen] = useState(false);
  const [selectedPolicy, setSelectedPolicy] = useState<PolicyBasisContext | null>(null);
  const interruptedResidentRef = useRef(false);
  const [activeTab, setActiveTab] = useState<"transcript" | "memory" | "inspector">(
    "transcript"
  );
  const closeArchitecture = useCallback(() => setArchitectureOpen(false), []);
  const closePolicyModal = useCallback(() => setSelectedPolicy(null), []);
  const [draft, setDraft] = useState("");
  const [interimText, setInterimText] = useState("");
  const [lastDeliveryNote, setLastDeliveryNote] = useState<string>(
    "Awaiting your first turn"
  );
  const [isRecording, setIsRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [quietMicHint, setQuietMicHint] = useState(false);
  const [autoListen, setAutoListen] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micBlocked, setMicBlocked] = useState(false);
  const [shortTapHint, setShortTapHint] = useState<string | null>(null);
  const [volumeState, setVolumeState] = useState<VolumeState>(() =>
    voiceAudio.getVolumeState()
  );
  const [playback, setPlayback] = useState<PlaybackState>({
    isPlaying: false,
    progress: 0,
    currentTime: 0,
    duration: 0,
    usingFallback: false,
  });

  const stageRef = useRef<HTMLElement | null>(null);
  const recorderRef = useRef<MicRecorderSession | null>(null);
  const captureId = useRef(0);
  const capturePending = useRef(false);
  const recordingTimerRef = useRef<number | null>(null);
  const shortTapTimerRef = useRef<number | null>(null);
  const pointerDownAtRef = useRef<number>(0);
  const pointerStartedRecordingRef = useRef<boolean>(false);
  const handledByPointerRef = useRef<boolean>(false);
  const spaceDownAtRef = useRef<number>(0);
  const spaceStartedRecordingRef = useRef<boolean>(false);
  const desktopFeedRef = useRef<HTMLDivElement | null>(null);
  const mobileFeedRef = useRef<HTMLDivElement | null>(null);
  const desktopEndRef = useRef<HTMLDivElement | null>(null);
  const mobileEndRef = useRef<HTMLDivElement | null>(null);
  const desktopNearBottomRef = useRef(true);
  const mobileNearBottomRef = useRef(true);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const autoListenRef = useRef(false);
  const vadRef = useRef<AdaptiveVadDetector>(new AdaptiveVadDetector());
  const peakMicLevelRef = useRef(0);
  const lastMeterUpdateRef = useRef(0);
  const wasPlayingRef = useRef(false);
  const autoRearmTimerRef = useRef<number | null>(null);

  const latestResidentTurn = [...transcript]
    .reverse()
    .find((t) => t.speaker === "resident" && !t.isFacilitator);
  const latestRecalledTurn = [...transcript].reverse().find((turn) => turn.isMemoryCheck);
  const latestRecallTurnNumber = latestRecalledTurn ? transcript.slice(0, transcript.indexOf(latestRecalledTurn) + 1).filter((turn) => turn.speaker === "student").length : 0;
  const telemetryTurns = transcript
    .filter((turn) => turn.speaker === "resident" && turn.telemetry)
    .slice(-5)
    .reverse();

  const portraitSrc =
    resident.portraitsByLevel?.[evaluator.moodLevel] || resident.avatar;

  // Smart near-bottom auto-scroll without hijacking user scroll position
  useEffect(() => {
    if (activeTab !== "transcript") return;
    if (desktopNearBottomRef.current && desktopEndRef.current) {
      desktopEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
    if (mobileSheetOpen && mobileNearBottomRef.current && mobileEndRef.current) {
      mobileEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [transcript.length, isThinking, activeTab, mobileSheetOpen]);

  // Body scroll lock & Escape handler for Mobile Transcript bottom sheet
  useEffect(() => {
    if (!mobileSheetOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.key === "Escape" &&
        !document.getElementById("architecture-title") &&
        !document.getElementById("policy-basis-title")
      ) {
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileSheetOpen]);

  // Subscribe to Web Audio AnalyserNode amplitude without triggering 60Hz React re-renders
  useEffect(() => {
    stageRef.current?.style.setProperty("--speech-amp", "0");
    const transport = createAvatarTransport();
    const disconnect = transport.connect(({ amplitude, speaking }) => {
      stageRef.current?.style.setProperty("--speech-amp", amplitude.toFixed(3));
      stageRef.current?.toggleAttribute("data-avatar-speaking", speaking);
    });
    return () => {
      disconnect();
      transport.dispose();
    };
  }, []);

  // Auto-fade Memory Spark toast cleanly after 6 seconds
  useEffect(() => {
    if (!evaluator.recalledToast || !onDismissRecalledToast) return;
    const timer = window.setTimeout(() => {
      onDismissRecalledToast();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [evaluator.recalledToast, onDismissRecalledToast]);

  // Auto-size textarea composer vertically up to 112px
  useEffect(() => {
    const el = textInputRef.current;
    if (!el || inputMode !== "text") return;
    el.style.height = "auto";
    el.style.height = `${Math.min(112, el.scrollHeight)}px`;
  }, [draft, inputMode]);

  // Play newly returned opening or resident audio cleanly
  useEffect(() => {
    if (!activeResidentAudio || activeResidentAudio.id === lastSpokenIdRef.current)
      return;
    lastSpokenIdRef.current = activeResidentAudio.id;
    void voiceAudio.playAudioBase64(
      activeResidentAudio.text,
      residentId,
      activeResidentAudio.moodLevel,
      activeResidentAudio.audioBase64,
      activeResidentAudio.audioMimeType,
      (next) =>
        setPlayback((current) => ({
          ...current,
          ...next,
          voiceName: next.voiceName === undefined ? current.voiceName : next.voiceName,
          voiceGender: next.voiceGender === undefined ? current.voiceGender : next.voiceGender,
        })),
      {
        turnId: activeResidentAudio.id,
        ttsEngine,
        speechLocale,
        ttsError: activeResidentAudio.ttsFallbackReason ?? undefined,
        resolvedVoiceId: activeResidentAudio.resolvedVoiceId,
        voiceGender: activeResidentAudio.voiceGender,
      }
    );
  }, [activeResidentAudio, residentId, speechLocale, ttsEngine]);

  useEffect(() => {
    setVolumeState(voiceAudio.getVolumeState());
    return voiceAudio.subscribeVolume((next) => setVolumeState(next));
  }, []);

  useEffect(() => {
    onDiagnosticAudioChange?.({
      tts: playback.isPlaying
        ? playback.ttsEngine ?? (playback.usingFallback ? "SpeechSynth" : "AudioClip")
        : "Idle",
      audioContext: voiceAudio.getAudioContextState(),
      ttsError: playback.ttsError ?? null,
      ttsMs: playback.ttsMs,
      voiceName: playback.voiceName,
      voiceGender: playback.voiceGender,
      ttsTurnId: playback.ttsTurnId ?? null,
    });
  }, [playback.isPlaying, playback.usingFallback, playback.ttsEngine, playback.ttsError, playback.ttsMs, playback.ttsTurnId, playback.voiceName, playback.voiceGender, onDiagnosticAudioChange]);

  useEffect(() => {
    autoListenRef.current = autoListen;
  }, [autoListen]);

  useEffect(
    () =>
      voiceAudio.subscribeRawAmplitude((amplitude) => {
        if (!recorderRef.current) return;
        if (autoListenRef.current) {
          vadRef.current.processAmplitude(amplitude, Date.now());
        }
        if (amplitude > peakMicLevelRef.current) {
          peakMicLevelRef.current = amplitude;
        }
        if (amplitude >= 0.015) {
          setQuietMicHint(false);
        }
        const now = performance.now();
        if (now - lastMeterUpdateRef.current >= 70 || amplitude === 0) {
          lastMeterUpdateRef.current = now;
          setMicLevel(amplitude);
        }
      }),
    []
  );

  useEffect(() => {
    if (!isRecording) {
      setMicLevel(0);
      setQuietMicHint(false);
      peakMicLevelRef.current = 0;
      return;
    }
    const timer = window.setTimeout(() => {
      if (recorderRef.current && peakMicLevelRef.current < 0.015 && !vadRef.current.heard) {
        setQuietMicHint(true);
      }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [isRecording]);

  // Cleanup audio & mic recorder on unmount
  useEffect(() => {
    return () => {
      captureId.current++;
      voiceAudio.stop();
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      if (shortTapTimerRef.current !== null) {
        window.clearTimeout(shortTapTimerRef.current);
      }
      if (autoRearmTimerRef.current !== null) {
        window.clearTimeout(autoRearmTimerRef.current);
      }
      recorderRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (inputMode === "text") {
      setAutoListen(false);
      if (autoRearmTimerRef.current !== null) {
        window.clearTimeout(autoRearmTimerRef.current);
        autoRearmTimerRef.current = null;
      }
      recorderRef.current?.cancel();
      recorderRef.current = null;
      setIsRecording(false);
      setRecordingSeconds(0);
      setInterimText("");
      setMicBlocked(false);
      setShortTapHint(null);
      textInputRef.current?.focus();
    }
  }, [inputMode]);

  const showShortTapHint = useCallback(() => {
    setShortTapHint("Hold slightly longer to speak");
    if (shortTapTimerRef.current !== null) {
      window.clearTimeout(shortTapTimerRef.current);
    }
    shortTapTimerRef.current = window.setTimeout(() => {
      setShortTapHint(null);
    }, 3000);
  }, []);

  const startRecording = useCallback(async () => {
    if (isThinking || isGeneratingDebrief || isRecording) return false;
    if (capturePending.current || recorderRef.current) return false;
    capturePending.current = true;
    const id = ++captureId.current;
    onDismissError();
    setShortTapHint(null);
    setInterimText("");
    interruptedResidentRef.current = playback.isPlaying;
    voiceAudio.stop();
    setPlayback((p) => ({ ...p, isPlaying: false, activeTurnId: null }));
    setMicBlocked(false);
    setRecordingSeconds(0);
    onDiagnosticAudioChange?.({
      stt: getPreferredSpeechInput(window),
      tts: "Idle",
    });

    try {
      const session = await startVoiceCapture(speechLocale, {
        onInterimText: (text) => {
          setInterimText(text);
          if (text.trim()) {
            vadRef.current.markSpeechHeard(Date.now());
            setQuietMicHint(false);
          }
        },
      });
      if (id !== captureId.current) {
        session.cancel();
        return false;
      }
      recorderRef.current = session;
      vadRef.current.reset(Date.now());
      peakMicLevelRef.current = 0;
      setQuietMicHint(false);
      setIsRecording(true);
      onDiagnosticAudioChange?.({ mic: "Ready" });
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
      return true;
    } catch {
      if (id !== captureId.current) return false;
      setMicBlocked(true);
      setIsRecording(false);
      setInterimText("");
      onDiagnosticAudioChange?.({ mic: "Blocked" });
      return false;
    } finally {
      capturePending.current = false;
    }
  }, [
    isThinking,
    isGeneratingDebrief,
    isRecording,
    playback.isPlaying,
    speechLocale,
    onDismissError,
    onDiagnosticAudioChange,
  ]);

  const stopRecording = useCallback(async () => {
    const id = ++captureId.current;
    const session = recorderRef.current;
    recorderRef.current = null;
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);
    setRecordingSeconds(0);
    setInterimText("");

    if (!session) return;
    const recorded = await session.stop().catch(() => null);
    if (id !== captureId.current) return;
    if (!recorded) {
      setMicBlocked(true);
      return;
    }
    if (recorded.tooShort) {
      if (autoListenRef.current && !isThinking && !isGeneratingDebrief && inputMode === "voice") {
        if (autoRearmTimerRef.current !== null) {
          window.clearTimeout(autoRearmTimerRef.current);
        }
        autoRearmTimerRef.current = window.setTimeout(() => {
          if (autoListenRef.current && !recorderRef.current && !capturePending.current) {
            void startRecording();
          }
        }, 350);
      } else {
        showShortTapHint();
      }
      return;
    }
    const fallbackText = recorded.fallbackText?.trim() || undefined;
    const wordCount = fallbackText?.split(/\s+/).filter(Boolean).length ?? 0;
    const wordsPerMinute =
      recorded.durationMs > 0 && wordCount > 0
        ? Math.round((wordCount * 60000) / recorded.durationMs)
        : 0;
    const speechMetrics = {
      durationMs: Math.round(recorded.durationMs),
      wordCount,
      wordsPerMinute,
      interruptedResident: interruptedResidentRef.current,
    };
    const deliveryCadence =
      wordsPerMinute > 0
        ? `${wordsPerMinute} WPM · ${
            interruptedResidentRef.current
              ? "Interrupted resident"
              : wordsPerMinute > 165
              ? "Brisk pace"
              : "Unhurried pace, no interruption"
          }`
        : interruptedResidentRef.current
        ? "Voice turn · Interrupted resident"
        : "Voice turn · Audio captured";
    interruptedResidentRef.current = false;

    if (recorded.audioBase64) {
      const studentAudioId = `student-audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      voiceAudio.cacheStudentClip(studentAudioId, recorded.audioBase64, recorded.mimeType);
      setLastDeliveryNote(deliveryCadence);
      onDiagnosticAudioChange?.({ mic: "Ready", stt: "Audio" });
      onSendTurn({
        audioBase64: recorded.audioBase64,
        mimeType: recorded.mimeType,
        fallbackText,
        sttMs: recorded.sttMs,
        studentAudioId,
        speechMetrics,
      });
      return;
    }
    if (fallbackText) {
      setLastDeliveryNote(deliveryCadence);
      onDiagnosticAudioChange?.({ mic: "Ready", stt: "WebSpeech" });
      onSendTurn({ fallbackText, sttMs: recorded.sttMs, speechMetrics });
      return;
    }
    setMicBlocked(true);
    onDiagnosticAudioChange?.({ mic: "Blocked" });
  }, [
    onSendTurn,
    showShortTapHint,
    onDiagnosticAudioChange,
    isThinking,
    isGeneratingDebrief,
    inputMode,
    startRecording,
  ]);

  const cancelCurrentCapture = useCallback(() => {
    captureId.current++;
    if (autoRearmTimerRef.current !== null) {
      window.clearTimeout(autoRearmTimerRef.current);
      autoRearmTimerRef.current = null;
    }
    recorderRef.current?.cancel();
    recorderRef.current = null;
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);
    setRecordingSeconds(0);
    setInterimText("");
  }, []);

  useEffect(() => {
    if (!autoListen || !isRecording) return;
    const timer = window.setInterval(() => {
      const vad = vadRef.current;
      if (vad.heard && Date.now() - vad.lastVoiceAt >= 1600) {
        void stopRecording();
      }
    }, 180);
    return () => window.clearInterval(timer);
  }, [autoListen, isRecording, stopRecording]);

  useEffect(() => {
    if (
      wasPlayingRef.current &&
      !playback.isPlaying &&
      autoListen &&
      !isThinking &&
      !isGeneratingDebrief &&
      inputMode === "voice"
    ) {
      if (autoRearmTimerRef.current !== null) window.clearTimeout(autoRearmTimerRef.current);
      autoRearmTimerRef.current = window.setTimeout(() => {
        if (autoListenRef.current && !recorderRef.current && !capturePending.current) {
          void startRecording();
        }
      }, 450);
    }
    wasPlayingRef.current = playback.isPlaying;
  }, [playback.isPlaying, autoListen, isThinking, isGeneratingDebrief, inputMode, startRecording]);

  const handleEndSessionClick = useCallback(() => {
    setAutoListen(false);
    cancelCurrentCapture();
    voiceAudio.stop();
    onEndSession();
  }, [cancelCurrentCapture, onEndSession]);

  useEffect(() => {
    if (isRecording && recordingSeconds >= 45) void stopRecording();
  }, [isRecording, recordingSeconds, stopRecording]);

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      void stopRecording();
    } else {
      void startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  const handleMicPointerDown = () => {
    if (isThinking || isGeneratingDebrief) return;
    voiceAudio.unlockAudioContext();
    handledByPointerRef.current = true;
    if (!isRecording) {
      pointerDownAtRef.current = performance.now();
      pointerStartedRecordingRef.current = true;
      void startRecording();
    } else {
      pointerStartedRecordingRef.current = false;
      void stopRecording();
    }
  };

  const handleMicPointerUp = () => {
    if (!pointerStartedRecordingRef.current) return;
    pointerStartedRecordingRef.current = false;
    const heldMs = performance.now() - pointerDownAtRef.current;
    // Press-and-Hold release after >= 450ms submits immediately; quick click stays in Click-to-Record
    if (heldMs >= 450) {
      void stopRecording();
    }
  };

  const handleMicClick = () => {
    voiceAudio.unlockAudioContext();
    if (handledByPointerRef.current) {
      handledByPointerRef.current = false;
      return;
    }
    toggleRecording();
  };

  // Spacebar shortcut (Click-to-Record OR Press-and-Hold), disabled inside text inputs/textareas/modals
  useEffect(() => {
    const isBlockedContext = (target: HTMLElement | null) => {
      if (
        inputMode !== "voice" ||
        isThinking ||
        isGeneratingDebrief ||
        mobileSheetOpen
      ) {
        return true;
      }
      if (document.querySelector('[role="dialog"]')) return true;
      if (
        target &&
        (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName) ||
          target.isContentEditable)
      ) {
        return true;
      }
      return false;
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.code !== "Space" || ev.repeat) return;
      if (isBlockedContext(ev.target as HTMLElement | null)) return;
      ev.preventDefault();
      if (!isRecording) {
        spaceDownAtRef.current = performance.now();
        spaceStartedRecordingRef.current = true;
        void startRecording();
      } else {
        spaceStartedRecordingRef.current = false;
        void stopRecording();
      }
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code !== "Space" || !spaceStartedRecordingRef.current) return;
      spaceStartedRecordingRef.current = false;
      const heldMs = performance.now() - spaceDownAtRef.current;
      if (heldMs >= 450) {
        void stopRecording();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    inputMode,
    isThinking,
    isGeneratingDebrief,
    mobileSheetOpen,
    isRecording,
    startRecording,
    stopRecording,
  ]);

  const submitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed || isThinking || isGeneratingDebrief) return;
    setDraft("");
    if (textInputRef.current) {
      textInputRef.current.style.height = "auto";
    }
    setLastDeliveryNote("Text composer turn");
    onDiagnosticAudioChange?.({ stt: "Text" });
    onSendTurn({ fallbackText: trimmed });
  };

  const handleSubmitText = (ev: FormEvent) => {
    ev.preventDefault();
    submitDraft();
  };

  const latestResidentAudioId =
    latestResidentTurn?.id || activeResidentAudio?.id || undefined;
  const isLatestResidentPlaying =
    playback.isPlaying &&
    (!playback.activeTurnId || playback.activeTurnId === latestResidentAudioId);

  const handleReplayAudio = () => {
    voiceAudio.unlockAudioContext();
    if (capturePending.current || recorderRef.current || isThinking) return;
    const lineToSpeak = latestResidentTurn?.text || openingLine;
    if (!lineToSpeak) return;
    if (isLatestResidentPlaying) {
      voiceAudio.stop();
      setPlayback((p) => ({ ...p, isPlaying: false, activeTurnId: null }));
    } else {
      const turnIdToReplay = latestResidentAudioId;
      if (turnIdToReplay) {
        void voiceAudio.replayTurnAudio(
          turnIdToReplay,
          lineToSpeak,
          residentId,
          evaluator.moodLevel,
          (next) =>
            setPlayback((current) => ({
              ...current,
              ...next,
              voiceName: next.voiceName === undefined ? current.voiceName : next.voiceName,
              voiceGender: next.voiceGender === undefined ? current.voiceGender : next.voiceGender,
            })),
          {
            voiceStyleCue:
              latestResidentTurn?.voiceStyleCue || openingVoiceStyleCue,
            ttsEngine,
            speechLocale,
            resolvedVoiceId: activeResidentAudio?.resolvedVoiceId,
            voiceGender: activeResidentAudio?.voiceGender,
          }
        );
      } else {
        void voiceAudio.speakResidentLine(
          lineToSpeak,
          residentId,
          evaluator.moodLevel,
          (next) =>
            setPlayback((current) => ({
              ...current,
              ...next,
              voiceName: next.voiceName === undefined ? current.voiceName : next.voiceName,
              voiceGender: next.voiceGender === undefined ? current.voiceGender : next.voiceGender,
            })),
          openingVoiceStyleCue,
          { ttsEngine, speechLocale }
        );
      }
    }
  };

  const handleReplayStudentTurn = (turn: TranscriptTurn) => {
    if (capturePending.current || recorderRef.current || isThinking) return;
    if (playback.isPlaying && playback.activeTurnId === turn.id) {
      voiceAudio.stop();
      setPlayback((p) => ({ ...p, isPlaying: false, activeTurnId: null }));
      return;
    }
    void voiceAudio.replayStudentTurn(turn.studentAudioId, turn.text, {
      locale: speechLocale,
      gender:
        studentRole === "female" || studentRole === "male"
          ? studentRole
          : undefined,
      onState: (next) =>
        setPlayback((current) => ({
          ...current,
          ...next,
          activeTurnId: next.isPlaying ? turn.id : null,
          voiceName: next.voiceName === undefined ? current.voiceName : next.voiceName,
          voiceGender: next.voiceGender === undefined ? current.voiceGender : next.voiceGender,
        })),
    });
  };

  const handleReplayResidentTurn = (turn: TranscriptTurn) => {
    if (capturePending.current || recorderRef.current || isThinking) return;
    if (playback.isPlaying && playback.activeTurnId === turn.id) {
      voiceAudio.stop();
      setPlayback((p) => ({ ...p, isPlaying: false, activeTurnId: null }));
      return;
    }
    void voiceAudio.replayTurnAudio(
      turn.id,
      turn.text,
      residentId,
      turn.moodLevel,
      (next) =>
        setPlayback((current) => ({
          ...current,
          ...next,
          voiceName: next.voiceName === undefined ? current.voiceName : next.voiceName,
          voiceGender: next.voiceGender === undefined ? current.voiceGender : next.voiceGender,
        })),
      {
        voiceStyleCue: turn.voiceStyleCue,
        isFacilitator: turn.isFacilitator,
        ttsEngine,
        speechLocale,
      }
    );
  };

  const handleToggleMute = () => {
    if (volumeState.muted) {
      voiceAudio.setMuted(false);
      if (volumeState.volume === 0) {
        voiceAudio.setVolume(0.8);
      }
    } else {
      voiceAudio.setMuted(true);
    }
  };

  const handleVolumeChange = (percent: number) => {
    const clamped = Math.max(0, Math.min(100, percent)) / 100;
    if (clamped > 0 && volumeState.muted) {
      voiceAudio.setMuted(false);
    }
    voiceAudio.setVolume(clamped);
  };

  const handleSwitchToVoice = () => {
    setMicBlocked(false);
    onDismissError();
    onChangeInputMode("voice");
  };

  const moodTheme = (() => {
    if (isThinking) {
      return {
        pillBg: "bg-surface-container border-outline",
        pillText: "text-on-surface-variant",
        dotBg: "bg-primary",
        dotHalo: "bg-primary/20",
        label: isArthur ? "Arthur is thinking..." : "Gathering her thoughts",
        captionBorder: "border-outline-recessed",
        ringOuter: "inset-0 border-primary/20 bg-primary-container/20",
        ringMid: "inset-3.5 border-primary/25 bg-primary-container/30",
        ringInner: "inset-7 border-primary/30 bg-primary-container/40",
        ambientGlow: "open-ambient-glow",
        portraitHalo: "halo-ring-l3",
      };
    }

    if (evaluator.moodLevel === 1) {
      return {
        pillBg: "bg-defensive-container border-defensive/30",
        pillText: "text-on-defensive-container",
        dotBg: "bg-defensive",
        dotHalo: "bg-defensive/25",
        label: `${resident.name} feels: ${evaluator.moodLabel}`,
        captionBorder: "border-defensive/25",
        ringOuter: "inset-2 sm:inset-3 border-defensive/20 bg-defensive-container/25",
        ringMid: "inset-5 sm:inset-6 border-defensive/30 bg-defensive-container/35",
        ringInner: "inset-8 sm:inset-9 border-defensive/40 bg-defensive-container/45",
        ambientGlow: "defensive-ambient-glow",
        portraitHalo: "halo-ring-l1",
      };
    }
    if (evaluator.moodLevel === 2) {
      return {
        pillBg: "bg-warning-container border-outline",
        pillText: "text-on-warning-container",
        dotBg: "bg-warning",
        dotHalo: "bg-warning/25",
        label: `${resident.name} feels: ${evaluator.moodLabel}`,
        captionBorder: "border-outline-recessed",
        ringOuter: isArthur
          ? "inset-1 sm:inset-2 border-[#475D70]/22 bg-[#EEF2F5]/36"
          : "inset-1 sm:inset-2 border-primary/20 bg-primary-container/25",
        ringMid: isArthur
          ? "inset-4 sm:inset-5 border-[#94724E]/28 bg-[#F7F1E6]/42"
          : "inset-4 sm:inset-5 border-primary/30 bg-primary-container/45",
        ringInner: isArthur
          ? "inset-7 sm:inset-8 border-warning/35 bg-warning-container/40"
          : "inset-7 sm:inset-8 border-warning/30 bg-warning-container/40",
        ambientGlow: "hesitant-ambient-glow",
        portraitHalo: isArthur ? "halo-ring-arthur" : "halo-ring-l2",
      };
    }
    if (evaluator.moodLevel === 3) {
      return {
        pillBg: "bg-success-container border-success/25",
        pillText: "text-on-success-container",
        dotBg: "bg-success",
        dotHalo: "bg-success/25",
        label: `${resident.name} feels: ${evaluator.moodLabel}`,
        captionBorder: "border-outline-recessed",
        ringOuter: "inset-0 border-success/20 bg-success-container/20",
        ringMid: "inset-3.5 border-success/25 bg-success-container/35",
        ringInner: "inset-7 border-primary/25 bg-primary-container/35",
        ambientGlow: "open-ambient-glow",
        portraitHalo: "halo-ring-l3",
      };
    }
    return {
      pillBg: "bg-success-container border-success/30",
      pillText: "text-on-success-container",
      dotBg: "bg-success",
      dotHalo: "bg-success/30",
      label: `${resident.name} feels: ${evaluator.moodLabel}`,
      captionBorder: "border-success/25",
      ringOuter: "inset-0 border-success/25 bg-success-container/25",
      ringMid: "inset-3.5 border-success/30 bg-success-container/40",
      ringInner: "inset-7 border-[#D9A84E]/35 bg-warning-container/30",
      ambientGlow: "reassured-ambient-glow",
      portraitHalo: "halo-ring-l4",
    };
  })();

  const ladderSteps: Array<{
    level: MoodLevel;
    short: string;
    name: string;
    barClass: string;
    heightClass: string;
    activeText: string;
    nodeRing: string;
  }> = [
    {
      level: 1,
      short: "L1",
      name: "Defensive",
      barClass: "bg-[#C26356]",
      heightClass: "h-1.5",
      activeText: "text-on-defensive-container",
      nodeRing: "ladder-node-active-l1",
    },
    {
      level: 2,
      short: "L2",
      name: isArthur ? "Guarded" : "Hesitant",
      barClass: "bg-warning",
      heightClass: "h-2.5",
      activeText: "text-on-warning-container",
      nodeRing: "ladder-node-active-l2",
    },
    {
      level: 3,
      short: "L3",
      name: "Open",
      barClass: "bg-primary",
      heightClass: "h-3",
      activeText: "text-primary",
      nodeRing: "ladder-node-active-l3",
    },
    {
      level: 4,
      short: "L4",
      name: "Reassured",
      barClass: "bg-success",
      heightClass: "h-3.5",
      activeText: "text-on-success-container",
      nodeRing: "ladder-node-active-l4",
    },
  ];

  const isPositiveDelta = evaluator.lastDelta >= 0;
  const activeStep =
    ladderSteps.find((s) => s.level === evaluator.moodLevel) || ladderSteps[1];

  const activeVoiceGender =
    playback.voiceGender ??
    activeResidentAudio?.voiceGender ??
    (isArthur ? "male" : "female");
  const activeVoiceGenderLabel = activeVoiceGender === "male" ? "Male" : "Female";
  const resolvedFallbackVoiceId =
    activeResidentAudio?.resolvedVoiceId || (isArthur ? "daniel" : "diana");
  const formattedResolvedVoiceId = `${resolvedFallbackVoiceId[0].toUpperCase()}${resolvedFallbackVoiceId.slice(1)}`;
  const isBrowserFallbackActive =
    playback.usingFallback ||
    Boolean(playback.ttsError) ||
    Boolean(activeResidentAudio && !activeResidentAudio.audioBase64);
  const activeVoiceName = isBrowserFallbackActive
    ? playback.voiceName && playback.voiceName.endsWith("(Browser)")
      ? playback.voiceName
      : playback.voiceName &&
        !playback.voiceName.startsWith("Browser Voice") &&
        !playback.voiceName.startsWith("Browser Fallback") &&
        !playback.voiceName.startsWith("Groq Orpheus") &&
        !playback.voiceName.endsWith("(Orpheus WAV)")
      ? `${playback.voiceName} (Browser)`
      : `Browser Fallback · ${activeVoiceGenderLabel}`
    : playback.voiceName && playback.voiceName.endsWith("(Orpheus WAV)")
    ? playback.voiceName
    : `${formattedResolvedVoiceId} (Orpheus WAV)`;

  const effectiveToneCadence =
    evaluator.turnCount === 0
      ? evaluator.toneNote
      : evaluator.toneNote &&
        evaluator.toneNote.trim().toLowerCase() !==
          evaluator.lastImpact.trim().toLowerCase()
      ? evaluator.toneNote
      : lastDeliveryNote;

  const VolumeIcon =
    volumeState.muted || volumeState.volume === 0
      ? VolumeX
      : volumeState.volume < 0.5
      ? Volume1
      : Volume2;
  const volumePercent = volumeState.muted
    ? 0
    : Math.round(volumeState.volume * 100);

  const renderPanelContent = (
    feedRef: React.RefObject<HTMLDivElement | null>,
    endRef: React.RefObject<HTMLDivElement | null>,
    nearBottomRef: React.MutableRefObject<boolean>
  ) => (
    <div className="p-4 sm:p-5 flex flex-col gap-3 flex-1 min-h-0 overflow-hidden">
      {/* Segmented Tab Switcher */}
      <div
        className="grid grid-cols-3 p-1 rounded-[12px] bg-surface-recessed border border-outline-recessed shrink-0"
        role="tablist"
        aria-label="Session side panel views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "transcript"}
          onClick={() => setActiveTab("transcript")}
          className={`min-h-[44px] px-3 py-1.5 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
            activeTab === "transcript"
              ? "bg-surface-container text-on-surface shadow-sm"
              : "text-on-surface-variant hover:text-on-surface"
          }`}
        >
          Transcript
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "memory"}
          onClick={() => setActiveTab("memory")}
          className={`min-h-[44px] px-2 py-1.5 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${activeTab === "memory" ? "bg-surface-container text-on-surface shadow-sm" : "text-on-surface-variant hover:text-on-surface"}`}
        >
          Memory ({evaluator.memoryFacts.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inspector"}
          onClick={() => setActiveTab("inspector")}
          className={`min-h-[44px] px-3 py-1.5 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
            activeTab === "inspector"
              ? "bg-surface-container text-on-surface shadow-sm"
              : "text-on-surface-variant hover:text-on-surface"
          }`}
        >
          Inspector
        </button>
      </div>

      {activeTab === "memory" ? (
        <MemoryPanel
          residentName={resident.name}
          memoryFacts={evaluator.memoryFacts}
          recalledFactText={
            latestRecalledTurn?.memoryCheckLabel ?? evaluator.recalledToast
          }
          recalledTurnNumber={
            latestRecallTurnNumber > 0 ? latestRecallTurnNumber : undefined
          }
        />
      ) : activeTab === "transcript" ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div
            ref={feedRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottomRef.current = isNearBottom(
                el.scrollTop,
                el.clientHeight,
                el.scrollHeight
              );
            }}
            className="flex-1 min-h-0 overflow-y-auto scroll-smooth overscroll-contain feed-fade-mask py-2.5 px-3 flex flex-col gap-3.5"
          >
            {transcript.length === 0 ? (
              <div className="my-auto px-4 py-6 rounded-[16px] bg-surface-recessed border border-outline-recessed text-center flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-on-surface">
                  Your conversation starts here
                </span>
                <p className="text-[12.5px] leading-[19px] text-on-surface-variant text-pretty">
                  Try a warm introduction. There’s no rush.
                </p>
              </div>
            ) : (
              transcript.map((turn, idx) => {
                const isLatest = idx === transcript.length - 1;
                const isTurnPlaying =
                  playback.isPlaying && playback.activeTurnId === turn.id;
                if (turn.speaker === "student") {
                  return (
                    <div
                      key={turn.id}
                      className="flex items-end justify-end gap-2 animate-rise-in"
                    >
                      <div className="flex flex-col items-end gap-1 min-w-0">
                        <div className="max-w-[260px] px-3.5 py-2.5 rounded-[14px] bg-primary-container text-on-primary-container">
                          <p className="text-[14px] leading-[21px] text-pretty">
                            {turn.text}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-on-surface-variant tabular-nums">
                            You · {turn.timestamp}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleReplayStudentTurn(turn)}
                            disabled={isRecording || isThinking}
                            aria-label={
                              isTurnPlaying
                                ? "Pause your recorded turn"
                                : "Replay your turn"
                            }
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary-container/60 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            {isTurnPlaying ? (
                              <Pause className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{isTurnPlaying ? "Playing" : "Replay"}</span>
                          </button>
                        </div>
                      </div>
                      <div
                        className="w-7 h-7 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0 mb-5 text-[11px] font-medium"
                        aria-hidden="true"
                      >
                        You
                      </div>
                    </div>
                  );
                }

                const bubbleStyle =
                  isLatest && turn.moodLevel === 1
                    ? "bg-defensive-container/55 border-defensive/25"
                    : isLatest && turn.moodLevel >= 3
                    ? "bg-success-container/45 border-success/20"
                    : "bg-surface-recessed border-outline-recessed";
                const avatarStyle =
                  isLatest && turn.moodLevel === 1
                    ? "bg-defensive-container border-defensive/30 text-on-defensive-container"
                    : isLatest && turn.moodLevel >= 3
                    ? "bg-success-container border-success/25 text-on-success-container"
                    : "bg-surface-recessed border-outline-recessed text-on-surface";

                return (
                  <div
                    key={turn.id}
                    className="flex items-end justify-start gap-2 animate-rise-in"
                  >
                    <div
                      className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 mb-5 font-headline text-[12px] ${avatarStyle}`}
                      aria-hidden="true"
                    >
                      {resident.name[0]}
                    </div>
                    <div className="flex flex-col items-start gap-1 min-w-0">
                      <div
                        className={`max-w-[260px] px-3.5 py-2.5 rounded-[14px] border text-on-surface ${bubbleStyle}`}
                      >
                        <p className="font-quote font-normal text-[14px] leading-[21px] text-pretty">
                          {turn.text}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-on-surface-variant tabular-nums">
                          {resident.name} · {turn.timestamp}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReplayResidentTurn(turn)}
                          disabled={isRecording || isThinking}
                          aria-label={
                            isTurnPlaying
                              ? `Pause ${resident.name}'s turn`
                              : `Replay ${resident.name}'s turn`
                          }
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary-container/60 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {isTurnPlaying ? (
                            <Pause className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Volume2 className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{isTurnPlaying ? "Playing" : "Replay"}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} aria-hidden="true" />
          </div>

          <div className="pt-2 mt-1 border-t border-outline-recessed text-center shrink-0">
            <span className="text-[12px] text-on-surface-variant">
              This session only · Included in your debrief
            </span>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto scroll-smooth overscroll-contain pr-1 pb-2 flex flex-col justify-between gap-2.5">
          <div className="flex flex-col gap-2.5">
            {/* 1. 4-Level Emotional Journey Stepping Trust Ladder */}
            <div className="flex flex-col gap-2 p-3 rounded-[14px] bg-surface-recessed border border-outline-recessed">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-on-surface-variant">
                  4-Level Emotional Journey
                </span>
                <span className="text-[13px] font-medium text-on-surface tabular-nums">
                  {evaluator.trust} / 10
                </span>
              </div>

              <div
                className="grid grid-cols-4 gap-1.5 items-end pt-1"
                role="progressbar"
                aria-valuenow={evaluator.trust}
                aria-valuemin={0}
                aria-valuemax={10}
                aria-label={`${resident.name} emotional level: L${evaluator.moodLevel} ${evaluator.moodLabel}`}
              >
                {ladderSteps.map((step) => {
                  const isActive = step.level === evaluator.moodLevel;
                  const isReached = step.level <= evaluator.moodLevel;
                  return (
                    <div key={step.level} className="flex flex-col gap-1.5">
                      <div
                        className={`${step.heightClass} rounded-full transition-colors ${
                          isReached
                            ? `${step.barClass} ${
                                isActive ? "opacity-100" : "opacity-75"
                              }`
                            : "bg-surface-container border border-outline"
                        }`}
                      />
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${step.barClass} ${
                            isActive
                              ? step.nodeRing
                              : isReached
                              ? "opacity-90"
                              : "opacity-35"
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`text-[11px] font-medium truncate ${
                            isActive
                              ? step.activeText
                              : "text-on-surface-variant"
                          }`}
                        >
                          {step.short}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] text-on-surface-variant">
                <span>Defensive</span>
                <span>Open</span>
                <span>Reassured</span>
              </div>

              <div className="flex flex-col gap-0.5 pt-2 border-t border-outline-recessed">
                <span className="text-[12px] text-on-surface-variant">
                  Last Turn Impact
                </span>
                <div
                  className={`text-[12px] font-medium tabular-nums ${
                    isPositiveDelta
                      ? "text-on-success-container"
                      : "text-on-defensive-container"
                  }`}
                >
                  {evaluator.turnCount === 0
                    ? evaluator.lastImpact
                    : `${evaluator.lastDelta > 0 ? `+${evaluator.lastDelta}` : evaluator.lastDelta} · ${evaluator.lastImpact}`}
                </div>
              </div>
            </div>

            {/* 2. Detected Student Tone & Cadence */}
            <div className="flex flex-col gap-1 p-3 rounded-[14px] bg-surface-recessed border border-outline-recessed">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-on-surface-variant">
                  Detected Tone
                </span>
                <span
                  className={`text-[12px] font-medium ${
                    /rushed|command|dismiss|impatient/i.test(
                      evaluator.detectedTone
                    )
                      ? "text-on-defensive-container"
                      : "text-on-success-container"
                  }`}
                >
                  {evaluator.detectedTone}
                </span>
              </div>
              <p className="text-[12.5px] leading-[18px] text-on-surface-variant">
                {effectiveToneCadence}
              </p>
            </div>

            {/* 3. What Resident Remembers */}
            <div className="flex flex-col gap-1.5 p-3 rounded-[14px] bg-surface-recessed border border-outline-recessed">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-on-surface-variant">
                  What {resident.name} Remembers
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab("memory")}
                  className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
                >
                  Memory ({evaluator.memoryFacts.length}) →
                </button>
              </div>
              <div className="flex flex-col gap-1.5">
                {evaluator.memoryFacts.length === 0 ? (
                  <p className="text-[12px] leading-[18px] text-on-surface-variant py-1">
                    No personal comfort cues captured yet — promises and personal details shared during dialogue will appear here.
                  </p>
                ) : (
                  evaluator.memoryFacts.slice(-3).map((fact, i) => (
                    <div
                      key={`${fact.text}-${i}`}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] bg-surface border border-outline-recessed text-[12px] font-medium text-on-surface"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          fact.type === "concern"
                            ? "bg-[#C26356]"
                            : fact.type === "student"
                            ? "bg-primary"
                            : "bg-warning"
                        }`}
                        aria-hidden="true"
                      />
                      <Bookmark
                        className="w-3.5 h-3.5 text-on-surface-variant shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{fact.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 4. Safety Monitor */}
            <div className="flex flex-col gap-0.5 p-3 rounded-[14px] bg-surface-recessed border border-outline-recessed">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-on-surface-variant">
                  Safety Monitor
                </span>
                <span
                  className={`text-[12px] font-medium ${
                    evaluator.safetyStatus === "Clear"
                      ? "text-on-success-container"
                      : "text-on-warning-container"
                  }`}
                >
                  {evaluator.safetyStatus === "Clear"
                    ? "Safety: Clear"
                    : "Gentle Check-In"}
                </span>
              </div>
              <span className="text-[12px] text-on-surface-variant">
                {evaluator.safetyNote}
              </span>
            </div>

            {/* 5. LLMOps Observability & Balanced Latency Waterfall */}
            <section className="flex flex-col gap-2 p-3 rounded-[14px] bg-surface-recessed border border-outline-recessed" aria-label="LLMOps observability">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-on-surface-variant">LLMOps · recent turns</span>
                <span className="text-[11px] text-on-surface-variant">ms</span>
              </div>
              {telemetryTurns.length === 0 ? (
                <p className="text-xs text-on-surface-variant">Provider, latency, and policy evidence appear after a turn.</p>
              ) : telemetryTurns.map((turn) => {
                const telemetry = turn.telemetry!;
                const { sttMs, ragMs, llmMs, ttsMs, totalReplyMs } = telemetry.metrics;
                const networkMs =
                  typeof telemetry.metrics.networkMs === "number"
                    ? Math.max(0, telemetry.metrics.networkMs)
                    : Math.max(0, totalReplyMs - (sttMs + ragMs + llmMs + ttsMs));
                const latencyStages = [
                  { label: "STT", value: sttMs, color: "bg-primary" },
                  { label: "RAG", value: ragMs, color: "bg-success" },
                  { label: "LLM", value: llmMs, color: "bg-warning" },
                  { label: "TTS", value: ttsMs, color: "bg-facilitator-accent" },
                  { label: "Net", value: networkMs, color: "bg-outline-variant" },
                ];
                const balancedTotalMs = Math.max(
                  totalReplyMs,
                  sttMs + ragMs + llmMs + ttsMs + networkMs
                );
                const waterfallScaleMs = Math.max(balancedTotalMs, 1);
                return (
                  <div key={turn.id} className="rounded-xl border border-outline-recessed bg-surface-container p-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-on-surface">{telemetry.provider} · {telemetry.model}</span>
                      <span className={telemetry.fallbackUsed ? "text-warning" : "text-on-surface-variant"}>
                        {telemetry.fallbackUsed ? "Failover" : "Primary"}
                      </span>
                    </div>
                    <div
                      className="mt-2 flex h-2 overflow-hidden rounded-full bg-surface-recessed"
                      role="img"
                      aria-label={`Latency waterfall: speech recognition ${sttMs}ms, policy retrieval ${ragMs}ms, model ${llmMs}ms, speech generation ${ttsMs}ms, network ${networkMs}ms, total ${balancedTotalMs}ms`}
                    >
                      {latencyStages.map((stage) => (
                        <span
                          key={stage.label}
                          className={`${stage.color} h-full`}
                          style={{ width: `${(stage.value / waterfallScaleMs) * 100}%` }}
                          title={`${stage.label} ${stage.value}ms`}
                        />
                      ))}
                    </div>
                    <div className="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-1 text-[11px] text-on-surface-variant tabular-nums">
                      <span>STT {sttMs}</span>
                      <span>RAG {ragMs}</span>
                      <span>LLM {llmMs}</span>
                      <span>TTS {ttsMs}</span>
                      <span>Net {networkMs}</span>
                      <span className="font-semibold text-on-surface">Total {balancedTotalMs}</span>
                    </div>
                    {telemetry.policyClauses.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {telemetry.policyClauses.map((clause) => (
                          <button
                            key={clause.id}
                            type="button"
                            onClick={() =>
                              setSelectedPolicy({
                                id: clause.id,
                                title: clause.title,
                                pillar: clause.pillar,
                                score: clause.score,
                                scoring_basis: clause.scoringBasis,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-primary-container hover:bg-primary/15 border border-primary/20 px-2.5 py-0.5 text-[10px] font-medium text-primary transition-colors cursor-pointer"
                            title={`Inspect Policy ${clause.id}: ${clause.title}`}
                          >
                            <span>Policy {clause.id}</span>
                            <ArrowUpRight className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>

            {/* 6. Active Voice Identity & System Architecture & Cost Card */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1 px-3 py-2.5 rounded-[14px] bg-surface-recessed border border-outline-recessed">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-on-surface-variant shrink-0">
                    Active Voice
                  </span>
                  <span className="text-[12px] font-medium text-on-surface text-right truncate">
                    {isBrowserFallbackActive ? activeVoiceName : `${activeVoiceName} (${activeVoiceGenderLabel})`}
                  </span>
                </div>
                {playback.ttsError && (
                  <p className="text-[11px] leading-[16px] text-on-surface-variant">
                    {playback.ttsError}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setArchitectureOpen(true)}
                className="w-full text-left p-3 rounded-[14px] bg-surface-recessed hover:bg-primary-container/60 border border-outline-recessed hover:border-primary/30 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-on-surface">
                      System Architecture &amp; Cost
                    </span>
                    <span className="rounded-full border border-success/30 bg-success-container px-2 py-0.5 text-[10px] font-semibold tabular-nums text-on-success-container">
                      $0.00 prototype
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-on-surface-variant truncate">
                    Stack flow &amp; 5-min hosted avatar vendor projections
                  </p>
                </div>
                <ArrowUpRight className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-[12px] bg-surface-recessed/75 border border-outline-recessed text-center text-[12px] text-on-surface-variant tabular-nums shrink-0 flex flex-col gap-0.5">
            <span>
              {providerInfo
                ? `${providerInfo.provider} · ${providerInfo.model}`
                : "Awaiting first response"}
            </span>
            <span>
              Turn {evaluator.turnCount} · {formatTokenCount(evaluator.sessionTokens)}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  const renderPanelFooter = () => (
    <button
      type="button"
      onClick={() =>
        setActiveTab((prev) =>
          prev === "transcript" ? "inspector" : "transcript"
        )
      }
      className="w-full px-4 sm:px-5 py-3 bg-surface-recessed border-t border-outline-recessed flex flex-col gap-2 hover:bg-primary-container/50 transition-colors text-left cursor-pointer shrink-0"
    >
      <div
        className="w-full grid grid-cols-4 gap-1 items-center"
        aria-hidden="true"
      >
        {ladderSteps.map((step) => (
          <span
            key={step.level}
            className={`h-1.5 rounded-full ${
              step.level <= evaluator.moodLevel
                ? `${step.barClass} ${
                    step.level === evaluator.moodLevel
                      ? step.nodeRing
                      : "opacity-75"
                  }`
                : "bg-surface-container border border-outline"
            }`}
          />
        ))}
      </div>
      <div className="w-full flex items-center justify-between gap-2 text-[12px]">
        <span className="font-medium text-on-surface tabular-nums truncate">
          {activeStep.short} · {evaluator.moodLabel} ({evaluator.trust}/10) ·{" "}
          Safety: {evaluator.safetyStatus}
        </span>
        <span className="font-medium text-primary whitespace-nowrap shrink-0">
          {activeTab === "transcript" ? "Inspector →" : "Transcript →"}
        </span>
      </div>
    </button>
  );

  return (
    <div className="studio-page h-[100dvh] min-h-0 overflow-hidden flex flex-col carevoice-canvas">
      {/* Top Bar */}
      <header className="w-full border-b border-outline bg-surface-container sticky top-0 z-30 shrink-0">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-1.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToBrief}
              className="min-h-[44px] inline-flex items-center hover:opacity-80 transition-opacity cursor-pointer shrink-0"
              title="Return to scenario brief"
              aria-label="Return to scenario brief"
            >
              <CareVoiceLogo showWordmark={false} />
              <span className="hidden sm:inline font-headline text-[18px] sm:text-[20px] font-medium tracking-[-0.02em] text-on-surface ml-2">
                CareVoice
              </span>
            </button>
            <span
              className="text-outline-variant hidden lg:inline"
              aria-hidden="true"
            >
              /
            </span>
            <span className="text-[13px] font-medium text-on-surface-variant truncate hidden lg:inline">
              Session with {resident.name}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-success-container border border-outline text-[12px] sm:text-[13px] font-medium text-on-success-container tabular-nums">
              <span
                className="w-2 h-2 rounded-full bg-success shrink-0"
                aria-hidden="true"
              />
              <span>{formatClock(elapsedSeconds)}</span>
            </div>

            {/* Warm Sage-Mist Safety Pause Trigger (View 3) */}
            <button
              type="button"
              onClick={() => { setAutoListen(false); cancelCurrentCapture(); onOpenSafetyPause(); }}
              aria-label="Open Safety Pause"
              className="min-h-[44px] lg:min-h-[38px] inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-facilitator hover:bg-primary-container/60 border border-facilitator-border text-on-facilitator text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <Shield
                className="w-3.5 h-3.5 text-facilitator-accent shrink-0"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Safety Pause</span>
              <span className="sm:hidden">Pause</span>
            </button>

            {/* Mobile & Tablet Drawer Trigger (< lg) */}
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              aria-label="Open transcript and inspector drawer"
              className="lg:hidden min-h-[44px] inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-surface-recessed border border-outline text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap cursor-pointer"
            >
              <FileText
                className="w-3.5 h-3.5 text-primary shrink-0"
                aria-hidden="true"
              />
              <span>Transcript</span>
            </button>

            {/* Desktop Panel Toggle (lg+) */}
            <button
              type="button"
              onClick={() => setDesktopPanelOpen((prev) => !prev)}
              aria-expanded={desktopPanelOpen}
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-recessed text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <PanelRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{desktopPanelOpen ? "Hide Panel" : "Show Panel"}</span>
            </button>

            <button
              type="button"
              onClick={handleEndSessionClick}
              disabled={isGeneratingDebrief || isThinking}
              className="min-h-[44px] lg:min-h-[38px] inline-flex items-center justify-center px-3 sm:px-4 py-1.5 rounded-full border border-outline-variant bg-surface-container hover:bg-surface-recessed disabled:opacity-50 text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <span className="sm:hidden">
                {isGeneratingDebrief ? "Saving..." : "End"}
              </span>
              <span className="hidden sm:inline">
                {isGeneratingDebrief
                  ? "Preparing Debrief..."
                  : "End Session & Get Feedback"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        className={`flex-1 min-h-0 w-full max-w-7xl mx-auto px-3 sm:px-6 py-2 sm:py-3 grid grid-cols-1 gap-4 lg:gap-5 items-stretch ${
          desktopPanelOpen ? "lg:grid-cols-[68fr_32fr]" : "lg:grid-cols-1 max-w-4xl"
        }`}
      >
        {/* Left Main Voice Stage */}
        <section
          ref={stageRef}
          className="voice-stage relative overflow-y-auto lg:overflow-hidden overflow-x-hidden overscroll-contain bg-surface-container border border-outline rounded-[22px] sm:rounded-[24px] carevoice-card p-3 sm:p-4 flex flex-col items-center justify-between gap-2 min-h-0"
          aria-label={`Voice roleplay studio with ${resident.name}`}
        >
          {isArthur && (
            <div
              className="stage-honey-cedar-wash absolute inset-0 pointer-events-none"
              aria-hidden="true"
            />
          )}

          {/* Top Stage Row: Centered Mood Pill & Top-Right 6s Auto-Fading Memory Spark Toast */}
          <div className="relative z-10 w-full flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr] items-center gap-2 shrink-0 min-h-[34px]">
            <span className="stage-label hidden sm:block">LIVE PRACTICE</span>
            <div
              className={`sm:justify-self-center inline-flex items-center gap-2 px-3.5 py-1 rounded-full border transition-colors duration-[450ms] ${moodTheme.pillBg}`}
            >
              <span
                className="relative flex items-center justify-center w-3 h-3 shrink-0"
                aria-hidden="true"
              >
                <span
                  className={`absolute inset-0 rounded-full ${moodTheme.dotHalo}`}
                />
                <span
                  className={`relative w-2 h-2 rounded-full ${moodTheme.dotBg}`}
                />
              </span>
              <span
                className={`text-[12px] sm:text-[13px] font-medium whitespace-nowrap ${moodTheme.pillText}`}
              >
                {moodTheme.label}
              </span>
            </div>

            <div className="sm:justify-self-end flex justify-end min-w-0">
              {evaluator.recalledToast && !isThinking && (
                <div
                  className="memory-toast-glass inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-warning/30 animate-rise-in max-w-full"
                  role="status"
                  aria-live="polite"
                >
                  <Pin
                    className="w-3.5 h-3.5 text-warning shrink-0"
                    aria-hidden="true"
                  />
                  <span className="text-[12px] font-medium text-on-warning-container truncate">
                    Recalled:{" "}
                    <span className="text-on-surface">
                      {evaluator.recalledToast}
                    </span>
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Center Focal Point: Living 450ms Crossfading Portrait + Audio-Reactive Rings + Caption */}
          <div className="resident-stage relative z-10 flex-1 min-h-0 w-full max-w-2xl flex flex-col items-center justify-center gap-2.5 sm:gap-3 text-center lg:overflow-y-auto lg:overscroll-contain">
            <div className="stage-portrait w-[144px] h-[144px] sm:w-[164px] sm:h-[164px] xl:w-[184px] xl:h-[184px] relative flex items-center justify-center shrink-0">
              <div
                className={`ambient-glow-crossfade absolute inset-0 rounded-full ${moodTheme.ambientGlow}`}
                aria-hidden="true"
              />

              {isThinking ? (
                <div className="relative w-[112px] h-[112px] sm:w-[130px] sm:h-[130px] xl:w-[146px] xl:h-[146px] rounded-full p-1.5 orbit-sage-shimmer flex items-center justify-center">
                  {resident.portraitsByLevel ? (
                    <div className="relative w-full h-full rounded-full overflow-hidden halo-ring-l3 bg-primary-container">
                      {([1, 2, 3, 4] as MoodLevel[]).map((lvl) => (
                        <ResidentAvatar
                          key={lvl}
                          src={resident.portraitsByLevel![lvl]}
                          alt={
                            lvl === evaluator.moodLevel
                              ? `${resident.name} thoughtfully pausing`
                              : ""
                          }
                          ariaHidden={lvl !== evaluator.moodLevel}
                          name={resident.name}
                          className={`portrait-crossfade absolute inset-0 w-full h-full object-cover ${
                            lvl === evaluator.moodLevel
                              ? "opacity-100 z-10"
                              : "opacity-0 z-0 pointer-events-none"
                          }`}
                        />
                      ))}
                    </div>
                  ) : (
                    <ResidentAvatar
                      src={portraitSrc}
                      name={resident.name}
                      alt={`${resident.name} thoughtfully pausing`}
                      className="w-full h-full rounded-full object-cover halo-ring-l3"
                      fallbackTextClass="text-[40px]"
                    />
                  )}
                </div>
              ) : (
                <>
                  <div
                    className={`speech-ring-3 absolute rounded-full border ${moodTheme.ringOuter}`}
                    aria-hidden="true"
                  />
                  <div
                    className={`speech-ring-2 absolute rounded-full border ${moodTheme.ringMid}`}
                    aria-hidden="true"
                  />
                  <div
                    className={`speech-ring-1 absolute rounded-full border ${moodTheme.ringInner}`}
                    aria-hidden="true"
                  />
                  <div className="relative">
                    {resident.portraitsByLevel ? (
                      <div
                        className={`relative w-[104px] h-[104px] sm:w-[120px] sm:h-[120px] xl:w-[140px] xl:h-[140px] rounded-full overflow-hidden transition-shadow duration-[450ms] ease-[ease] bg-primary-container ${moodTheme.portraitHalo}`}
                      >
                        {([1, 2, 3, 4] as MoodLevel[]).map((lvl) => (
                          <ResidentAvatar
                            key={lvl}
                            src={resident.portraitsByLevel![lvl]}
                            alt={
                              lvl === evaluator.moodLevel
                                ? `Portrait of ${resident.name}, age ${resident.age}`
                                : ""
                            }
                            ariaHidden={lvl !== evaluator.moodLevel}
                            name={resident.name}
                            className={`portrait-crossfade absolute inset-0 w-full h-full object-cover ${
                              lvl === evaluator.moodLevel
                                ? "opacity-100 z-10"
                                : "opacity-0 z-0 pointer-events-none"
                            }`}
                          />
                        ))}
                      </div>
                    ) : (
                      <ResidentAvatar
                        src={portraitSrc}
                        name={resident.name}
                        alt={`Portrait of ${resident.name}, age ${resident.age}`}
                        className={`w-[104px] h-[104px] sm:w-[120px] sm:h-[120px] xl:w-[140px] xl:h-[140px] rounded-full object-cover transition-all duration-[450ms] ${moodTheme.portraitHalo}`}
                        fallbackTextClass="text-[36px]"
                      />
                    )}
                    {/* Tiny 3-bar Equalizer Badge Driven by Real Web Audio --speech-amp */}
                    <div
                      className={`absolute -bottom-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container border shadow-sm ${
                        isRecording
                          ? "border-defensive/40"
                          : evaluator.moodLevel === 1
                          ? "border-defensive/30"
                          : evaluator.moodLevel >= 3
                          ? "border-success/25"
                          : "border-outline"
                      }`}
                      aria-label={
                        isRecording
                          ? "Microphone input active"
                          : playback.isPlaying
                          ? "Speaking audio active"
                          : "Audio ready"
                      }
                    >
                      {[1, 2, 3].map((bar) => (
                        <span
                          key={bar}
                          className={`w-1 rounded-full eq-bar-${bar} ${
                            isRecording || evaluator.moodLevel === 1
                              ? "bg-defensive"
                              : bar === 2 && evaluator.moodLevel === 2
                              ? "bg-warning"
                              : evaluator.moodLevel >= 3
                              ? "bg-success"
                              : "bg-primary"
                          }`}
                          style={{
                            height: bar === 2 ? "14px" : "10px",
                            opacity: playback.isPlaying || isRecording ? 1 : 0.48,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Spoken Caption Card with Inline Waveform Playback */}
            <div
              className={`relative w-full max-w-xl px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-[18px] bg-surface-container/95 border shadow-sm transition-colors ${moodTheme.captionBorder}`}
            >
              {isThinking ? (
                <div className="flex items-center justify-center gap-3 py-2">
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="w-2 h-2 rounded-full bg-outline-variant thinking-dot-1" />
                    <span className="w-2 h-2 rounded-full bg-outline-variant thinking-dot-2" />
                    <span className="w-2 h-2 rounded-full bg-outline-variant thinking-dot-3" />
                  </div>
                  <span className="text-[15px] italic text-on-surface-variant">
                    {resident.name} is thinking...
                  </span>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="font-quote font-normal italic text-[17px] sm:text-[19px] leading-[1.44] text-[#232E36] text-pretty">
                    &ldquo;{latestResidentTurn?.text || openingLine}&rdquo;
                  </p>

                  {/* Subtle Inline Waveform Playback Bar */}
                  <div className="pt-2 border-t border-outline-recessed flex items-center justify-between gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={handleReplayAudio}
                      disabled={isRecording || isThinking}
                      aria-label={isLatestResidentPlaying ? "Pause audio" : "Play audio"}
                      className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-primary-container text-primary hover:bg-primary hover:text-on-primary transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isLatestResidentPlaying ? (
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <div
                      className="flex-1 flex items-center justify-between gap-1 h-4"
                      aria-hidden="true"
                    >
                      {WAVEFORM_HEIGHTS.map((h, i) => {
                        const threshold = (i + 1) / WAVEFORM_HEIGHTS.length;
                        const active =
                          isLatestResidentPlaying && playback.progress >= threshold;
                        return (
                          <span
                            key={i}
                            className={`w-1 rounded-full transition-colors ${
                              active ? "bg-primary" : "bg-outline-variant/80"
                            }`}
                            style={{ height: `${h}px` }}
                          />
                        );
                      })}
                    </div>

                    <span className="text-[12px] font-medium text-on-surface-variant tabular-nums shrink-0">
                      {isLatestResidentPlaying
                        ? !playback.usingFallback && playback.duration > 0
                          ? `${formatClock(playback.currentTime)} / ${formatClock(playback.duration)}`
                          : "Playing"
                        : "Replay"}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Calm Live Recording Indicator + 5-bar Mic Level Meter */}
            {isRecording && (
              <div className="flex flex-col items-center gap-1 animate-rise-in">
                <div className="flex items-center gap-2.5 text-[12.5px] text-primary font-medium tabular-nums">
                  <div
                    className="flex items-end gap-0.5 h-3.5"
                    aria-hidden="true"
                  >
                    {[0.45, 0.75, 1, 0.7, 0.5].map((weight, idx) => {
                      const heightPx = Math.max(3, Math.round(3 + Math.min(1, micLevel * 1.4) * weight * 11));
                      return (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-[height] duration-75 ${
                            micLevel >= 0.03 ? "bg-primary" : "bg-outline-variant"
                          }`}
                          style={{ height: `${heightPx}px` }}
                        />
                      );
                    })}
                  </div>
                  <span>
                    Listening... speak naturally to {resident.name} · {formatClock(recordingSeconds)}
                  </span>
                </div>
                {quietMicHint && (
                  <p className="text-[11.5px] text-on-warning-container bg-warning-container/85 border border-warning/25 px-2.5 py-0.5 rounded-full" role="status">
                    Mic signal is very quiet—check your browser mic input
                  </p>
                )}
              </div>
            )}

            {/* Compact Inline Retry Notice for actual /api/turn dialogue failures only */}
            {errorMessage && (
              <div
                className="w-full max-w-xl px-3.5 py-1.5 rounded-[14px] bg-surface-recessed border border-outline text-on-surface-variant text-[12.5px] flex items-center justify-between gap-3 text-left"
                role="alert"
              >
                <span>{errorMessage.replace(/,?\s*or type your response\.?$/i, ".")}</span>
                <button
                  type="button"
                  onClick={onDismissError}
                  className="font-medium text-on-surface underline whitespace-nowrap shrink-0 cursor-pointer min-h-[36px]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>

          {/* Bottom Control Dock: Non-overlapping flex footer */}
          <div className="voice-dock relative z-20 w-full flex flex-col items-center gap-1.5 shrink-0 bg-surface-container/95 pt-1.5 pb-0.5">
            {isRecording && interimText && (
              <div
                className="w-full max-w-xl px-3.5 py-1.5 rounded-[14px] bg-primary-container/70 border border-primary/25 text-[12.5px] leading-[18px] text-on-primary-container animate-rise-in text-center"
                aria-live="polite"
              >
                <span className="font-semibold text-primary mr-1.5">Hearing:</span>
                <span className="italic">&ldquo;{interimText}&rdquo;</span>
              </div>
            )}
            {micBlocked && inputMode === "voice" ? (
              <div className="w-full max-w-xl flex flex-col items-center gap-1.5">
                <div
                  className="w-full rounded-[16px] bg-warning-container border border-warning/25 px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 shadow-sm"
                  role="status"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-surface-container/85 flex items-center justify-center text-on-warning-container shrink-0">
                      <MicOff className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <span className="text-[13px] font-medium text-on-warning-container leading-snug">
                      Microphone unavailable — allow access or switch to typing
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMicBlocked(false);
                      onChangeInputMode("text");
                    }}
                    className="min-h-[44px] px-4 py-1.5 rounded-full bg-surface-container border border-outline text-[12px] font-medium text-on-surface hover:bg-primary-container hover:text-on-primary-container whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Type Instead
                  </button>
                </div>
                <span className="text-[12px] text-on-surface-variant">
                  Calm fallback · Allow mic access anytime or continue by typing
                </span>
              </div>
            ) : inputMode === "text" ? (
              <form
                onSubmit={handleSubmitText}
                className="w-full max-w-xl flex flex-col items-center gap-1.5"
              >
                <div className="composer-pill w-full flex items-end gap-2 p-1.5 sm:p-2 rounded-[26px] bg-surface-recessed border border-outline focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition-all">
                  <button
                    type="button"
                    onClick={handleSwitchToVoice}
                    aria-label="Switch back to voice"
                    title="Switch back to voice"
                    className="w-11 h-11 rounded-full bg-surface-container border border-outline hover:bg-primary-container text-primary flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <Mic className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <textarea
                    ref={textInputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        submitDraft();
                      }
                    }}
                    disabled={isThinking || isGeneratingDebrief}
                    aria-label={`Reply to ${resident.name}`}
                    maxLength={2000}
                    placeholder={`Reply to ${resident.name}...`}
                    className="flex-1 min-w-0 max-h-[112px] resize-none bg-transparent border-0 px-2 py-2.5 text-[14px] leading-[20px] text-on-surface placeholder:text-on-surface-variant focus:ring-0 focus:outline-none disabled:opacity-60"
                  />

                  <button
                    type="submit"
                    disabled={!draft.trim() || isThinking || isGeneratingDebrief}
                    aria-label={`Send message to ${resident.name}`}
                    className="w-11 h-11 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-45 text-on-primary flex items-center justify-center shrink-0 shadow-sm transition-colors cursor-pointer"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="w-full flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-[11.5px] text-on-surface-variant">
                    Enter to send · Shift+Enter for newline · Mic switches back to voice
                  </span>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-surface-recessed border border-outline px-2 py-0.5">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={
                        volumeState.muted
                          ? "Unmute resident audio"
                          : "Mute resident audio"
                      }
                      aria-pressed={volumeState.muted}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-primary hover:bg-primary-container/60 transition-colors cursor-pointer"
                    >
                      <VolumeIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={volumePercent}
                      aria-label="Output volume"
                      aria-valuetext={volumeState.muted ? "Muted" : `${volumePercent}%`}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="w-16 accent-[#1F6F6B] cursor-pointer"
                    />
                    <span className="text-[11px] font-medium text-on-surface-variant tabular-nums w-8 text-right">
                      {volumeState.muted ? "Muted" : `${volumePercent}%`}
                    </span>
                  </div>
                </div>
              </form>
            ) : (
              <>
                {shortTapHint && (
                  <p
                    className="text-[12px] font-medium text-on-warning-container bg-warning-container border border-warning/25 px-3 py-1 rounded-full animate-rise-in"
                    role="status"
                  >
                    {shortTapHint}
                  </p>
                )}

                <div className="dock-pill w-full sm:w-auto max-w-full flex flex-wrap xl:flex-nowrap items-center justify-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 rounded-[24px] xl:rounded-full border border-outline-recessed">
                  <button
                    type="button"
                    aria-pressed={autoListen}
                    onClick={() => {
                      if (autoListen) {
                        setAutoListen(false);
                        cancelCurrentCapture();
                      } else {
                        setAutoListen(true);
                        void startRecording();
                      }
                    }}
                    disabled={isThinking || isGeneratingDebrief}
                    className={`min-h-[40px] rounded-full border px-2.5 sm:px-3 text-[11.5px] sm:text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      autoListen
                        ? "border-primary bg-primary-container text-on-primary-container"
                        : "border-outline bg-surface-container text-on-surface-variant hover:bg-primary-container/60"
                    }`}
                  >
                    Auto-Listen {autoListen ? "On" : "Off"}
                  </button>

                  <button
                    type="button"
                    onClick={handleReplayAudio}
                    disabled={isThinking || isRecording}
                    className="min-h-[40px] sm:min-h-[44px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-surface-container border border-outline hover:bg-primary-container/60 text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {isLatestResidentPlaying ? (
                      <RotateCcw
                        className="w-4 h-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Volume2
                        className="w-4 h-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="sm:hidden">
                      {isLatestResidentPlaying
                        ? `${Math.round(playback.progress * 100)}%`
                        : "Replay"}
                    </span>
                    <span className="hidden sm:inline tabular-nums">
                      {isLatestResidentPlaying
                        ? `Playing · ${formatClock(playback.currentTime)}`
                        : "Replay"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onPointerDown={handleMicPointerDown}
                    onPointerUp={handleMicPointerUp}
                    onPointerCancel={handleMicPointerUp}
                    onClick={handleMicClick}
                    disabled={isThinking || isGeneratingDebrief}
                    aria-label={
                      isRecording
                        ? "Stop speaking and send"
                        : "Click or hold to speak"
                    }
                    className={`mic-btn-68 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors select-none touch-none ${
                      isThinking
                        ? "mic-frosted-disabled text-on-surface-variant cursor-not-allowed"
                        : isRecording
                        ? "bg-defensive text-on-defensive mic-btn-recording"
                        : "bg-primary hover:bg-primary-hover text-on-primary"
                    }`}
                  >
                    {isRecording ? (
                      <Pause className="w-6 h-6" aria-hidden="true" />
                    ) : (
                      <Mic className="w-7 h-7" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      cancelCurrentCapture();
                      onChangeInputMode("text");
                    }}
                    className="min-h-[40px] sm:min-h-[44px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-surface-container border border-outline hover:bg-primary-container/60 text-on-surface-variant hover:text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Keyboard className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="sm:hidden">Type</span>
                    <span className="hidden sm:inline">Type instead</span>
                  </button>

                  {/* Accessible Device Output Volume / Mute Controller */}
                  <div className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 py-1 rounded-full bg-surface-container border border-outline">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={
                        volumeState.muted
                          ? "Unmute resident audio"
                          : "Mute resident audio"
                      }
                      aria-pressed={volumeState.muted}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-primary hover:bg-primary-container/60 transition-colors cursor-pointer shrink-0"
                    >
                      <VolumeIcon className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={volumePercent}
                      aria-label="Output volume"
                      aria-valuetext={volumeState.muted ? "Muted" : `${volumePercent}%`}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="w-16 sm:w-20 accent-[#1F6F6B] cursor-pointer"
                    />
                    <span className="text-[11px] font-medium text-on-surface-variant tabular-nums w-8 text-right shrink-0">
                      {volumeState.muted ? "Mute" : `${volumePercent}%`}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-[12.5px] font-medium text-on-surface">
                    {isThinking
                      ? "Mic locked during response"
                      : isRecording
                      ? "Release or click to finish speaking"
                      : "Click or Hold to Speak"}
                  </span>
                  <span className="text-[11.5px] text-on-surface-variant hidden lg:inline">
                    Spacebar to talk · Audio ready
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("inspector");
                      setMobileSheetOpen(true);
                    }}
                    className="lg:hidden mt-0.5 text-[12px] font-medium text-primary underline underline-offset-4 cursor-pointer min-h-[44px] inline-flex items-center"
                  >
                    {activeStep.short} · {evaluator.moodLabel} ({evaluator.trust}/10) · Inspector
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Desktop Right Panel: Transcript & Inspector (lg+ only) */}
        {desktopPanelOpen && (
          <aside
            className="hidden lg:flex bg-surface-container border border-outline rounded-[24px] carevoice-card flex-col justify-between overflow-hidden h-full min-h-0"
            aria-label="Session transcript and evaluator inspector"
          >
            {renderPanelContent(
              desktopFeedRef,
              desktopEndRef,
              desktopNearBottomRef
            )}
            {renderPanelFooter()}
          </aside>
        )}
      </main>

      {/* Mobile & Tablet Slide-Up Bottom Sheet Drawer (< lg) */}
      {mobileSheetOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Transcript and evaluator inspector drawer"
        >
          <button
            type="button"
            aria-label="Close transcript drawer"
            onClick={() => setMobileSheetOpen(false)}
            className="absolute inset-0 bg-[#1F2933]/35 backdrop-blur-[2px]"
          />

          <section className="relative z-10 w-full max-h-[78dvh] bg-surface-container rounded-t-[24px] border-t border-outline shadow-2xl flex flex-col overflow-hidden animate-sheet-slide-up">
            <div className="pt-3 pb-1 px-4 flex items-center justify-between shrink-0">
              <div className="w-11" aria-hidden="true" />
              <div
                className="w-10 h-1 rounded-full bg-outline-variant"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Close drawer"
                className="w-11 h-11 rounded-full bg-surface-recessed border border-outline flex items-center justify-center text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {renderPanelContent(
                mobileFeedRef,
                mobileEndRef,
                mobileNearBottomRef
              )}
            </div>
            {renderPanelFooter()}
          </section>
        </div>
      )}
      <SystemArchitectureModal
        open={architectureOpen}
        onClose={closeArchitecture}
      />
      <PolicyBasisModal policy={selectedPolicy} onClose={closePolicyModal} />
    </div>
  );
}
