import { useEffect } from "react";
import { ArrowUpRight } from "lucide-react";
import { getFiveMinuteAvatarProjections } from "../utils/costProjections";

interface SystemArchitectureModalProps {
  open: boolean;
  onClose: () => void;
}

const layers = [
  [
    "Browser UI",
    "React stage, MediaRecorder + Groq Whisper & Web Speech (en-AU/en-IN/hi-IN), and a static-avatar transport seam.",
  ],
  [
    "Stateless session API & local continuity",
    "Node/Express signs ephemeral session state via stateless HMAC-SHA256 sessionToken; active-session resume (< 2h) and up to 5 completed debriefs persist in browser localStorage only (zero login, zero external database, zero cross-device sync).",
  ],
  [
    "Policy retrieval",
    "A small local BM25 corpus retrieves fictional policy clauses for Inspector telemetry and debrief grounding only—never injected into resident turn prompts.",
  ],
  [
    "Dialogue and debrief",
    "One Zod-validated JSON generation per turn; server-only Groq with optional Cerebras fallback. Feedback is transcript- and clause-grounded.",
  ],
  [
    "Avatar upgrade",
    "The local AvatarTransport interface can later connect a Pipecat or LiveKit pipeline to an Anam WebRTC avatar.",
  ],
  [
    "Privacy boundary",
    "API keys stay in server process.env. Use fictional dialogue only; active session tokens expire automatically and local history can be cleared anytime.",
  ],
];

export function SystemArchitectureModal({ open, onClose }: SystemArchitectureModalProps) {
  const avatarProjections = getFiveMinuteAvatarProjections();

  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="architecture-title"
    >
      <button
        type="button"
        className="absolute inset-0 bg-[#1F2933]/45 backdrop-blur-sm"
        onClick={onClose}
        aria-label="Close system architecture"
      />
      <section className="relative z-10 w-full max-w-2xl max-h-[85dvh] overflow-y-auto rounded-3xl border border-outline bg-surface-container p-5 sm:p-7 shadow-2xl animate-rise-in">
        <header className="flex items-start justify-between gap-4 border-b border-outline-recessed pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
              CareVoice · System Architecture &amp; Cost
            </p>
            <h2
              id="architecture-title"
              className="mt-1 font-headline text-2xl text-on-surface"
            >
              A small, replaceable stack
            </h2>
          </div>
          <button
            type="button"
            className="min-h-11 rounded-full border border-outline px-4 text-sm font-medium text-on-surface hover:bg-surface-recessed transition-colors cursor-pointer"
            onClick={onClose}
          >
            Close
          </button>
        </header>

        <ol className="mt-5 space-y-2" aria-label="CareVoice request and privacy flow">
          {layers.map(([title, detail], index) => (
            <li key={title} className="flex flex-col items-center">
              <article className="flex w-full gap-3 rounded-2xl border border-outline-recessed bg-surface-recessed p-3.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-container text-xs font-semibold text-primary tabular-nums">
                  {index + 1}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-on-surface">{title}</h3>
                  <p className="mt-1 text-sm leading-6 text-on-surface-variant">{detail}</p>
                </div>
              </article>
              {index < layers.length - 1 && (
                <span className="py-0.5 text-sm font-semibold text-primary" aria-hidden="true">
                  ↓
                </span>
              )}
            </li>
          ))}
        </ol>

        <section
          className="mt-5 flex flex-col gap-2.5 rounded-2xl border border-outline-recessed bg-surface-recessed p-4"
          aria-label="Five-minute avatar cost comparison"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-on-surface-variant">
              Hosted Avatar Cost · 5 Minutes
            </h3>
            <span className="rounded-full border border-success/30 bg-success-container px-2.5 py-0.5 text-xs font-semibold tabular-nums text-on-success-container">
              $0.00 prototype
            </span>
          </div>
          <p className="text-xs leading-5 text-on-surface-variant">
            Current calibrated portraits and Groq Orpheus / browser audio add zero avatar-service fee. Illustrative production vendor pricing for a 5-minute video-avatar session:
          </p>

          <div className="flex flex-col gap-2">
            {avatarProjections.map((projection) => (
              <a
                key={projection.provider}
                href={projection.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-start justify-between gap-3 rounded-xl border border-outline-recessed bg-surface-container px-3 py-2.5 hover:border-primary/40 transition-colors"
              >
                <span className="min-w-0">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-on-surface">
                    <span>{projection.provider}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                  </span>
                  <span className="block text-[11px] leading-4 text-on-surface-variant mt-0.5">
                    {projection.basis}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-semibold tabular-nums text-on-surface">
                  {projection.fiveMinuteUsd === null
                    ? "Quote"
                    : `$${projection.fiveMinuteUsd.toFixed(2)}`}
                </span>
              </a>
            ))}
          </div>

          <p className="text-[11px] leading-4 text-on-surface-variant">
            $0.00 prototype avatar spend on eligible free tiers. Production scenarios are illustrative, exclude STT/LLM/TTS costs, and are not vendor quotes.
          </p>
        </section>

        <p className="mt-4 rounded-2xl border border-outline-recessed bg-surface-recessed p-4 text-xs leading-5 text-on-surface-variant">
          Training prototype only—not a validated clinical product, clinical advice, or a production avatar integration. Verify provider availability, pricing, privacy terms, and educator suitability before expansion.
        </p>
      </section>
    </div>
  );
}
