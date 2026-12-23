import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  HelpCircle,
  MessageSquare,
  Mic,
} from "lucide-react";
import { ActiveResidentId, StudentRole } from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import { CareVoiceLogo } from "./CareVoiceLogo";
import { ResidentAvatar } from "./ResidentAvatar";
import { voiceAudio } from "../utils/audio";

interface ScenarioBriefProps {
  residentId: ActiveResidentId;
  studentRole: StudentRole;
  useTextFallback: boolean;
  isStartingSession?: boolean;
  startError?: string | null;
  onDismissStartError?: () => void;
  onToggleTextFallback: () => void;
  onChangeStudentRole: (role: StudentRole) => void;
  onOpenLibrary: () => void;
  onOpenHowItWorks: () => void;
  onOpenPortraitStudy: () => void;
  onStartSession: () => void;
}

type MicCapabilityState =
  | "checking"
  | "ready"
  | "prompt"
  | "denied"
  | "unavailable";

const ROLE_OPTIONS: Array<{ value: StudentRole; label: string }> = [
  { value: "unspecified", label: "Unspecified" },
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
];

export function ScenarioBrief({
  residentId,
  studentRole,
  useTextFallback,
  isStartingSession = false,
  startError = null,
  onDismissStartError,
  onToggleTextFallback,
  onChangeStudentRole,
  onOpenLibrary,
  onOpenHowItWorks,
  onOpenPortraitStudy,
  onStartSession,
}: ScenarioBriefProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [micState, setMicState] = useState<MicCapabilityState>("checking");
  const resident = RESIDENTS[residentId];

  const inspectMicrophone = useCallback(async (requestPrompt: boolean) => {
    if (typeof window === "undefined") return;
    const hasMediaRecorder = typeof MediaRecorder !== "undefined";
    const hasMediaDevices = Boolean(navigator.mediaDevices?.getUserMedia);

    if (!hasMediaRecorder || !hasMediaDevices) {
      setMicState("unavailable");
      return;
    }

    if (requestPrompt) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        setMicState("ready");
      } catch {
        setMicState("denied");
      }
      return;
    }

    if (navigator.permissions?.query) {
      try {
        const perm = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (perm.state === "granted") {
          setMicState("ready");
        } else if (perm.state === "denied") {
          setMicState("denied");
        } else {
          setMicState("prompt");
        }
        perm.onchange = () => {
          setMicState(
            perm.state === "granted"
              ? "ready"
              : perm.state === "denied"
              ? "denied"
              : "prompt"
          );
        };
        return;
      } catch {
        // Safari/iframe fallback below
      }
    }

    setMicState("prompt");
  }, []);

  useEffect(() => {
    void inspectMicrophone(false);
  }, [inspectMicrophone]);

  const micIndicator = (() => {
    if (useTextFallback) {
      return {
        dotClass: "bg-warning",
        label: "Text Composer Selected",
        showBars: false,
        canCheckMic: false,
      };
    }
    if (micState === "ready") {
      return {
        dotClass: "bg-success",
        label: "Microphone Ready",
        showBars: true,
        canCheckMic: false,
      };
    }
    if (micState === "denied") {
      return {
        dotClass: "bg-defensive",
        label: "Mic Access Blocked — Text Ready",
        showBars: false,
        canCheckMic: true,
      };
    }
    if (micState === "unavailable") {
      return {
        dotClass: "bg-warning",
        label: "Voice Unsupported Here — Text Ready",
        showBars: false,
        canCheckMic: false,
      };
    }
    if (micState === "checking") {
      return {
        dotClass: "bg-outline-variant",
        label: "Checking Microphone...",
        showBars: false,
        canCheckMic: false,
      };
    }
    return {
      dotClass: "bg-primary",
      label: "Microphone Available",
      showBars: true,
      canCheckMic: true,
    };
  })();

  return (
    <div className="min-h-[100dvh] overflow-y-auto overflow-x-hidden flex flex-col carevoice-canvas">
      {/* Top Header Bar */}
      <header className="w-full border-b border-outline bg-surface-container sticky top-0 z-30 shrink-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
          <CareVoiceLogo />

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden md:inline-flex items-center gap-2 text-[13px] font-medium text-on-surface-variant whitespace-nowrap">
              Fictional Training Simulation · No Real Data
            </span>

            <button
              type="button"
              onClick={onOpenHowItWorks}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 rounded-full bg-surface-recessed hover:bg-primary-container/60 border border-outline text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>How It Works</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-start sm:justify-center px-4 sm:px-6 pt-5 pb-28 sm:py-8 gap-4">
        <section
          className="w-full max-w-[760px] bg-surface-container border border-outline rounded-[22px] sm:rounded-[24px] carevoice-card p-5 sm:p-8 flex flex-col gap-5 sm:gap-6 animate-rise-in"
          aria-labelledby="scenario-heading"
        >
          {/* 1. Eyebrow, Heading & Desktop Switch Resident */}
          <div className="flex flex-col items-center text-center sm:items-stretch sm:text-left gap-1.5">
            <span className="text-[12px] leading-[16px] font-medium uppercase tracking-[0.06em] text-primary">
              Aged-Care Simulation
            </span>
            <div className="flex flex-wrap items-center justify-center sm:justify-between gap-3">
              <h1
                id="scenario-heading"
                className="font-headline text-[26px] sm:text-[30px] leading-[1.24] font-medium tracking-[-0.02em] text-on-surface text-balance"
              >
                Speaking with {resident.name}
              </h1>
              <button
                type="button"
                onClick={onOpenLibrary}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full bg-surface-recessed hover:bg-primary-container/70 border border-outline text-primary text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <span>Switch Resident</span>
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 2. Resident Portrait Strip */}
          <div className="flex flex-col items-center text-center sm:text-left sm:flex-row sm:items-center gap-3.5 sm:gap-4 p-4 sm:p-5 rounded-[16px] bg-surface-recessed border border-outline">
            <div className="w-20 h-20 sm:w-[76px] sm:h-[76px] rounded-full overflow-hidden shrink-0 portrait-ring-calibrated bg-primary-container flex items-center justify-center">
              <ResidentAvatar
                src={resident.avatar}
                name={resident.name}
                alt={`Portrait of ${resident.name}, age ${resident.age}`}
                className="w-full h-full object-cover"
                fallbackTextClass="text-[26px]"
              />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-[13px] font-medium text-on-surface-variant">
                <span>{resident.room}</span>
                <span aria-hidden="true">·</span>
                <span>{resident.scenarioTitle}</span>
              </div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[13px] text-on-surface">
                <span>Age {resident.age}</span>
                <span className="text-outline-variant" aria-hidden="true">
                  ·
                </span>
                <span>{resident.conditionLabel}</span>
                <span className="text-outline-variant" aria-hidden="true">
                  ·
                </span>
                <span className="text-on-warning-container font-medium">
                  {resident.moodChipDefault}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Single 1-Line Scenario Prompt */}
          <p className="text-[15px] sm:text-[16px] leading-[24px] sm:leading-[26px] text-on-surface-variant text-center sm:text-left text-pretty">
            {resident.briefPrompt}
          </p>

          {/* 4. Three Focus Goals */}
          <div
            className="flex flex-wrap items-center justify-center sm:grid sm:grid-cols-3 gap-2 sm:gap-3"
            role="list"
            aria-label="Session focus goals"
          >
            <div
              role="listitem"
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 sm:py-2.5 rounded-full bg-primary-container/60 border border-outline text-[13px] font-medium text-on-surface whitespace-nowrap"
            >
              <MessageSquare className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              <span>Communication</span>
            </div>
            <div
              role="listitem"
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 sm:py-2.5 rounded-full bg-primary-container/60 border border-outline text-[13px] font-medium text-on-surface whitespace-nowrap"
            >
              <Check className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              <span>Consent</span>
            </div>
            <div
              role="listitem"
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 sm:py-2.5 rounded-full bg-primary-container/60 border border-outline text-[13px] font-medium text-on-surface whitespace-nowrap"
            >
              <Heart className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              <span>Dignity</span>
            </div>
          </div>

          {/* 5. Real Browser Mic Check Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-5 py-3 rounded-[16px] sm:rounded-full bg-surface-recessed border border-outline">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${micIndicator.dotClass}`}
                  aria-hidden="true"
                />
                <span className="text-[13px] font-medium text-on-surface truncate">
                  {micIndicator.label}
                </span>
              </div>

              {micIndicator.showBars && (
                <div
                  className="hidden min-[440px]:flex items-end gap-1 h-5 px-2.5 py-1 rounded-full bg-surface-container border border-outline shrink-0"
                  aria-hidden="true"
                >
                  {[0, 0.15, 0.3, 0.45, 0.6, 0.25].map((delay, i) => (
                    <span
                      key={i}
                      className="level-bar w-1 h-3 rounded-full bg-success"
                      style={{ animationDelay: `${delay}s` }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {micIndicator.canCheckMic && (
                <button
                  type="button"
                  onClick={() => void inspectMicrophone(true)}
                  className="text-[13px] font-medium text-on-surface-variant hover:text-primary underline underline-offset-4 whitespace-nowrap cursor-pointer min-h-[36px] inline-flex items-center"
                >
                  Check Mic
                </button>
              )}

              <button
                type="button"
                onClick={onToggleTextFallback}
                className="text-[13px] font-medium text-primary hover:text-primary-hover underline underline-offset-4 whitespace-nowrap cursor-pointer min-h-[36px] inline-flex items-center"
              >
                {useTextFallback ? "Use mic instead" : "Switch to text fallback"}
              </button>
            </div>
          </div>

          {startError && (
            <div
              className="px-4 py-3 rounded-[14px] bg-warning-container border border-warning/30 text-on-warning-container text-[13px] flex items-center justify-between gap-3"
              role="alert"
            >
              <span>{startError}</span>
              {onDismissStartError && (
                <button
                  type="button"
                  onClick={onDismissStartError}
                  className="font-medium underline whitespace-nowrap shrink-0 cursor-pointer min-h-[36px]"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}

          {/* 6. Primary CTA Row + Collapsed Options Toggle */}
          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                voiceAudio.unlockAudioContext();
                onStartSession();
              }}
              disabled={isStartingSession}
              className="hidden sm:inline-flex items-center justify-center gap-2.5 px-8 py-4 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-60 text-on-primary text-[15px] font-medium cta-teal-glow whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Mic className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>
                {isStartingSession
                  ? "Preparing Session..."
                  : useTextFallback
                  ? "Start Text Conversation"
                  : "Start Voice Conversation"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setOptionsOpen((prev) => !prev)}
              aria-expanded={optionsOpen}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-surface-recessed hover:bg-primary-container/50 border border-outline text-on-surface-variant hover:text-on-surface text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <span>Options</span>
              {optionsOpen ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Collapsed Options Drawer: Student Role (Unspecified | Female | Male) */}
          {optionsOpen && (
            <div className="pt-4 border-t border-outline flex flex-col gap-3.5 animate-rise-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-[14px] bg-surface-recessed border border-outline">
                <span className="text-[13px] font-medium text-on-surface-variant">
                  Student Role (privacy cues):
                </span>
                <div
                  className="inline-flex flex-wrap items-center p-1 rounded-[14px] sm:rounded-full bg-surface-container/70 border border-outline gap-1"
                  role="radiogroup"
                  aria-label="Student Role"
                >
                  {ROLE_OPTIONS.map((opt) => {
                    const active = studentRole === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChangeStudentRole(opt.value)}
                        className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? "bg-surface-container text-primary border border-outline shadow-sm"
                            : "text-on-surface-variant hover:text-on-surface border border-transparent"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {residentId === "margaret" && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
                  <span className="text-[12px] text-on-surface-variant">
                    Inspect Margaret&apos;s emotional expression portraits across trust levels L1–L4.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenPortraitStudy}
                    className="text-[12px] font-medium text-primary hover:text-primary-hover underline underline-offset-4 whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer min-h-[36px] inline-flex items-center"
                  >
                    View Portrait Study
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <footer className="text-center flex flex-col gap-1">
          <p className="text-[12px] font-medium text-on-surface-variant tabular-nums">
            Est. 3–5 min · Audio stays session-local
          </p>
          <p className="md:hidden text-[12px] text-on-surface-variant">
            Fictional Training Simulation · No Real Data
          </p>
        </footer>
      </main>

      {/* Mobile Sticky Bottom CTA Bar (< sm) */}
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-20 bg-surface/95 backdrop-blur-md border-t border-outline px-4 py-3">
        <button
          type="button"
          onClick={() => {
            voiceAudio.unlockAudioContext();
            onStartSession();
          }}
          disabled={isStartingSession}
          className="w-full min-h-[50px] rounded-full bg-primary hover:bg-primary-hover disabled:opacity-60 text-on-primary text-[15px] font-medium cta-teal-glow flex items-center justify-center gap-2 cursor-pointer"
        >
          <Mic className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>
            {isStartingSession
              ? "Preparing Session..."
              : useTextFallback
              ? "Start Text Conversation"
              : "Start Voice Conversation"}
          </span>
        </button>
      </div>
    </div>
  );
}
