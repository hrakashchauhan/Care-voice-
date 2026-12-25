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
import {
  ActiveResidentId,
  MemoryFact,
  SavedDebriefRun,
  SpeechLocale,
  StudentRole,
} from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import { CareVoiceLogo } from "./CareVoiceLogo";
import { ResidentAvatar } from "./ResidentAvatar";
import { voiceAudio } from "../utils/audio";

interface ScenarioBriefProps {
  residentId: ActiveResidentId;
  studentRole: StudentRole;
  speechLocale: SpeechLocale;
  useTextFallback: boolean;
  isStartingSession?: boolean;
  startError?: string | null;
  onDismissStartError?: () => void;
  onToggleTextFallback: () => void;
  onChangeStudentRole: (role: StudentRole) => void;
  onChangeSpeechLocale: (locale: SpeechLocale) => void;
  onOpenLibrary: () => void;
  onOpenHowItWorks: () => void;
  onOpenPortraitStudy: () => void;
  onStartSession: () => void;
  unfinishedSession?: { residentId: ActiveResidentId; turns: number; moodLabel: string } | null;
  onResumeSession?: () => void;
  onStartFresh?: () => void;
  visitMemory?: "fresh" | "continue";
  onVisitMemoryChange?: (value: "fresh" | "continue") => void;
  priorMemoryFacts?: MemoryFact[];
  pastRuns?: SavedDebriefRun[];
  localRunCount?: number;
  onOpenSavedRun?: (run: SavedDebriefRun) => void;
  onClearLocalData?: () => void;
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
  useTextFallback,
  isStartingSession = false,
  startError = null,
  onDismissStartError,
  onToggleTextFallback,
  onChangeStudentRole,
  onChangeSpeechLocale,
  onOpenLibrary,
  onOpenHowItWorks,
  onOpenPortraitStudy,
  onStartSession,
  unfinishedSession = null,
  onResumeSession,
  onStartFresh,
  visitMemory = "fresh",
  onVisitMemoryChange,
  priorMemoryFacts = [],
  pastRuns = [],
  localRunCount,
  onOpenSavedRun,
  onClearLocalData,
}: ScenarioBriefProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showPastRuns, setShowPastRuns] = useState(false);
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [micState, setMicState] = useState<MicCapabilityState>("checking");
  const resident = RESIDENTS[residentId];
  const effectiveRunCount = localRunCount ?? pastRuns.length;
  const canContinueVisit = priorMemoryFacts.length > 0;
  const rolePrivacyHint = (() => {
    if (residentId === "arthur") {
      if (studentRole === "female") {
        return "Arthur is extra protective about modesty—closing the door and letting him hold his washcloth matters.";
      }
      if (studentRole === "male") {
        return "Arthur appreciates straightforward adult-to-adult respect and keeping his independence.";
      }
      return "Arthur responds strongly to unhurried, adult-to-adult privacy cues.";
    }
    if (studentRole === "male") {
      return "Margaret feels shy about physical modesty with a male carer unless warmly reassured on privacy.";
    }
    if (studentRole === "female") {
      return "Margaret still worries about feeling cold, exposed, and rushed, though privacy cues feel slightly easier.";
    }
    return "Margaret values calm privacy cues, keeping the door closed, and avoiding feeling exposed.";
  })();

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
  useEffect(() => {
    if (effectiveRunCount === 0) setShowPastRuns(false);
    if (effectiveRunCount === 0 && !unfinishedSession) setConfirmClearLocal(false);
  }, [effectiveRunCount, unfinishedSession]);
  useEffect(() => {
    if (!canContinueVisit && visitMemory === "continue") {
      onVisitMemoryChange?.("fresh");
    }
  }, [canContinueVisit, visitMemory, onVisitMemoryChange]);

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
            {unfinishedSession && <div className="rounded-xl border border-outline bg-surface-recessed p-3 text-sm">
              <p className="font-medium">Unfinished conversation with {RESIDENTS[unfinishedSession.residentId].name} ({unfinishedSession.turns} turns · {unfinishedSession.moodLabel})</p>
              <div className="mt-2 flex gap-3"><button className="text-button" type="button" onClick={onResumeSession}>Resume Session</button><button className="text-button" type="button" onClick={onStartFresh}>Start Fresh</button></div>
            </div>}
            <div className="brief-actions">
              <button className="primary-action" disabled={isStartingSession} onClick={begin}>
                {useTextFallback ? (
                  <MessageSquare size={18} aria-hidden="true" />
                ) : (
                  <Mic size={18} aria-hidden="true" />
                )}
                {startLabel}
                <ArrowUpRight size={19} aria-hidden="true" />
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
          {/* Collapsed Options Drawer */}
          {optionsOpen && (
            <div className="pt-4 border-t border-outline flex flex-col gap-3.5 animate-rise-in">
              <div className="flex flex-col gap-2 px-4 py-3 rounded-[14px] bg-surface-recessed border border-outline text-[13px] font-medium text-on-surface-variant">
                <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>Visit Memory</span>
                  <select
                    aria-label="Visit Memory"
                    value={visitMemory}
                    onChange={(event) =>
                      onVisitMemoryChange?.(
                        event.target.value as "fresh" | "continue"
                      )
                    }
                    className="min-h-10 rounded-lg border border-outline bg-surface-container px-3 text-on-surface"
                  >
                    <option value="fresh">Fresh Visit (Default)</option>
                    <option value="continue" disabled={!canContinueVisit}>
                      Continue Next Visit
                    </option>
                  </select>
                </label>
                <p className="text-[12px] font-normal text-on-surface-variant">
                  {!canContinueVisit
                    ? "Complete 1 session with captured cues to unlock multi-visit recall."
                    : visitMemory === "continue"
                    ? `Carries over ${priorMemoryFacts.length} ${priorMemoryFacts.length === 1 ? "cue" : "cues"}: ${priorMemoryFacts.map((f) => f.text).join(" · ")}`
                    : `${priorMemoryFacts.length} prior ${priorMemoryFacts.length === 1 ? "cue" : "cues"} ready if you switch to Continue Next Visit.`}
                </p>
              </div>
              <div className="flex flex-col gap-2 rounded-[14px] bg-surface-recessed border border-outline px-4 py-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Past Local Runs ({effectiveRunCount})</span>
                  <div className="flex flex-wrap items-center gap-3">
                    {pastRuns.length > 0 && (
                      <button
                        type="button"
                        className="text-button"
                        aria-expanded={showPastRuns}
                        onClick={() => setShowPastRuns((prev) => !prev)}
                      >
                        {showPastRuns ? "Hide saved debriefs" : "View saved debriefs"}
                      </button>
                    )}
                    {(effectiveRunCount > 0 || Boolean(unfinishedSession)) &&
                      onClearLocalData &&
                      (confirmClearLocal ? (
                        <span className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            className="text-[12px] font-semibold text-defensive hover:underline cursor-pointer min-h-[32px]"
                            onClick={() => {
                              setConfirmClearLocal(false);
                              onClearLocalData();
                            }}
                          >
                            Confirm clear
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setConfirmClearLocal(false)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setConfirmClearLocal(true)}
                        >
                          Clear Local Data
                        </button>
                      ))}
                  </div>
                </div>
                {pastRuns.length === 0 && (
                  <p className="text-[12px] text-on-surface-variant">
                    Completed sessions save locally in this browser.
                  </p>
                )}
                {showPastRuns && pastRuns.map((run) => {
                  const scoreValue =
                    typeof run.feedback?.overall_score === "number" &&
                    Number.isFinite(run.feedback.overall_score)
                      ? run.feedback.overall_score.toFixed(1)
                      : null;
                  return (
                    <details key={run.id} className="rounded-lg border border-outline bg-surface-container p-3">
                      <summary className="cursor-pointer font-medium flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {new Date(run.completedAt).toLocaleString()} · {run.summaryHeadline}
                        </span>
                        {scoreValue && (
                          <span className="rounded-full bg-primary-container border border-primary/20 px-2 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
                            {scoreValue} / 10
                          </span>
                        )}
                      </summary>
                      {run.keyTakeaway && (
                        <p className="mt-2 text-on-surface-variant">{run.keyTakeaway}</p>
                      )}
                      <ol className="mt-2 max-h-40 overflow-auto space-y-1 text-xs">
                        {run.transcript.map((turn, index) => (
                          <li key={`${run.id}-${index}`}>
                            <strong>{turn.speaker === "student" ? "You" : RESIDENTS[run.residentId].name}:</strong> {turn.text}
                          </li>
                        ))}
                      </ol>
                      {onOpenSavedRun && run.feedback && (
                        <div className="mt-3 pt-2 border-t border-outline-recessed flex justify-end">
                          <button
                            type="button"
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-full bg-primary-container hover:bg-primary/15 border border-primary/20 px-3 text-[12px] font-medium text-primary transition-colors cursor-pointer"
                            onClick={() => onOpenSavedRun(run)}
                          >
                            <span>Open Full Debrief</span>
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </details>
                  );
                })}
              </div>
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
              <div className="flex flex-col gap-2 px-4 py-3 rounded-[14px] bg-surface-recessed border border-outline">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                <p className="text-[12px] text-on-surface-variant">{rolePrivacyHint}</p>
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
          <span className="text-[11px] text-[#7A756D]"><ShieldCheck size={14} aria-hidden="true" /> Fictional Training Simulation • No Real Data</span>
          <p className="text-[11px] text-[#7A756D]">Use invented names only. Speech and text may be processed by voice and AI services.</p>
        </footer>
      </main>
      <div className="brief-mobile-action">
        <button className="primary-action" onClick={begin} disabled={isStartingSession}>
          {useTextFallback ? (
            <MessageSquare size={18} aria-hidden="true" />
          ) : (
            <Mic size={18} aria-hidden="true" />
          )}
          {startLabel}
          <ArrowUpRight size={19} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
