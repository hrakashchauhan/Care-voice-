import { useEffect } from "react";
import { X } from "lucide-react";
import { MARGARET_STUDY_LEVELS } from "../data/residents";
import { ResidentAvatar } from "./ResidentAvatar";

interface PortraitStudyModalProps {
  open: boolean;
  onClose: () => void;
}

export function PortraitStudyModal({ open, onClose }: PortraitStudyModalProps) {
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
      className="fixed inset-0 z-50 frosted-backdrop flex items-start lg:items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="portrait-study-heading"
    >
      <button
        type="button"
        aria-label="Close Portrait Study modal"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
        tabIndex={-1}
      />

      <section className="relative z-10 w-full max-w-6xl bg-surface-container border border-outline rounded-[24px] carevoice-card p-5 sm:p-8 flex flex-col gap-5 sm:gap-6 my-2 lg:my-auto animate-rise-in">
        <div className="flex items-start justify-between gap-4 border-b border-outline-recessed pb-4 sm:pb-5">
          <div className="flex flex-col gap-1.5 max-w-2xl min-w-0">
            <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary">
              Visual Asset Sheet · Emotional Continuity
            </span>
            <h2
              id="portrait-study-heading"
              className="font-headline text-[24px] sm:text-[30px] leading-[1.24] font-medium text-on-surface tracking-[-0.02em]"
            >
              Margaret&apos;s 4 Emotional Levels
            </h2>
            <p className="text-[13px] sm:text-[14px] leading-[20px] sm:leading-[22px] text-on-surface-variant">
              Consistent 82-year-old persona in her heather sage-green knit cardigan and cream blouse—shifting subtly in lighting, posture, and gaze as trust evolves.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Portrait Study"
            className="w-11 h-11 rounded-full bg-surface-recessed hover:bg-primary-container/60 border border-outline flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {MARGARET_STUDY_LEVELS.map((item) => (
            <article
              key={item.level}
              className="bg-surface border border-outline rounded-[20px] p-5 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2 text-[12px] font-medium">
                <span className={`uppercase tracking-[0.04em] ${item.labelColor}`}>
                  {item.tag}
                </span>
                <span className="text-on-surface-variant tabular-nums">
                  {item.trustRange}
                </span>
              </div>

              <div className="relative flex items-center justify-center py-3">
                <div
                  className={`absolute w-44 h-44 rounded-full pointer-events-none ${item.auraClass}`}
                  aria-hidden="true"
                />
                <ResidentAvatar
                  src={item.image}
                  name="Margaret"
                  alt={`Margaret ${item.title} portrait`}
                  className={`relative w-36 h-36 rounded-full object-cover ${item.haloClass}`}
                  fallbackTextClass="text-[36px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <h3 className="font-headline text-[19px] leading-[26px] font-medium text-on-surface">
                  {item.title}
                </h3>
                <p className="text-[13px] leading-[20px] text-on-surface-variant">
                  {item.description}
                </p>
              </div>

              <div className="mt-auto pt-3 border-t border-outline-recessed flex items-center justify-between text-[12px]">
                <span className="text-on-surface-variant">Halo Ring</span>
                <span className={`font-medium ${item.labelColor}`}>{item.haloName}</span>
              </div>
            </article>
          ))}
        </div>

        <div className="rounded-[14px] bg-surface-recessed border border-outline-recessed px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]">
          <span className="text-on-surface-variant">
            Visual Continuity: 82-year-old Margaret · Silver-gray hair · Heather sage-green knit cardigan over cream blouse
          </span>
          <span className="font-medium text-primary whitespace-nowrap">
            CareVoice Character Asset Sheet
          </span>
        </div>
      </section>
    </div>
  );
}
