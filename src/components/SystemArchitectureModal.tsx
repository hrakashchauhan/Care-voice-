import { useEffect } from "react";

interface SystemArchitectureModalProps {
  open: boolean;
  onClose: () => void;
}

const layers = [
  ["Browser UI", "React stage, Web Speech en-AU/en-IN/hi-IN, and a static-avatar transport seam."],
  ["Ephemeral session API", "Node/Express holds fictional practice state in process memory only; there is no login, database, or cross-device resume."],
  ["Policy retrieval", "A small local BM25 corpus retrieves fictional policy clauses without an external vector store or extra model call."],
  ["Dialogue and debrief", "One Zod-validated JSON generation per turn; server-only Groq with optional Cerebras fallback. Feedback is transcript- and clause-grounded."],
  ["Avatar upgrade", "The local AvatarTransport interface can later connect a Pipecat or LiveKit pipeline to an Anam WebRTC avatar."],
  ["Privacy boundary", "API keys stay in server process.env. Use fictional dialogue only; active sessions expire and are discarded."],
];

export function SystemArchitectureModal({ open, onClose }: SystemArchitectureModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="architecture-title">
      <button type="button" className="absolute inset-0 bg-[#1F2933]/45 backdrop-blur-sm" onClick={onClose} aria-label="Close system architecture" />
      <section className="relative z-10 w-full max-w-2xl max-h-[85dvh] overflow-y-auto rounded-3xl border border-outline bg-surface-container p-5 sm:p-7 shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-outline-recessed pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">CareVoice · System Architecture</p>
            <h2 id="architecture-title" className="mt-1 font-headline text-2xl text-on-surface">A small, replaceable stack</h2>
          </div>
          <button type="button" className="min-h-11 rounded-full border border-outline px-4 text-sm font-medium text-on-surface" onClick={onClose}>Close</button>
        </header>
        <ol className="mt-5 space-y-2" aria-label="CareVoice request and privacy flow">
          {layers.map(([title, detail], index) => (
            <li key={title} className="flex flex-col items-center">
              <article className="flex w-full gap-3 rounded-2xl border border-outline-recessed bg-surface-recessed p-3.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-container text-xs font-semibold text-primary">{index + 1}</span>
                <div>
                  <h3 className="text-sm font-semibold text-on-surface">{title}</h3>
                  <p className="mt-1 text-sm leading-6 text-on-surface-variant">{detail}</p>
                </div>
              </article>
              {index < layers.length - 1 && (
                <span className="py-0.5 text-sm font-semibold text-primary" aria-hidden="true">↓</span>
              )}
            </li>
          ))}
        </ol>
        <p className="mt-5 rounded-2xl border border-outline-recessed bg-surface-recessed p-4 text-xs leading-5 text-on-surface-variant">
          Training prototype only—not a validated clinical product, clinical advice, or a production avatar integration. Verify provider availability, pricing, privacy terms, and educator suitability before expansion.
        </p>
      </section>
    </div>
  );
}
