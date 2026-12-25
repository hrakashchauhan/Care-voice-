import { useEffect } from "react";
import { BookOpen, CheckCircle2, ShieldAlert, X } from "lucide-react";
import { AGED_CARE_POLICY } from "../../knowledge/agedCarePolicy";
import { FeedbackPillarSignal } from "../types/carevoice";

export interface PolicyBasisContext {
  id: string;
  title: string;
  pillar?: "communication" | "consent" | "dignity";
  score?: number;
  signal?: FeedbackPillarSignal;
  short_summary?: string;
  scoring_basis?: string[];
}

export interface PolicyBasisModalProps {
  policy: PolicyBasisContext | null;
  onClose: () => void;
}

const RUBRIC_BANDS: ReadonlyArray<{
  range: string;
  label: string;
  description: string;
  badgeClass: string;
}> = [
  {
    range: "7.5 – 10.0",
    label: "Strong",
    description:
      "Consistent trauma-informed pacing, clear permission checks, warm acknowledgement, and resident-led choices.",
    badgeClass:
      "bg-success-container text-on-success-container border-success/30",
  },
  {
    range: "5.0 – 7.4",
    label: "Developing",
    description:
      "Respectful intent with missed check-ins, partial comfort offers, or moments where pacing felt slightly hurried.",
    badgeClass:
      "bg-warning-container text-on-warning-container border-warning/30",
  },
  {
    range: "0.0 – 4.9",
    label: "Needs Focus",
    description:
      "Directive wording, pushing past a refusal, interrupting, or overlooking privacy and resident comfort.",
    badgeClass:
      "bg-defensive-container text-on-defensive-container border-defensive/30",
  },
];

function formatPillarLabel(pillar?: PolicyBasisContext["pillar"]): string | null {
  if (pillar === "communication") return "Communication";
  if (pillar === "consent") return "Consent";
  if (pillar === "dignity") return "Dignity";
  return null;
}

function resolveSignalMeta(
  score?: number,
  signal?: FeedbackPillarSignal
): { label: string; badgeClass: string } | null {
  const effectiveSignal: FeedbackPillarSignal | undefined =
    signal ??
    (typeof score === "number"
      ? score >= 7.5
        ? "strong"
        : score >= 5.0
        ? "developing"
        : "needs_focus"
      : undefined);

  if (effectiveSignal === "strong") {
    return {
      label: "Strong",
      badgeClass:
        "bg-success-container text-on-success-container border-success/30",
    };
  }
  if (effectiveSignal === "developing") {
    return {
      label: "Developing",
      badgeClass:
        "bg-warning-container text-on-warning-container border-warning/30",
    };
  }
  if (effectiveSignal === "needs_focus") {
    return {
      label: "Needs Focus",
      badgeClass:
        "bg-defensive-container text-on-defensive-container border-defensive/30",
    };
  }
  return null;
}

export function PolicyBasisModal({ policy, onClose }: PolicyBasisModalProps) {
  useEffect(() => {
    if (!policy) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [policy, onClose]);

  if (!policy) return null;

  const normalizedId = policy.id.trim();
  const matchedClause =
    AGED_CARE_POLICY.find((clause) => clause.id === normalizedId) ??
    AGED_CARE_POLICY.find(
      (clause) => clause.id.replace("§", "") === normalizedId.replace("§", "")
    );

  const displayId = matchedClause?.id ?? normalizedId;
  const displayTitle = matchedClause?.title ?? policy.title;
  const clauseText =
    matchedClause?.text ??
    "This fictional training clause guides respectful, resident-led communication during personal care practice.";

  const pillarLabel = formatPillarLabel(policy.pillar);
  const hasScore = typeof policy.score === "number" && Number.isFinite(policy.score);
  const signalMeta = resolveSignalMeta(policy.score, policy.signal);
  const basisItems = Array.isArray(policy.scoring_basis)
    ? policy.scoring_basis.filter((item) => typeof item === "string" && item.trim().length > 0)
    : [];

  return (
    <div
      className="fixed inset-0 z-[95] frosted-backdrop flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="policy-basis-title"
    >
      <button
        type="button"
        aria-label="Close policy and scoring basis modal"
        onClick={onClose}
        className="fixed inset-0 bg-[#1F2933]/35 cursor-default"
        tabIndex={-1}
      />

      <section className="relative z-10 w-full max-w-2xl bg-surface-container border border-outline rounded-[24px] carevoice-card p-5 sm:p-7 flex flex-col gap-5 my-2 sm:my-auto animate-rise-in">
        <header className="flex items-start justify-between gap-4 border-b border-outline-recessed pb-4">
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary-container border border-primary/20 text-[11px] font-semibold uppercase tracking-[0.06em] text-primary">
                <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Policy {displayId}</span>
              </span>
              {pillarLabel && (
                <span className="px-2.5 py-0.5 rounded-full bg-surface-recessed border border-outline text-[11px] font-medium text-on-surface-variant">
                  {pillarLabel} Pillar
                </span>
              )}
            </div>
            <h2
              id="policy-basis-title"
              className="font-headline text-[22px] sm:text-[26px] leading-[1.24] font-medium text-on-surface tracking-[-0.02em]"
            >
              {displayTitle}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close policy basis"
            className="w-11 h-11 rounded-full bg-surface-recessed hover:bg-primary-container/60 border border-outline flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </header>

        {/* Full Fictional Policy Clause */}
        <div className="rounded-[18px] bg-surface-recessed border border-outline p-4 sm:p-5 flex flex-col gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-primary">
            Practice Policy Clause · {displayId}
          </span>
          <p className="text-[14px] sm:text-[15px] leading-[23px] text-on-surface text-pretty">
            {clauseText}
          </p>
        </div>

        {/* Optional Session Pillar Score & Grounded Basis (View 4) */}
        {(hasScore || policy.short_summary || basisItems.length > 0) && (
          <div className="rounded-[18px] bg-surface-container border border-outline p-4 sm:p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant">
                This Session&apos;s Evidence
              </span>
              {hasScore && (
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold text-on-surface tabular-nums">
                    {policy.score!.toFixed(1)} / 10
                  </span>
                  {signalMeta && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${signalMeta.badgeClass}`}
                    >
                      {signalMeta.label}
                    </span>
                  )}
                </div>
              )}
            </div>

            {policy.short_summary && (
              <p className="text-[14px] leading-[21px] text-on-surface text-pretty">
                {policy.short_summary}
              </p>
            )}

            {basisItems.length > 0 && (
              <ul className="space-y-1.5 pt-1 border-t border-outline-recessed">
                {basisItems.map((item, idx) => (
                  <li
                    key={`${idx}-${item.slice(0, 16)}`}
                    className="flex items-start gap-2 text-[13px] leading-[20px] text-on-surface-variant"
                  >
                    <CheckCircle2
                      className="w-4 h-4 text-primary shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 0-10 Scoring Rubric Criteria */}
        <div className="flex flex-col gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant">
            0–10 Scoring Rubric Criteria
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {RUBRIC_BANDS.map((band) => (
              <div
                key={band.label}
                className="rounded-[14px] bg-surface-recessed border border-outline-recessed p-3 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${band.badgeClass}`}
                  >
                    {band.label}
                  </span>
                  <span className="text-[11px] font-medium text-on-surface-variant tabular-nums">
                    {band.range}
                  </span>
                </div>
                <p className="text-[12px] leading-[18px] text-on-surface-variant text-pretty">
                  {band.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Fictional Training Disclaimer */}
        <footer className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-outline-recessed">
          <p className="flex items-start gap-2 text-[11px] leading-[17px] text-on-surface-variant">
            <ShieldAlert className="w-4 h-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Fictional training material only — not Australian law, regulatory guidance, or clinical advice.
            </span>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[13px] font-medium transition-colors cursor-pointer shrink-0"
          >
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}
