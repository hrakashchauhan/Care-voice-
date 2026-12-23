import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { ActiveResidentId } from "../types/carevoice";
import { RESIDENT_LIST } from "../data/residents";
import { ResidentAvatar } from "./ResidentAvatar";

interface ResidentLibraryModalProps {
  open: boolean;
  activeResidentId: ActiveResidentId;
  onSelectResident: (id: ActiveResidentId) => void;
  onClose: () => void;
  onOpenPortraitStudy: () => void;
}

type FilterKey = "all" | "female" | "male";

export function ResidentLibraryModal({
  open,
  activeResidentId,
  onSelectResident,
  onClose,
  onOpenPortraitStudy,
}: ResidentLibraryModalProps) {
  const [filter, setFilter] = useState<FilterKey>("all");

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

  const visibleResidents = RESIDENT_LIST.filter(
    (r) => filter === "all" || r.gender === filter
  );

  return (
    <div
      className="fixed inset-0 z-50 frosted-backdrop flex items-start md:items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-heading"
    >
      <button
        type="button"
        aria-label="Close Switch Resident modal"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
        tabIndex={-1}
      />

      <section className="relative z-10 library-modal w-full border border-outline p-5 sm:p-8 flex flex-col gap-5 sm:gap-6 my-2 md:my-auto">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-outline-recessed pb-4 sm:pb-5">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-[12px] font-medium uppercase tracking-[0.06em] text-primary">
              Resident Scenario Library
            </span>
            <h2
              id="library-heading"
              className="font-headline text-[24px] sm:text-[30px] leading-[1.24] font-medium tracking-[-0.02em] text-on-surface"
            >
              Switch Resident
            </h2>
            <p className="text-[13px] sm:text-[14px] leading-[20px] sm:leading-[22px] text-on-surface-variant max-w-2xl">
              Practice trauma-informed pacing, consent, and personal-care communication across diverse resident personas.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Resident Library"
            className="w-11 h-11 rounded-full bg-surface-recessed hover:bg-primary-container/60 border border-outline flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Filter Segmented Control */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            className="inline-flex items-center p-1 rounded-full bg-surface-recessed border border-outline-recessed max-w-full"
            role="tablist"
            aria-label="Filter residents by gender"
          >
            {(
              [
                { key: "all", short: "All", full: "All Residents" },
                { key: "female", short: "Female", full: "Female Residents" },
                { key: "male", short: "Male", full: "Male Residents" },
              ] as const
            ).map((tab) => {
              const selected = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(tab.key)}
                  className={`min-h-[38px] px-3.5 sm:px-4 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    selected
                      ? "bg-primary text-on-primary shadow-sm"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  <span className="sm:hidden">{tab.short}</span>
                  <span className="hidden sm:inline">{tab.full}</span>
                </button>
              );
            })}
          </div>

          <span className="text-[12px] font-medium text-on-surface-variant tabular-nums">
            Showing {visibleResidents.length}{" "}
            {visibleResidents.length === 1 ? "resident scenario" : "resident scenarios"}
          </span>
        </div>

        {/* 3-Card Resident Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
          {visibleResidents.map((resident) => {
            const isSelected = resident.id === activeResidentId;
            const isComingSoon = resident.status === "coming-soon";

            return (
              <article
                key={resident.id}
                className={`rounded-[20px] sm:rounded-[24px] p-5 sm:p-6 flex flex-col gap-4 h-full ${
                  isSelected
                    ? "bg-surface-container border-2 border-primary shadow-sm carevoice-card-hover"
                    : isComingSoon
                    ? "bg-surface-recessed/75 border border-outline-recessed"
                    : "bg-surface-container border border-outline shadow-sm carevoice-card-hover"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-16 h-16 rounded-full overflow-hidden shrink-0 ${
                      isSelected ? "resident-avatar-active" : "portrait-ring-calibrated"
                    } ${isComingSoon ? "opacity-90" : ""}`}
                  >
                    <ResidentAvatar
                      src={resident.avatar}
                      name={resident.name}
                      alt={`Portrait of ${resident.name}, age ${resident.age}`}
                      className="w-full h-full object-cover"
                      fallbackTextClass="text-[22px]"
                    />
                  </div>
                  <span
                    className={`text-[12px] font-medium whitespace-nowrap ${
                      isSelected
                        ? "text-primary"
                        : isComingSoon
                        ? "text-on-warning-container"
                        : "text-on-surface-variant"
                    }`}
                  >
                    {isSelected
                      ? "Active Scenario"
                      : isComingSoon
                      ? "Next Release"
                      : "Ready"}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <h3 className="font-headline text-[20px] leading-[28px] font-medium text-on-surface tracking-tight">
                    {resident.name}
                  </h3>
                  <p
                    className={`text-[12px] font-medium ${
                      isSelected ? "text-primary" : "text-on-surface-variant"
                    }`}
                  >
                    {resident.gender === "female" ? "Female" : "Male"} · Age {resident.age} ·{" "}
                    {resident.conditionLabel}
                  </p>
                  <p className="text-[14px] leading-[22px] text-on-surface-variant pt-1">
                    {resident.cardSummary}
                  </p>
                </div>

                <div className="mt-auto pt-3 flex flex-col gap-2">
                  {isComingSoon ? (
                    <div className="w-full min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-surface-recessed border border-outline-recessed text-on-surface-variant text-[13px] font-medium">
                      In Clinical Review
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectResident(resident.id as ActiveResidentId);
                          onClose();
                        }}
                        className={`w-full min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-full text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-primary hover:bg-primary-hover text-on-primary cta-teal-glow"
                            : "bg-surface-container hover:bg-primary-container/60 border border-primary text-primary"
                        }`}
                      >
                        {isSelected
                          ? `Continue with ${resident.name}`
                          : `Practice with ${resident.name}`}
                      </button>

                      {resident.id === "margaret" && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPortraitStudy();
                          }}
                          className="min-h-[36px] text-[12px] font-medium text-on-surface-variant hover:text-primary transition-colors cursor-pointer"
                        >
                          View 4-Level Portrait Study
                        </button>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
