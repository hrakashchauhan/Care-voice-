import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  ShieldCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  HelpCircle,
  MessageSquare,
  Mic,
} from "lucide-react";
import { ActiveResidentId, SpeechLocale, StudentRole, TtsEngine } from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import { CareVoiceLogo } from "./CareVoiceLogo";
import { ResidentAvatar } from "./ResidentAvatar";
import { SimulationNotice } from "./SimulationNotice";
import { voiceAudio } from "../utils/audio";

interface ScenarioBriefProps {
  residentId: ActiveResidentId;
  studentRole: StudentRole;
  speechLocale: SpeechLocale;
  ttsEngine: TtsEngine;
  useTextFallback: boolean;
  isStartingSession?: boolean;
  startError?: string | null;
  onDismissStartError?: () => void;
  onToggleTextFallback: () => void;
  onChangeStudentRole: (role: StudentRole) => void;
  onChangeSpeechLocale: (locale: SpeechLocale) => void;
  onChangeTtsEngine: (engine: TtsEngine) => void;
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
  speechLocale,
  ttsEngine,
  useTextFallback,
  isStartingSession = false,
  startError = null,
  onDismissStartError,
  onToggleTextFallback,
  onChangeStudentRole,
  onChangeSpeechLocale,
  onChangeTtsEngine,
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

  const begin = () => {
    voiceAudio.unlockAudioContext();
    onStartSession();
  };
  const startLabel = isStartingSession ? "Preparing session…" :
    useTextFallback ? "Start Text Conversation" : "Start Voice Conversation";

  return (
    <div className="brief-page min-h-[100dvh] carevoice-canvas">
      <header className="app-header">
        <div className="brief-nav">
          <CareVoiceLogo />
          <span className="nav-context">A space to practise thoughtful care</span>
          <button className="quiet-button" type="button" onClick={onOpenHowItWorks}>
            <HelpCircle size={16} aria-hidden="true" /> How it works
          </button>
        </div>
      </header>
      <SimulationNotice />
      <main className="brief-main">
        <div className="brief-intro">
          <span className="eyebrow"><span className="eyebrow-line" /> THE CONVERSATION PRACTICE</span>
          <h1 id="scenario-heading">Good care begins{" "}<br />with a <em>conversation.</em></h1>
          <p>Listen closely. Offer a choice. Let trust grow at their pace.</p>
        </div>
        <section className="brief-layout" aria-labelledby="scenario-heading">
          <div className="resident-feature">
            <ResidentAvatar src={resident.avatar} name={resident.name}
              alt={"Portrait of " + resident.name + ", age " + resident.age}
              className="resident-feature-image" fallbackTextClass="text-6xl" />
            <span className="portrait-caption"><span /> Fictional resident</span>
            <div className="resident-feature-caption">
              <span className="eyebrow">MEET YOUR RESIDENT</span>
              <h2>{resident.name}<span>{resident.age}</span></h2>
              <p>{resident.conditionLabel} <span aria-hidden="true">·</span> {resident.room}</p>
            </div>
          </div>
          <div className="brief-details">
            <div className="brief-details-top">
              <span className="eyebrow">YOUR SCENARIO</span>
              <button className="text-button" type="button" onClick={onOpenLibrary}>
                Change resident <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
            <h2>Speaking with {resident.name}</h2>
            <span className="scenario-caption">{resident.scenarioTitle}<span />{resident.moodChipDefault}</span>
            <p className="brief-description">{resident.briefPrompt} You can pause at any time.</p>
            <div className="practice-focus" role="list" aria-label="Session focus goals">
              {[
                {Icon:MessageSquare, name:"Communication", hint:"Listen before you lead"},
                {Icon:Check, name:"Consent", hint:"Make space for a choice"},
                {Icon:Heart, name:"Dignity", hint:"Keep the person at the centre"},
              ].map(({Icon,name,hint}) => (
                <div role="listitem" key={name}>
                  <span className="focus-icon"><Icon size={17} strokeWidth={1.6} aria-hidden="true" /></span>
                  <div><strong>{name}</strong><span>{hint}</span></div>
                </div>
              ))}
            </div>
            <div className="brief-readiness" role="status">
              <span className={"w-2 h-2 rounded-full shrink-0 " + micIndicator.dotClass} aria-hidden="true" />
              <span>{micIndicator.label}</span>
              {micIndicator.canCheckMic && <button className="text-button" onClick={() => void inspectMicrophone(true)}>Check mic</button>}
            </div>
            {startError && <div className="brief-error" role="alert">
              <span>{startError}</span>
              {onDismissStartError && <button className="text-button" onClick={onDismissStartError}>Dismiss</button>}
            </div>}
            <div className="brief-actions">
              <button className="primary-action" disabled={isStartingSession} onClick={begin}>
                <Mic size={18} aria-hidden="true" />{startLabel}<ArrowUpRight size={19} aria-hidden="true" />
              </button>
              <div className="brief-secondary">
                <button className="text-button" onClick={onToggleTextFallback}>
                  {useTextFallback ? "Use voice instead" : "Prefer to type?"}
                </button>
                <button className="text-button" onClick={() => setOptionsOpen(prev=>!prev)} aria-expanded={optionsOpen}>
                  Options {optionsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </div>
            </div>
          {/* Collapsed Options Drawer: Student Role (Unspecified | Female | Male) */}
          {optionsOpen && (
            <div className="pt-4 border-t border-outline flex flex-col gap-3.5 animate-rise-in">
              <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-[14px] bg-surface-recessed border border-outline text-[13px] font-medium text-on-surface-variant">
                <span>Speech accent</span>
                <select
                  value={speechLocale}
                  onChange={(event) => onChangeSpeechLocale(event.target.value as SpeechLocale)}
                  className="min-h-10 rounded-lg border border-outline bg-surface-container px-3 text-on-surface"
                >
                  <option value="en-AU">English · Australia</option>
                  <option value="en-IN">English · India</option>
                  <option value="hi-IN">Hindi · India</option>
                </select>
              </label>
              <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-[14px] bg-surface-recessed border border-outline text-[13px] font-medium text-on-surface-variant">
                <span>Resident voice</span>
                <select
                  value={ttsEngine}
                  onChange={(event) => onChangeTtsEngine(event.target.value as TtsEngine)}
                  className="min-h-10 rounded-lg border border-outline bg-surface-container px-3 text-on-surface"
                >
                  <option value="system">System voice</option>
                  <option value="kokoro">Kokoro · download on first use</option>
                </select>
              </label>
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

          </div>
        </section>
        <footer className="brief-footer">
          <span><ShieldCheck size={15} aria-hidden="true" /> A fictional scenario. A real chance to practise.</span>
          <p>Use invented names only. Speech and text may be processed by voice and AI services.</p>
        </footer>
      </main>
      <div className="brief-mobile-action">
        <button className="primary-action" onClick={begin} disabled={isStartingSession}>
          <Mic size={18} aria-hidden="true" />{startLabel}<ArrowUpRight size={19} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
