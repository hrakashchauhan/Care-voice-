import {
  ActiveResidentId,
  DebriefReportData,
  MemoryFact,
  MoodLevel,
  ToneAssessment,
  TranscriptTurn,
} from "../types/carevoice";

export type TimelineFilter = "all" | "turning" | "memory";

export function clampTrust(value: number): number {
  if (!Number.isFinite(value)) return 4;
  return Math.max(0, Math.min(10, Math.round(value)));
}

export function getMoodFromTrust(
  residentId: ActiveResidentId,
  trust: number
): { level: MoodLevel; label: string } {
  const safeTrust = clampTrust(trust);
  if (safeTrust <= 2) return { level: 1, label: "Defensive" };
  if (safeTrust <= 5) {
    return { level: 2, label: residentId === "arthur" ? "Guarded" : "Hesitant" };
  }
  if (safeTrust <= 8) return { level: 3, label: "Cautiously Open" };
  return { level: 4, label: "Reassured" };
}

export function getMoodShortLabel(
  residentId: ActiveResidentId,
  trust: number
): string {
  return getMoodFromTrust(residentId, trust).label;
}

export function formatToneLabel(tone: ToneAssessment | string): string {
  if (tone === "patient_respectful") return "Patient & Respectful";
  if (tone === "rushed_directive") return "Rushed / Directive";
  if (tone === "neutral") return "Neutral / Task-Focused";
  return String(tone || "Calm & Respectful");
}

export function mergeMemoryFacts(
  existing: MemoryFact[],
  added: Array<Partial<MemoryFact>>,
  limit = 12
): MemoryFact[] {
  const next: MemoryFact[] = [];
  const seen = new Set<string>();

  for (const raw of [...existing, ...added]) {
    if (!raw || typeof raw.text !== "string") continue;
    const text = raw.text.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push({
      text,
      type: raw.type === "concern" ? "concern" : "comfort",
    });
  }

  return next.slice(-limit);
}

export function buildTrustCurve(
  points: number[],
  bounds = { left: 18, right: 242, top: 16, bottom: 68 }
): {
  coords: Array<{ x: number; y: number; val: number }>;
  linePath: string;
  areaPath: string;
} {
  const safe = points.length >= 2 ? points : [points[0] ?? 4, points[0] ?? 4];
  const { left, right, top, bottom } = bounds;
  const spanX = right - left;
  const spanY = bottom - top;

  const coords = safe.map((val, idx) => {
    const x = left + (idx / Math.max(1, safe.length - 1)) * spanX;
    const clamped = Math.max(0, Math.min(10, Number.isFinite(val) ? val : 4));
    const y = bottom - (clamped / 10) * spanY;
    return { x, y, val: clamped };
  });

  let linePath = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    linePath += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${bottom} L ${coords[0].x.toFixed(1)} ${bottom} Z`;
  return { coords, linePath, areaPath };
}

export function filterTimelineTurns(
  transcript: TranscriptTurn[],
  filter: TimelineFilter
): TranscriptTurn[] {
  if (filter === "all") return transcript;
  if (filter === "turning") {
    return transcript.filter((turn) => Boolean(turn.isTurningPoint));
  }
  return transcript.filter((turn) => Boolean(turn.isMemoryCheck));
}

export function isNearBottom(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  threshold = 56
): boolean {
  if (scrollHeight <= clientHeight) return true;
  return scrollHeight - (scrollTop + clientHeight) <= threshold;
}

export function buildPausedEmptyDebrief(residentName: string): DebriefReportData {
  return {
    summary_headline: "Session paused for reflection",
    summary_overview: `You stepped out safely before sharing a spoken turn with ${residentName}. Take a calm breath and restart whenever you feel ready to practice again.`,
    memorable_moment: null,
    pillars: {
      communication: {
        rating: "Developing",
        coaching: `No spoken or typed turns were exchanged with ${residentName} before pausing.`,
        quote: null,
        tip: "Begin with your name and an unhurried, reassuring opening.",
      },
      consent: {
        rating: "Developing",
        coaching: "Seeking permission before beginning personal care helps reduce initial anxiety.",
        quote: null,
        tip: "Offer one small, low-pressure choice to invite consent.",
      },
      dignity: {
        rating: "Strong",
        coaching: "Using Safety Pause whenever needed supports grounded, mindful clinical practice.",
        quote: null,
        tip: "Take your time—pacing yourself keeps resident care dignified.",
      },
    },
    key_takeaway: `Self-pacing matters—return to ${residentName} whenever you are ready to practice an unhurried opening.`,
  };
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatReadableDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins} min ${secs} sec`;
}

export function formatShortDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}m ${secs}s`;
}

export function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(tokens) ? tokens : 0));
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(1)}k tokens`;
  }
  return `${safe} tokens`;
}

export function formatUsdCost(usd: number): string {
  const safe = Math.max(0, Number.isFinite(usd) ? usd : 0);
  return `$${safe.toFixed(4)}`;
}
