import {
  CheckCircle2,
  Lightbulb,
  MessageSquare,
  RotateCcw,
  Shield,
  Sparkles,
} from "lucide-react";
import {
  ActiveResidentId,
  DebriefReportData,
  FeedbackPillar,
  TranscriptTurn,
} from "../types/carevoice";
import { RESIDENTS } from "../data/residents";
import {
  buildTrustCurve,
  formatReadableDuration,
  getMoodShortLabel,
} from "../utils/simulationLogic";
import { CareVoiceLogo } from "./CareVoiceLogo";
import { ResidentAvatar } from "./ResidentAvatar";
import { SimulationNotice } from "./SimulationNotice";

interface DebriefReportProps {
  residentId: ActiveResidentId;
  durationSeconds: number;
  transcript: TranscriptTurn[];
  report: DebriefReportData | null;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  onViewTranscript: () => void;
  onPracticeAgain: () => void;
}

export function DebriefReport({
  residentId,
  durationSeconds,
  transcript,
  report,
  isLoading = false,
  errorMessage = null,
  onRetry,
  onViewTranscript,
  onPracticeAgain,
}: DebriefReportProps) {
  const resident = RESIDENTS[residentId];
  const residentTurns = transcript.filter((t) => t.speaker === "resident");
  const trustPoints = [
    resident.initialTrust,
    ...residentTurns.map((t) => t.trust),
  ];
  const startTrust = trustPoints[0] ?? resident.initialTrust;
  const endTrust = trustPoints[trustPoints.length - 1] ?? startTrust;
  const delta = endTrust - startTrust;
  const { coords, linePath, areaPath } = buildTrustCurve(trustPoints, {
    left: 34,
    right: 246,
    top: 14,
    bottom: 70,
  });

  const getTrustLevelCode = (trust: number): string => {
    if (trust <= 2) return "L1";
    if (trust <= 5) return "L2";
    if (trust <= 8) return "L3";
    return "L4";
  };

  const levelBands = [
    { label: "L4", trust: 9, color: "#1B7A5E" },
    { label: "L3", trust: 6, color: "#1F6F6B" },
    { label: "L2", trust: 3, color: "#D97706" },
    { label: "L1", trust: 1, color: "#B45348" },
  ].map((band) => ({
    ...band,
    y: Number((70 - (band.trust / 10) * (70 - 14)).toFixed(1)),
  }));

  const categoryIcon = (category: string) => {
    if (category === "Consent") return <CheckCircle2 className="w-4 h-4" aria-hidden="true" />;
    if (category === "Dignity") return <Shield className="w-4 h-4" aria-hidden="true" />;
    return <MessageSquare className="w-4 h-4" aria-hidden="true" />;
  };

  const pillarList: Array<{ key: "communication" | "consent" | "dignity"; title: string; data: FeedbackPillar }> =
    report
      ? [
          { key: "communication", title: "Communication", data: report.pillars.communication },
          { key: "consent", title: "Consent", data: report.pillars.consent },
          { key: "dignity", title: "Dignity", data: report.pillars.dignity },
        ]
      : [];

  return (
    <div className="debrief-page min-h-[100dvh] overflow-y-auto overflow-x-hidden flex flex-col carevoice-canvas">
      {/* Top Header Bar */}
      <header className="w-full border-b border-outline bg-surface-container sticky top-0 z-30 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <CareVoiceLogo />
            <span className="text-outline-variant hidden md:inline" aria-hidden="true">
              /
            </span>
            <span className="text-[13px] font-medium text-on-surface-variant truncate hidden md:inline">
              Session Debrief · {resident.name}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              aria-label="View Full Transcript"
              onClick={onViewTranscript}
              disabled={isLoading}
              className="min-h-[44px] inline-flex items-center justify-center px-3.5 sm:px-4 py-2 rounded-full border border-outline-variant bg-surface-container hover:bg-surface-recessed disabled:opacity-50 text-on-surface text-[12px] sm:text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <span className="sm:hidden">Transcript</span>
              <span className="hidden sm:inline">View Full Transcript</span>
            </button>

            <button
              type="button"
              aria-label="Practice Again"
              onClick={onPracticeAgain}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-5 py-2 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[12px] sm:text-[13px] font-medium whitespace-nowrap shadow-sm transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Again</span>
              <span className="hidden sm:inline">Practice Again</span>
            </button>
          </div>
        </div>
        <SimulationNotice />
      </header>

      {/* Calm Editorial Skeleton Shimmer Loading State */}
      {isLoading || (!report && Boolean(errorMessage)) ? (
        <main
          className="flex-1 w-full max-w-[980px] mx-auto px-4 sm:px-6 py-6 sm:py-10 flex flex-col gap-5 sm:gap-6"
          aria-busy={isLoading}
        >
          {errorMessage && !isLoading ? (
            <section className="empty-reflection bg-surface-container border border-outline rounded-[24px] carevoice-card p-6 sm:p-8 flex flex-col items-center text-center gap-4">
              <h1 className="font-headline text-[24px] font-medium text-on-surface">
                Unable to prepare debrief feedback
              </h1>
              <p className="text-[14px] text-on-surface-variant max-w-md">{errorMessage}</p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="min-h-[44px] px-6 py-2.5 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[14px] font-medium cursor-pointer"
                  >
                    Try Again
                  </button>
                )}
                <button
                  type="button"
                  onClick={onViewTranscript}
                  className="min-h-[44px] px-5 py-2.5 rounded-full border border-outline bg-surface-recessed text-on-surface text-[14px] font-medium cursor-pointer"
                >
                  View Transcript
                </button>
              </div>
            </section>
          ) : (
            <>
              <section className="bg-surface-container border border-outline rounded-[24px] carevoice-card p-6 sm:p-8 flex flex-col gap-5 animate-rise-in">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full skeleton-shimmer border border-outline shrink-0" />
                  <div className="flex flex-col gap-2 min-w-0 flex-1">
                    <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary">
                      Preparing Debrief · {resident.name}
                    </span>
                    <h1 className="font-headline text-[24px] sm:text-[30px] leading-[1.2] font-medium text-on-surface tracking-[-0.02em]">
                      Reflecting on your conversation...
                    </h1>
                  </div>
                </div>
                <p className="text-[14px] text-on-surface-variant">
                  Reviewing your wording, permission checks, and {resident.name}&apos;s comfort milestones across {formatReadableDuration(durationSeconds)}.
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.95fr] gap-5 pt-1">
                  <div className="flex flex-col gap-3">
                    <div className="h-4 w-11/12 rounded-full skeleton-shimmer" />
                    <div className="h-4 w-9/12 rounded-full skeleton-shimmer" />
                    <div className="h-16 w-full rounded-[14px] skeleton-shimmer mt-1" />
                  </div>
                  <div className="h-36 rounded-[16px] skeleton-shimmer border border-outline-recessed" />
                </div>
              </section>

              <section className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
                {[1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="bg-surface-container border border-outline rounded-[20px] p-6 flex flex-col gap-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-5 w-28 rounded-full skeleton-shimmer" />
                      <div className="h-5 w-16 rounded-full skeleton-shimmer" />
                    </div>
                    <div className="h-4 w-full rounded-full skeleton-shimmer" />
                    <div className="h-4 w-5/6 rounded-full skeleton-shimmer" />
                    <div className="h-20 w-full rounded-[12px] skeleton-shimmer mt-auto" />
                  </div>
                ))}
              </section>
            </>
          )}
        </main>
      ) : !report ? (
        <main className="flex-1 w-full max-w-[760px] mx-auto px-4 sm:px-6 py-8 sm:py-12 flex flex-col justify-center">
          <section className="bg-surface-container border border-outline rounded-[24px] carevoice-card p-6 sm:p-8 flex flex-col items-center text-center gap-4">
            <div className="reflection-symbol" aria-hidden="true"><MessageSquare size={25} strokeWidth={1.4} /></div>
            <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary">
              YOUR REFLECTION
            </span>
            <h1 className="font-headline text-[24px] sm:text-[30px] leading-[1.2] font-medium text-on-surface">
              Every conversation is a beginning.
            </h1>
            <p className="text-[14px] leading-[22px] text-on-surface-variant max-w-md">
              You can start again whenever you’re ready. After a care conversation, your feedback will focus on Communication, Consent, and Dignity. Safety pauses are never graded.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onViewTranscript}
                className="min-h-[44px] px-5 py-2.5 rounded-full border border-outline bg-surface-recessed text-on-surface text-[14px] font-medium cursor-pointer"
              >
                View Full Transcript
              </button>
              <button
                type="button"
                onClick={onPracticeAgain}
                className="min-h-[44px] px-6 py-2.5 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[14px] font-medium cursor-pointer"
              >
                Practice Again
              </button>
            </div>
          </section>
        </main>
      ) : (
        /* Centered Grounded Report Layout */
        <main className="flex-1 w-full max-w-[980px] mx-auto px-4 sm:px-6 py-5 sm:py-8 flex flex-col gap-5 sm:gap-6">
          {/* 1. Top Summary Hero Card */}
          <section
            className="bg-surface-container border border-outline rounded-[20px] sm:rounded-[24px] carevoice-card overflow-hidden animate-rise-in"
            aria-labelledby="debrief-heading"
          >
            <div className="hero-cream-strip p-5 sm:p-8">
              <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.95fr] gap-5 sm:gap-6 items-center">
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-3.5 sm:gap-4">
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden shrink-0 portrait-ring-calibrated">
                      <ResidentAvatar
                        src={
                          resident.portraitsByLevel?.[
                            endTrust <= 2 ? 1 : endTrust <= 5 ? 2 : endTrust <= 8 ? 3 : 4
                          ] || resident.avatar
                        }
                        name={resident.name}
                        alt={`Portrait of ${resident.name}`}
                        className="w-full h-full object-cover"
                        fallbackTextClass="text-[20px]"
                      />
                    </div>
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary tabular-nums">
                        Debrief Summary · {formatReadableDuration(durationSeconds)}
                      </span>
                      <h1
                        id="debrief-heading"
                        className="font-headline text-[24px] sm:text-[32px] leading-[1.2] font-medium text-on-surface tracking-[-0.02em] text-balance"
                      >
                        {report.summary_headline}
                      </h1>
                    </div>
                  </div>

                  <p className="text-[15px] sm:text-[16px] leading-[24px] sm:leading-[26px] text-on-surface-variant text-pretty">
                    {report.summary_overview}
                  </p>

                  {/* Grounded Memorable Moment Callout Ribbon */}
                  <div className="flex items-start gap-3 px-4 py-3.5 rounded-[14px] bg-warning-container/65 border border-outline-recessed">
                    <Sparkles
                      className="w-4 h-4 text-on-warning-container shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    {report.memorable_moment ? (
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-on-warning-container">
                          Memorable Moment ·{" "}
                          {report.memorable_moment.speaker === "student"
                            ? "Your Words"
                            : resident.name}
                        </span>
                        <p className="text-[14px] leading-[22px] text-on-surface text-pretty">
                          <span className="font-quote italic">
                            &ldquo;{report.memorable_moment.quote}&rdquo;
                          </span>{" "}
                          — {report.memorable_moment.why}
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-on-warning-container">
                          Session Note
                        </span>
                        <p className="text-[14px] leading-[22px] text-on-surface-variant text-pretty">
                          No memorable moment was returned for this session.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Trust Journey Mini-Chart */}
                <div className="p-4 sm:p-5 rounded-[16px] bg-surface-container border border-outline-recessed shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium uppercase tracking-[0.05em] text-on-surface-variant">
                      Trust Journey
                    </span>
                    <span
                      className={`text-[12px] font-medium tabular-nums ${
                        delta >= 0 ? "text-on-success-container" : "text-on-defensive-container"
                      }`}
                    >
                      {delta >= 0 ? `+${delta} shift` : `${delta} shift`}
                    </span>
                  </div>

                  <div className="py-1">
                    <svg
                      className="w-full h-24"
                      viewBox="0 0 260 82"
                      fill="none"
                      role="img"
                      aria-label={`Trust score trajectory from ${startTrust} out of 10 (${getTrustLevelCode(startTrust)}) to ${endTrust} out of 10 (${getTrustLevelCode(endTrust)})`}
                    >
                      <defs>
                        <linearGradient id="trustAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#1F6F6B" stopOpacity="0.16" />
                          <stop offset="100%" stopColor="#1F6F6B" stopOpacity="0.01" />
                        </linearGradient>
                      </defs>
                      {levelBands.map((band) => (
                        <g key={band.label}>
                          <text
                            x="6"
                            y={band.y + 3}
                            fontSize="8.5"
                            fontWeight="600"
                            fill={band.color}
                            opacity="0.78"
                          >
                            {band.label}
                          </text>
                          <line
                            x1="28"
                            y1={band.y}
                            x2="250"
                            y2={band.y}
                            stroke="#ECE7DF"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                        </g>
                      ))}
                      <line x1="28" y1="70" x2="250" y2="70" stroke="#ECE7DF" strokeWidth="1" />
                      <path d={areaPath} fill="url(#trustAreaGrad)" />
                      <path
                        className="trust-journey-curve"
                        d={linePath}
                        stroke="#1F6F6B"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                      {coords.map((pt, idx) => {
                        const isFirst = idx === 0;
                        const isLast = idx === coords.length - 1;
                        if (isFirst || isLast) {
                          return (
                            <circle
                              key={idx}
                              cx={pt.x}
                              cy={pt.y}
                              r={4.5}
                              fill="#FFFFFF"
                              stroke={isLast ? "#1B7A5E" : "#D97706"}
                              strokeWidth="2.2"
                            />
                          );
                        }
                        return <circle key={idx} cx={pt.x} cy={pt.y} r={3} fill="#1F6F6B" />;
                      })}
                    </svg>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-recessed text-[12px]">
                    <div className="flex flex-col">
                      <span className="font-medium text-on-warning-container tabular-nums">
                        Start: {startTrust}/10
                      </span>
                      <span className="text-on-surface-variant tabular-nums">
                        {getTrustLevelCode(startTrust)} · {getMoodShortLabel(residentId, startTrust)}
                      </span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="font-medium text-on-success-container tabular-nums">
                        End: {endTrust}/10
                      </span>
                      <span className="text-on-surface-variant tabular-nums">
                        {getTrustLevelCode(endTrust)} · {getMoodShortLabel(residentId, endTrust)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. Three Grounded Rubric Pillars */}
          <section
            className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5 items-stretch"
            aria-label="Communication, consent and dignity feedback"
          >
            {pillarList.map(({ key, title, data }) => {
              const isStrong = data.rating === "Strong";
              const isDeveloping = data.rating === "Developing";
              const iconTone = isStrong
                ? "bg-success-container text-on-success-container"
                : isDeveloping
                ? "bg-warning-container text-on-warning-container"
                : "bg-defensive-container text-on-defensive-container";
              const ratingText = isStrong
                ? "text-on-success-container"
                : isDeveloping
                ? "text-on-warning-container"
                : "text-on-defensive-container";

              return (
                <article
                  key={key}
                  className="bg-surface-container border border-outline rounded-[20px] carevoice-card carevoice-card-hover p-5 sm:p-6 flex flex-col justify-between gap-4 sm:gap-5 h-full"
                >
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${iconTone}`}
                        >
                          {categoryIcon(title)}
                        </div>
                        <h2 className="text-[16px] font-medium text-on-surface">
                          {title}
                        </h2>
                      </div>
                      <span className={`text-[12px] font-medium whitespace-nowrap ${ratingText}`}>
                        {data.rating}
                      </span>
                    </div>

                    <p className="text-[14px] leading-[22px] text-on-surface-variant text-pretty">
                      {data.coaching}
                    </p>
                    {report?.policyCitations?.[{ communication: 0, consent: 1, dignity: 2 }[key]] && <span className="text-[11px] text-primary">[Policy {report.policyCitations[{ communication: 0, consent: 1, dignity: 2 }[key]].id}]</span>}
                  </div>

                  <blockquote className="p-4 rounded-[12px] bg-surface-recessed border border-outline-recessed flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-[0.04em] text-on-surface-variant">
                      {data.quote ? "Your Grounded Quote" : "Transcript Evidence"}
                    </span>
                    {data.quote ? (
                      <p className="font-quote italic text-[14px] leading-[22px] text-on-surface text-pretty">
                        &ldquo;{data.quote}&rdquo;
                      </p>
                    ) : (
                      <p className="text-[13px] italic leading-[20px] text-on-surface-variant text-pretty">
                        No quote was included in the feedback for this session.
                      </p>
                    )}
                    {data.tip && (
                      <p className="text-[12px] text-on-warning-container pt-1.5 border-t border-outline-recessed">
                        Tip: {data.tip}
                      </p>
                    )}
                  </blockquote>
                </article>
              );
            })}
          </section>

          {/* 3. Key Takeaway Banner */}
          <section className="flex flex-col items-center gap-4">
            <div className="w-full bg-primary-container border border-[#CBE0DD] rounded-[20px] p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-11 h-11 rounded-full bg-surface-container border border-outline text-primary flex items-center justify-center shrink-0 shadow-sm">
                <Lightbulb className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <h2 className="text-[15px] font-medium text-on-primary-container">
                  Key Takeaway
                </h2>
                <p className="text-[14px] leading-[22px] text-on-primary-container text-pretty">
                  {report.key_takeaway}
                </p>
              </div>
            </div>

          </section>
        </main>
      )}
    </div>
  );
}
