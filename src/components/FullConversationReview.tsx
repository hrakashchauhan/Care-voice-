import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  FileText,
  Pause,
  RotateCcw,
  Volume2,
} from "lucide-react";
import {
  ActiveResidentId,
  MemoryFact,
  SpeechLocale,
  StudentRole,
  TranscriptTurn,
} from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import {
  filterTimelineTurns,
  formatShortDuration,
  TimelineFilter,
} from "../utils/simulationLogic";
import { voiceAudio } from "../lib/audio";
import { ResidentAvatar } from "./ResidentAvatar";

interface FullConversationReviewProps {
  residentId: ActiveResidentId;
  durationSeconds: number;
  transcript: TranscriptTurn[];
  memoryFacts: MemoryFact[];
  finalTrust: number;
  safetyStatus: "Clear" | "Check-In";
  speechLocale?: SpeechLocale;
  studentRole?: StudentRole;
  onBackToDebrief: () => void;
  onPracticeAgain: () => void;
}

const FACT_CATEGORY_META: Record<
  MemoryFact["type"],
  { label: string; dotClass: string; chipClass: string }
> = {
  comfort: {
    label: "Comfort Offered",
    dotClass: "bg-warning",
    chipClass: "bg-surface-recessed border-outline-recessed text-on-surface",
  },
  student: {
    label: "Student Detail",
    dotClass: "bg-primary",
    chipClass: "bg-surface-recessed border-outline-recessed text-on-surface",
  },
  concern: {
    label: "Resident Concern",
    dotClass: "bg-[#C26356]",
    chipClass: "bg-surface-recessed border-outline-recessed text-on-surface",
  },
};

function findMatchingRecallTurn(
  factText: string,
  transcript: TranscriptTurn[]
): number | null {
  const needle = factText.trim().toLowerCase();
  if (!needle) return null;
  let residentStep = 0;
  for (const turn of transcript) {
    if (turn.speaker === "resident" && !turn.isFacilitator) {
      residentStep += 1;
    }
    const label = turn.memoryCheckLabel?.trim().toLowerCase();
    if (!label) continue;
    if (
      label === needle ||
      label.includes(needle) ||
      needle.includes(label)
    ) {
      return residentStep > 0 ? residentStep : 1;
    }
  }
  return null;
}

export function FullConversationReview({
  residentId,
  durationSeconds,
  transcript,
  memoryFacts,
  finalTrust,
  safetyStatus,
  speechLocale = "en-AU",
  studentRole = "unspecified",
  onBackToDebrief,
  onPracticeAgain,
}: FullConversationReviewProps) {
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [playingTurnId, setPlayingTurnId] = useState<string | null>(null);
  const resident = RESIDENTS[residentId];

  const turningTurns = useMemo(
    () => filterTimelineTurns(transcript, "turning"),
    [transcript]
  );

  const memoryTurns = useMemo(
    () =>
      transcript.filter((turn) =>
        Boolean(
          turn.isMemoryCheck ||
            (turn.memoryCheckLabel && turn.memoryCheckLabel.trim().length > 0)
        )
      ),
    [transcript]
  );

  const filteredTurns = useMemo(() => {
    if (filter === "all") return transcript;
    if (filter === "turning") return turningTurns;
    return memoryTurns;
  }, [filter, transcript, turningTurns, memoryTurns]);

  const filterTabs: Array<{
    key: TimelineFilter;
    label: string;
    count: number;
  }> = [
    { key: "all", label: "All", count: transcript.length },
    { key: "turning", label: "Turning Points", count: turningTurns.length },
    { key: "memory", label: "Memory", count: memoryTurns.length },
  ];

  useEffect(() => {
    return () => {
      voiceAudio.stop();
    };
  }, []);

  const handleToggleTurnReplay = (turn: TranscriptTurn) => {
    voiceAudio.unlockAudioContext();
    if (playingTurnId === turn.id) {
      voiceAudio.stop();
      setPlayingTurnId(null);
      return;
    }

    setPlayingTurnId(turn.id);
    void voiceAudio.replayTurnAudio(
      turn.id,
      turn.text,
      residentId,
      turn.moodLevel,
      (st) => {
        if (!st.isPlaying) {
          setPlayingTurnId((curr) => (curr === turn.id ? null : curr));
        } else {
          setPlayingTurnId(turn.id);
        }
      },
      {
        voiceStyleCue: turn.voiceStyleCue,
        isFacilitator: Boolean(turn.isFacilitator),
        speechLocale,
      }
    );
  };

  const handleToggleStudentReplay = (turn: TranscriptTurn) => {
    if (playingTurnId === turn.id) {
      voiceAudio.stop();
      setPlayingTurnId(null);
      return;
    }

    setPlayingTurnId(turn.id);
    const gender =
      studentRole === "female" || studentRole === "male"
        ? studentRole
        : undefined;

    void voiceAudio.replayStudentTurn(turn.studentAudioId, turn.text, {
      locale: speechLocale,
      gender,
      onState: (st) => {
        if (!st.isPlaying) {
          setPlayingTurnId((curr) => (curr === turn.id ? null : curr));
        } else {
          setPlayingTurnId(turn.id);
        }
      },
    });
  };

  const handleExportPdf = () => {
    window.print();
  };

  return (
    <div className="review-page min-h-[100dvh] overflow-y-auto overflow-x-hidden flex flex-col carevoice-canvas">
      {/* Header Bar */}
      <header className="w-full border-b border-outline bg-surface-container sticky top-0 z-30 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              aria-label="Back to Feedback"
              onClick={() => {
                voiceAudio.stop();
                onBackToDebrief();
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-recessed text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Back</span>
              <span className="hidden sm:inline">Back to Feedback</span>
            </button>
            <span
              className="text-outline-variant shrink-0 hidden md:inline"
              aria-hidden="true"
            >
              /
            </span>
            <h1 className="font-headline text-[19px] sm:text-[20px] font-medium text-on-surface tracking-tight truncate hidden md:block">
              Full Conversation Review
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              className="hidden lg:inline-flex items-center p-1 rounded-full bg-surface-recessed border border-outline-recessed"
              role="tablist"
              aria-label="Filter conversation moments"
            >
              {filterTabs.map((tab) => {
                const active = filter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(tab.key)}
                    className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap tabular-nums transition-colors cursor-pointer ${
                      active
                        ? "bg-surface-container text-on-surface shadow-sm"
                        : "text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              aria-label="Export PDF"
              onClick={handleExportPdf}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-full border border-outline-variant bg-surface-container hover:bg-surface-recessed text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <FileText
                className="w-4 h-4 text-primary shrink-0"
                aria-hidden="true"
              />
              <span className="sm:hidden">PDF</span>
              <span className="hidden sm:inline">Export PDF</span>
            </button>

            <button
              type="button"
              aria-label="Practice Again"
              onClick={() => {
                voiceAudio.stop();
                onPracticeAgain();
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[12px] sm:text-[13px] font-medium whitespace-nowrap shadow-sm transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Again</span>
              <span className="hidden sm:inline">Practice Again</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile / Tablet Filter Strip */}
      <div className="lg:hidden px-4 pt-4">
        <div
          className="grid grid-cols-3 p-1 rounded-full bg-surface-recessed border border-outline-recessed max-w-md mx-auto"
          role="tablist"
          aria-label="Filter conversation moments"
        >
          {filterTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter === tab.key}
              onClick={() => setFilter(tab.key)}
              className={`min-h-[44px] px-2 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap tabular-nums cursor-pointer ${
                filter === tab.key
                  ? "bg-surface-container text-on-surface shadow-sm"
                  : "text-on-surface-variant"
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      {/* Centered Two-Column Layout anchored to top */}
      <main className="flex-1 w-full max-w-[960px] mx-auto px-4 sm:px-6 pt-6 pb-8 grid grid-cols-1 lg:grid-cols-[68fr_32fr] gap-5 sm:gap-6 items-start content-start">
        <div className="review-intro lg:col-span-2">
          <span className="eyebrow">SESSION RECORD</span>
          <h2>The conversation, revisited.</h2>
          <p>
            Read back at your own pace. Notice what you said and how it was
            received.
          </p>
        </div>

        {/* Chronological Timeline */}
        <section
          className="bg-surface-container border border-outline rounded-[20px] sm:rounded-[24px] carevoice-card p-5 sm:p-8 flex flex-col gap-5"
          aria-label="Chronological conversation transcript"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-outline-recessed text-[12px] text-on-surface-variant">
            <span className="font-medium uppercase tracking-[0.04em]">
              Session Transcript · {resident.name} ({resident.room})
            </span>
            <span className="tabular-nums">
              {transcript.length} turns · {formatShortDuration(durationSeconds)}
            </span>
          </div>

          {filter === "memory" && memoryFacts.length > 0 && (
            <div className="rounded-[14px] bg-surface-recessed border border-outline-recessed p-3.5 flex flex-col gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-on-surface-variant">
                Captured Memory Anchors ({memoryFacts.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {memoryFacts.map((fact, idx) => {
                  const meta =
                    FACT_CATEGORY_META[fact.type] ?? FACT_CATEGORY_META.comfort;
                  const recallTurn = findMatchingRecallTurn(
                    fact.text,
                    transcript
                  );
                  return (
                    <span
                      key={`filter-fact-${fact.type}-${fact.text}-${idx}`}
                      className={`inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${
                        recallTurn !== null
                          ? "bg-warning-container/80 border-warning/30 text-on-warning-container"
                          : "bg-surface-container border-outline text-on-surface"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`}
                        aria-hidden="true"
                      />
                      <span className="text-on-surface-variant">
                        {meta.label}:
                      </span>
                      <span>{fact.text}</span>
                      {recallTurn !== null && (
                        <span className="font-semibold text-on-warning-container whitespace-nowrap">
                          · ★ Recalled
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {filteredTurns.length === 0 ? (
            <div className="py-10 text-center flex flex-col items-center gap-2">
              <p className="text-[14px] text-on-surface-variant">
                {transcript.length === 0
                  ? "No conversation turns were captured during this session."
                  : filter === "memory" && memoryFacts.length > 0
                  ? "No resident recall turns were flagged in the transcript yet, though captured memory cues appear above."
                  : "No moments match this filter in your session yet."}
              </p>
              {transcript.length > 0 && filter !== "all" && (
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className="text-[13px] font-medium text-primary underline underline-offset-4 cursor-pointer min-h-[44px]"
                >
                  Show all moments
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {filteredTurns.map((turn) => {
                if (turn.speaker === "student") {
                  const hasDelta = typeof turn.trustDelta === "number";
                  const deltaVal = turn.trustDelta ?? 0;
                  const deltaClass =
                    deltaVal > 0
                      ? "bg-success-container text-on-success-container border-success/20"
                      : deltaVal < 0
                      ? "bg-defensive-container text-on-defensive-container border-defensive/20"
                      : "bg-surface-recessed text-on-surface-variant border-outline";
                  const isPlayingStudent = playingTurnId === turn.id;

                  return (
                    <div
                      key={turn.id}
                      className="flex flex-col items-end gap-1.5 animate-rise-in"
                    >
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {turn.isTurningPoint && (
                          <span className="text-[12px] font-medium text-on-success-container text-right">
                            Key Turning Point
                            {turn.turningPointLabel
                              ? ` · ${turn.turningPointLabel}`
                              : ""}
                          </span>
                        )}
                        {hasDelta && (
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[11px] font-medium tabular-nums ${deltaClass}`}
                          >
                            {deltaVal > 0 ? `+${deltaVal}` : deltaVal}
                          </span>
                        )}
                      </div>
                      <div
                        className={`max-w-md px-4 py-3 rounded-[14px] bg-primary-container text-on-primary-container ${
                          turn.isTurningPoint ? "border border-primary/20" : ""
                        }`}
                      >
                        <p className="text-[14px] leading-[22px] text-pretty">
                          {turn.text}
                        </p>
                      </div>
                      <div className="flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleToggleStudentReplay(turn)}
                          aria-label={
                            isPlayingStudent
                              ? "Stop audio replay"
                              : "Replay your turn audio"
                          }
                          className="no-print inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-recessed hover:bg-primary-container border border-outline text-[11px] font-medium text-primary cursor-pointer"
                        >
                          {isPlayingStudent ? (
                            <Pause className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Volume2 className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{isPlayingStudent ? "Playing" : "Replay"}</span>
                        </button>
                        <span className="text-[12px] text-on-surface-variant tabular-nums">
                          You · {turn.timestamp}
                        </span>
                      </div>
                    </div>
                  );
                }

                const isPlaying = playingTurnId === turn.id;
                const memoryLabel = turn.memoryCheckLabel?.trim();
                const showMemoryBadge = Boolean(
                  turn.isMemoryCheck || memoryLabel
                );

                if (turn.isFacilitator) {
                  return (
                    <div
                      key={turn.id}
                      className="flex items-start gap-2.5 animate-rise-in"
                    >
                      <div
                        className="w-7 h-7 rounded-full bg-facilitator border border-facilitator-border text-facilitator-accent flex items-center justify-center shrink-0 mt-1 text-[11px] font-medium"
                        aria-hidden="true"
                      >
                        F
                      </div>
                      <div className="flex flex-col items-start gap-1.5 min-w-0">
                        <span className="text-[12px] font-medium text-facilitator-accent">
                          Safety Pause · Simulation Facilitator
                        </span>
                        <div className="max-w-md px-4 py-3 rounded-[14px] bg-facilitator border border-facilitator-border text-on-facilitator shadow-sm">
                          <p className="text-[14px] leading-[22px] text-pretty">
                            {turn.text}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="text-[12px] text-on-surface-variant tabular-nums">
                            Facilitator · {turn.timestamp}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleTurnReplay(turn)}
                            aria-label={
                              isPlaying
                                ? "Stop audio replay"
                                : "Replay facilitator audio"
                            }
                            className="no-print inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-recessed hover:bg-primary-container border border-outline text-[11px] font-medium text-primary cursor-pointer"
                          >
                            {isPlaying ? (
                              <Pause className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{isPlaying ? "Playing" : "Replay"}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={turn.id}
                    className="flex items-start gap-2.5 animate-rise-in"
                  >
                    <ResidentAvatar
                      src={resident.avatar}
                      name={resident.name}
                      alt={resident.name}
                      className="w-7 h-7 rounded-full object-cover border border-outline shrink-0 mt-1"
                      fallbackTextClass="text-[11px]"
                    />
                    <div className="flex flex-col items-start gap-1.5 min-w-0">
                      {showMemoryBadge && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-warning-container border border-warning/25 text-[11px] font-medium text-on-warning-container">
                          ★ Memory Recalled
                          {memoryLabel ? ` · ${memoryLabel}` : ""}
                        </span>
                      )}
                      <div
                        className={`max-w-md px-4 py-3 rounded-[14px] bg-surface-container border text-on-surface shadow-sm ${
                          showMemoryBadge
                            ? "border-warning/35"
                            : "border-outline"
                        }`}
                      >
                        <p className="font-quote text-[14px] leading-[22px] text-pretty">
                          {turn.text}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-[12px] text-on-surface-variant tabular-nums">
                          {resident.name} · {turn.timestamp}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleToggleTurnReplay(turn)}
                          aria-label={
                            isPlaying
                              ? "Stop audio replay"
                              : `Replay ${resident.name} audio`
                          }
                          className="no-print inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-recessed hover:bg-primary-container border border-outline text-[11px] font-medium text-primary cursor-pointer"
                        >
                          {isPlaying ? (
                            <Pause className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Volume2 className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{isPlaying ? "Playing" : "Replay"}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Summary Sidebar */}
        <aside
          className="flex flex-col gap-5"
          aria-label="Session snapshot and memory anchors"
        >
          <div className="bg-surface-container border border-outline rounded-[20px] sm:rounded-[24px] carevoice-card p-5 sm:p-6 flex flex-col gap-4">
            <h2 className="text-[16px] font-medium text-on-surface">
              Session Snapshot
            </h2>

            <div className="flex flex-col">
              <div className="flex items-center justify-between py-2.5 border-b border-outline-recessed text-[13px]">
                <span className="text-on-surface-variant">Total turns</span>
                <span className="font-medium text-on-surface tabular-nums">
                  {transcript.length}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5 border-b border-outline-recessed text-[13px]">
                <span className="text-on-surface-variant">Duration</span>
                <span className="font-medium text-on-surface tabular-nums">
                  {formatShortDuration(durationSeconds)}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5 border-b border-outline-recessed text-[13px]">
                <span className="text-on-surface-variant">
                  {transcript.length ? "Final trust" : "Starting trust"}
                </span>
                <span className="font-medium text-on-success-container tabular-nums">
                  {finalTrust} / 10
                </span>
              </div>
              <div className="flex items-center justify-between pt-2.5 text-[13px]">
                <span className="text-on-surface-variant">Safety Checks</span>
                <span
                  className={`font-medium ${
                    safetyStatus === "Clear"
                      ? "text-on-success-container"
                      : "text-on-warning-container"
                  }`}
                >
                  {transcript.length === 0
                    ? "No turns assessed"
                    : safetyStatus === "Clear"
                    ? "No pause triggered"
                    : "Check-in"}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-surface-container border border-outline rounded-[20px] sm:rounded-[24px] carevoice-card p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-medium text-on-surface">
                Captured Memory Facts
              </h2>
              {memoryFacts.length > 0 && (
                <span className="text-[11px] font-medium text-on-surface-variant tabular-nums">
                  {memoryFacts.length}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2">
              {memoryFacts.length === 0 ? (
                <p className="text-[13px] text-on-surface-variant">
                  No specific memory facts captured in this session.
                </p>
              ) : (
                memoryFacts.map((fact, idx) => {
                  const meta =
                    FACT_CATEGORY_META[fact.type] ?? FACT_CATEGORY_META.comfort;
                  const recallTurn = findMatchingRecallTurn(
                    fact.text,
                    transcript
                  );

                  return (
                    <div
                      key={`${fact.type}-${fact.text}-${idx}`}
                      className={`flex flex-col gap-1.5 px-3 py-2.5 rounded-[12px] border text-[12px] ${
                        recallTurn !== null
                          ? "bg-warning-container/45 border-warning/30"
                          : meta.chipClass
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-on-surface-variant">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`}
                            aria-hidden="true"
                          />
                          <span>{meta.label}</span>
                        </span>
                        {recallTurn !== null && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-container border border-warning/25 text-[10px] font-semibold text-on-warning-container whitespace-nowrap">
                            ★ Recalled
                          </span>
                        )}
                      </div>
                      <div className="flex items-start gap-2 font-medium text-on-surface">
                        <Bookmark
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            fact.type === "concern"
                              ? "text-[#C26356]"
                              : "text-primary"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-pretty">{fact.text}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
