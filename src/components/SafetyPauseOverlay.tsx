import { useEffect, useState } from "react";
import { ArrowRight, LogOut, Shield, Volume2 } from "lucide-react";
import {
  ActiveResidentId,
  DiagnosticAudioState,
  SafetyPauseContext,
  SpeechLocale,
} from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import { formatClock } from "../utils/simulationLogic";
import { voiceAudio } from "../utils/audio";
import { CareVoiceLogo } from "./CareVoiceLogo";

interface SafetyPauseOverlayProps {
  residentId: ActiveResidentId;
  elapsedSeconds: number;
  pauseContext: SafetyPauseContext;
  speechLocale: SpeechLocale;
  onDiagnosticAudioChange?: (state: Partial<DiagnosticAudioState>) => void;
  isGeneratingDebrief: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  onResumeSession: () => void;
  onExitToSummary: () => void;
}

export function SafetyPauseOverlay({
  residentId,
  elapsedSeconds,
  pauseContext,
  speechLocale,
  onDiagnosticAudioChange,
  isGeneratingDebrief,
  errorMessage,
  onDismissError,
  onResumeSession,
  onExitToSummary,
}: SafetyPauseOverlayProps) {
  const resident = RESIDENTS[residentId];
  const isTriggeredCheck = pauseContext.trigger === "safety-check";
  const [isSpeakingFacilitator, setIsSpeakingFacilitator] = useState(false);

  const facilitatorSpeech =
    pauseContext.facilitatorMessage ||
    `We have paused our conversation with ${resident.name} for a moment so you can catch your breath. Please step back whenever you need and reach out to your clinical trainer or educator.`;

  useEffect(() => {
    if (!isTriggeredCheck) return;
    let active = true;
    void voiceAudio.playAudioBase64(
      facilitatorSpeech,
      residentId,
      2,
      pauseContext.audioBase64 ?? null,
      pauseContext.audioMimeType ?? null,
      (st) => {
        if (active) {
          setIsSpeakingFacilitator(st.isPlaying);
          onDiagnosticAudioChange?.({
            tts: st.ttsEngine ?? (st.usingFallback ? "SpeechSynth" : "AudioClip"),
            ttsMs: st.ttsMs,
            ttsTurnId: st.ttsTurnId,
            ttsError: st.ttsError,
          });
        }
      },
      {
        isFacilitator: true,
        speechLocale,
        turnId: pauseContext.turnId,
      }
    );
    return () => {
      active = false;
      voiceAudio.stop();
    };
  }, [
    isTriggeredCheck,
    facilitatorSpeech,
    residentId,
    pauseContext.audioBase64,
    pauseContext.audioMimeType,
    pauseContext.turnId,
    speechLocale,
    onDiagnosticAudioChange,
  ]);

  const handleResume = () => {
    voiceAudio.stop();
    onResumeSession();
  };

  const handleExit = () => {
    voiceAudio.stop();
    onExitToSummary();
  };

  return (
    <div className="min-h-[100dvh] overflow-y-auto overflow-x-hidden flex flex-col safety-page safety-sanctuary-canvas">
      {/* Calm Sanctuary Top Bar */}
      <header className="w-full border-b border-facilitator-border bg-surface-container/90 backdrop-blur-md sticky top-0 z-30 shrink-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CareVoiceLogo />
            <span className="text-outline-variant hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="text-[13px] font-medium text-facilitator-accent truncate hidden sm:inline">
              Safety Pause · Facilitator Check-In
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-facilitator border border-facilitator-border text-[12px] font-medium text-on-facilitator tabular-nums">
              <span className="w-2 h-2 rounded-full bg-facilitator-accent shrink-0" aria-hidden="true" />
              <span>Paused · {formatClock(elapsedSeconds)}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Centered Out-of-Character Facilitator Card */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <section
          className="w-full max-w-[620px] bg-surface-container border border-facilitator-border rounded-[24px] carevoice-card p-6 sm:p-10 flex flex-col gap-6 animate-rise-in"
          aria-labelledby="safety-pause-heading"
        >
          <div className="flex flex-col items-center text-center gap-3">
            <div className="w-14 h-14 rounded-full bg-facilitator border border-facilitator-border text-facilitator-accent flex items-center justify-center">
              <Shield className="w-6 h-6" aria-hidden="true" />
            </div>

            <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-facilitator-accent">
              CONVERSATION PAUSED
            </span>

            <h1
              id="safety-pause-heading"
              className="font-headline text-[32px] sm:text-[42px] leading-[1.24] font-medium text-on-surface tracking-[-0.02em] text-balance"
            >
              {isTriggeredCheck
                ? "Let’s take a pause."
                : "A moment for you."}
            </h1>

            <p className="text-[15px] leading-[24px] text-on-surface-variant max-w-lg text-pretty">
              {isTriggeredCheck
                ? facilitatorSpeech
                : `Your timer with ${resident.name} is paused. Take your time. You can return when you feel ready or finish here.`}
            </p>

            {isTriggeredCheck && (
              <button
                type="button"
                onClick={() => {
                  if (isSpeakingFacilitator) {
                    voiceAudio.stop();
                    setIsSpeakingFacilitator(false);
                    return;
                  }
                  void voiceAudio.playAudioBase64(
                    facilitatorSpeech,
                    residentId,
                    2,
                    pauseContext.audioBase64 ?? null,
                    pauseContext.audioMimeType ?? null,
                    (st) => {
                      setIsSpeakingFacilitator(st.isPlaying);
                      onDiagnosticAudioChange?.({
                        tts: st.ttsEngine ?? (st.usingFallback ? "SpeechSynth" : "AudioClip"),
                        ttsMs: st.ttsMs,
                        ttsTurnId: st.ttsTurnId,
                        ttsError: st.ttsError,
                      });
                    },
                    {
                      isFacilitator: true,
                      speechLocale,
                      turnId: pauseContext.turnId,
                    }
                  );
                }}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-facilitator hover:bg-primary-container/60 border border-facilitator-border text-[12px] font-medium text-facilitator-accent transition-colors cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {isSpeakingFacilitator
                    ? "Facilitator speaking gently · Tap to pause"
                    : "Replay Facilitator Check-In"}
                </span>
              </button>
            )}
          </div>

          <div className="rounded-[16px] bg-facilitator border border-facilitator-border p-4 sm:p-5 flex flex-col gap-2">
            <span className="text-[12px] font-medium uppercase tracking-[0.05em] text-on-facilitator">
              {isTriggeredCheck ? "REACH OUT TO YOUR TRAINER" : "A LITTLE SUPPORT"}
            </span>
            <p className="text-[14px] leading-[22px] text-on-facilitator text-pretty">
              {isTriggeredCheck
                ? "You do not have to push through feeling overwhelmed. Please step away from the screen, take a slow breath, and reach out to your clinical trainer or educator for support."
                : "Aged-care conversations can feel emotionally charged even in practice. If you ever feel overwhelmed, pause and contact your clinical trainer or educator—slowing down is part of safe clinical judgment."}
            </p>
          </div>

          {errorMessage && (
            <div
              className="px-4 py-3 rounded-[14px] bg-warning-container border border-warning/30 text-on-warning-container text-[13px] flex items-center justify-between gap-3"
              role="alert"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={onDismissError}
                className="font-medium underline whitespace-nowrap shrink-0 cursor-pointer min-h-[36px]"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="pt-1 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleExit}
              disabled={isGeneratingDebrief}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full border border-facilitator-border bg-facilitator hover:bg-primary-container/60 disabled:opacity-50 text-on-facilitator text-[14px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {isGeneratingDebrief ? "Preparing Summary..." : "Exit & View Summary"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleResume}
              disabled={isGeneratingDebrief}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-7 py-3 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary text-[14px] font-medium cta-teal-glow whitespace-nowrap transition-colors cursor-pointer"
            >
              <span>Resume When Ready</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>

        </section>
      </main>
    </div>
  );
}
