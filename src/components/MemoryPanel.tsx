import { MemoryFact } from "../types/carevoice";

export interface MemoryPanelProps {
  residentName: string;
  memoryFacts: MemoryFact[];
  recalledFactText?: string | null;
  recalledTurnNumber?: number;
}

const TYPE_META: Record<
  MemoryFact["type"],
  { label: string; dotClass: string; chipClass: string }
> = {
  comfort: {
    label: "Comfort Offered",
    dotClass: "bg-warning",
    chipClass: "border-outline bg-surface-container text-on-surface",
  },
  student: {
    label: "Student Detail",
    dotClass: "bg-primary",
    chipClass: "border-outline bg-surface-container text-on-surface",
  },
  concern: {
    label: "Resident Concern",
    dotClass: "bg-[#C26356]",
    chipClass: "border-outline bg-surface-container text-on-surface",
  },
};

function isMatchingRecall(
  factText: string,
  recalledFactText?: string | null
): boolean {
  if (!recalledFactText) return false;
  return (
    factText.trim().toLowerCase() === recalledFactText.trim().toLowerCase()
  );
}

export function MemoryPanel({
  residentName,
  memoryFacts,
  recalledFactText = null,
  recalledTurnNumber,
}: MemoryPanelProps) {
  return (
    <section
      className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-surface-recessed border border-outline-recessed p-4 flex flex-col justify-between gap-4"
      aria-label={`What ${residentName} Remembers This Visit`}
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-on-surface">
            What {residentName} Remembers This Visit
          </h3>
          {memoryFacts.length > 0 && (
            <span className="text-[11px] font-medium text-on-surface-variant tabular-nums">
              {memoryFacts.length} {memoryFacts.length === 1 ? "cue" : "cues"}
            </span>
          )}
        </div>

        {memoryFacts.length === 0 ? (
          <p className="mt-3 text-[13px] leading-[20px] text-on-surface-variant">
            Nothing stored yet — introduce yourself or offer a comfort step to
            see what {residentName} remembers during this visit.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {memoryFacts.map((fact, index) => {
              const meta = TYPE_META[fact.type] ?? TYPE_META.comfort;
              const isRecalled = isMatchingRecall(fact.text, recalledFactText);
              const recallLabel =
                recalledTurnNumber && recalledTurnNumber > 0
                  ? `★ Recalled on Turn ${recalledTurnNumber}`
                  : "★ Recalled";

              return (
                <div
                  key={`${fact.type}-${fact.text}-${index}`}
                  title={isRecalled ? recallLabel : meta.label}
                  className={`inline-flex flex-wrap items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] transition-shadow ${
                    isRecalled
                      ? "border-success/50 bg-success-container/65 text-on-success-container shadow-[0_0_12px_rgba(27,122,94,0.18)]"
                      : meta.chipClass
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isRecalled ? "bg-success" : meta.dotClass
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-on-surface-variant">
                    {meta.label}:
                  </span>
                  <span className="font-medium text-on-surface">
                    {fact.text}
                  </span>
                  {isRecalled && (
                    <span className="ml-0.5 font-semibold text-on-success-container whitespace-nowrap">
                      · {recallLabel}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-[11px] text-on-surface-variant border-t border-outline-recessed pt-2.5">
        Saved locally in this browser only · Fictional practice
      </p>
    </section>
  );
}
