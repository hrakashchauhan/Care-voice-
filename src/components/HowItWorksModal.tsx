import { useEffect } from "react";
import { CircleDot, ClipboardList, Mic, Shield, X } from "lucide-react";

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
}

const STEPS = [
  {
    step: "01",
    title: "Voice-First Roleplay",
    description:
      "Speak naturally to the resident using your microphone, or switch to the quiet text composer anytime.",
    icon: Mic,
    badgeClass: "bg-primary-container text-primary border-primary/20",
  },
  {
    step: "02",
    title: "4 Emotional Trust Levels",
    description:
      "Your pacing, tone, and choices shift the resident across Defensive, Hesitant, Cautiously Open, and Reassured.",
    icon: CircleDot,
    badgeClass: "bg-warning-container text-on-warning-container border-warning/25",
  },
  {
    step: "03",
    title: "Calm Safety Pause",
    description:
      "Step out of character anytime into a calm facilitator pause space to catch your breath or reflect.",
    icon: Shield,
    badgeClass: "bg-facilitator text-facilitator-accent border-facilitator-border",
  },
  {
    step: "04",
    title: "Reflective Debrief",
    description:
      "Review Communication, Consent, and Dignity feedback grounded in your exact words, plus a full turn-by-turn timeline.",
    icon: ClipboardList,
    badgeClass: "bg-success-container text-on-success-container border-success/25",
  },
] as const;

export function HowItWorksModal({ open, onClose }: HowItWorksModalProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 frosted-backdrop flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-heading"
    >
      <button
        type="button"
        aria-label="Close How It Works modal"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
        tabIndex={-1}
      />

      <section className="relative z-10 w-full max-w-3xl bg-surface-container border border-outline rounded-[24px] carevoice-card p-5 sm:p-8 flex flex-col gap-5 sm:gap-6 my-2 sm:my-auto animate-rise-in">
        <div className="flex items-start justify-between gap-3 border-b border-outline-recessed pb-4">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary">
              Simulation Guide
            </span>
            <h2
              id="how-it-works-heading"
              className="font-headline text-[24px] sm:text-[28px] leading-[1.24] font-medium text-on-surface tracking-[-0.02em]"
            >
              How CareVoice Works
            </h2>
            <p className="text-[13px] sm:text-[14px] leading-[20px] sm:leading-[22px] text-on-surface-variant">
              Four calm steps designed for trauma-informed aged-care communication practice.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="w-11 h-11 rounded-full bg-surface-recessed hover:bg-primary-container/60 border border-outline flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.step}
                className="rounded-[18px] bg-surface-recessed border border-outline p-4 sm:p-5 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${item.badgeClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <span className="text-[12px] font-medium text-on-surface-variant tabular-nums">
                    Step {item.step}
                  </span>
                </div>
                <h3 className="text-[15px] font-medium text-on-surface">
                  {item.title}
                </h3>
                <p className="text-[13px] leading-[20px] text-on-surface-variant text-pretty">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <span className="text-[12px] text-on-surface-variant">
            Fictional Training Simulation • No Real Data
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-6 py-2.5 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[14px] font-medium transition-colors cursor-pointer"
          >
            Got It
          </button>
        </div>
      </section>
    </div>
  );
}
