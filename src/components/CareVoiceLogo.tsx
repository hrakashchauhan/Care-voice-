export function CareVoiceLogo({ showWordmark = true }: { showWordmark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 shrink-0">
      <div
        className="w-9 h-9 rounded-[10px] bg-primary-container flex items-center justify-center text-primary shrink-0"
        aria-hidden="true"
      >
        <svg
          className="w-5 h-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 12v0" />
          <path d="M8 8v8" />
          <path d="M12 4v16" />
          <path d="M16 8v8" />
          <path d="M20 12v0" />
        </svg>
      </div>
      {showWordmark && (
        <span className="font-headline text-[20px] leading-[28px] font-medium text-on-surface tracking-tight whitespace-nowrap">
          CareVoice
        </span>
      )}
    </div>
  );
}
