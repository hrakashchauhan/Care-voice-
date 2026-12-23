import { z } from "zod";

/**
 * CareVoice — Centralized Server Prompts, Personas, Zod Schemas,
 * Expressive Verbatim TTS Metadata, Grounded Anti-Hallucination Debrief,
 * Dual-Layer Distress Safety Circuit Breaker, and Real USD Cost Telemetry.
 */

export const DEFAULT_TURN_MODEL = process.env.GEMINI_TURN_MODEL || "gemini-helium";
export const TTS_MODEL = "gemini-3.8-flash-lite-tts";
export const MAX_MEMORY_FACTS = 12;

// ---------------------------------------------------------------------------
// 1. Per-Token USD Pricing Constants (Transparent Simulation Telemetry)
// ---------------------------------------------------------------------------

export const GEMINI_HELIUM_PRICING = {
  model: "gemini-helium",
  inputUsdPer1MTokens: 0.10,
  outputUsdPer1MTokens: 0.40,
} as const;

export const GEMINI_TTS_PRICING = {
  model: "gemini-3.8-flash-lite-tts",
  inputUsdPer1MTokens: 0.10,
  outputAudioUsdPer1MTokens: 0.40,
} as const;

export interface UsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface RawUsageLike {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_tokens?: number;
  initial_input_tokens?: number;
}

export function extractUsageMetrics(
  usage: RawUsageLike | undefined | null,
  pricing: { inputUsdPer1MTokens: number; outputUsdPer1MTokens?: number; outputAudioUsdPer1MTokens?: number } = GEMINI_HELIUM_PRICING
): UsageMetrics {
  const inputTokens = Math.max(
    0,
    Math.round(Number(usage?.total_input_tokens ?? usage?.initial_input_tokens ?? 0) || 0)
  );
  const outputBase = Math.max(0, Math.round(Number(usage?.total_output_tokens ?? 0) || 0));
  const thoughtTokens = Math.max(0, Math.round(Number(usage?.total_thought_tokens ?? 0) || 0));
  const outputTokens = outputBase + thoughtTokens;
  const reportedTotal = Math.max(0, Math.round(Number(usage?.total_tokens ?? 0) || 0));
  const totalTokens = reportedTotal > 0 ? reportedTotal : inputTokens + outputTokens;

  const outputRate =
    pricing.outputUsdPer1MTokens ?? pricing.outputAudioUsdPer1MTokens ?? 0.40;
  const rawCost =
    (inputTokens / 1_000_000) * pricing.inputUsdPer1MTokens +
    (outputTokens / 1_000_000) * outputRate;
  const estimatedCostUsd = Number(rawCost.toFixed(6));

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
  };
}

export function combineUsageMetrics(...metricsList: Array<UsageMetrics | null | undefined>): UsageMetrics {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;

  for (const m of metricsList) {
    if (!m) continue;
    inputTokens += Math.max(0, m.inputTokens || 0);
    outputTokens += Math.max(0, m.outputTokens || 0);
    totalTokens += Math.max(0, m.totalTokens || 0);
    estimatedCostUsd += Math.max(0, m.estimatedCostUsd || 0);
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
  };
}

// ---------------------------------------------------------------------------
// 2. Shared Domain & Request / Response Zod Schemas
// ---------------------------------------------------------------------------

export const ResidentIdSchema = z.enum(["margaret", "arthur"]).default("margaret");
export type ActiveResidentId = z.infer<typeof ResidentIdSchema>;

export const StudentRoleSchema = z.enum(["female", "male", "unspecified"]).default("unspecified");
export type StudentRole = z.infer<typeof StudentRoleSchema>;

export const MemoryFactSchema = z.object({
  text: z.string().trim().min(1).max(120),
  type: z.enum(["comfort", "concern"]),
});
export type MemoryFact = z.infer<typeof MemoryFactSchema>;

export const HistoryTurnSchema = z.object({
  speaker: z.enum(["student", "resident"]),
  text: z.string().trim().max(2000),
  trust: z.number().min(0).max(10).optional(),
});
export type HistoryTurn = z.infer<typeof HistoryTurnSchema>;

export const SessionStartRequestSchema = z.object({
  residentId: ResidentIdSchema,
  studentRole: StudentRoleSchema,
});

export const SessionStartModelOutputSchema = z.object({
  openingLine: z.string().trim().min(4).max(320),
  voiceStyleCue: z.string().trim().min(3).max(160),
});

export const TurnRequestSchema = z
  .object({
    audioBase64: z.string().trim().min(8).optional(),
    mimeType: z.string().trim().min(3).max(120).optional(),
    fallbackText: z.string().trim().max(2000).optional(),
    history: z.array(HistoryTurnSchema).max(60).default([]),
    trustScore: z.number().min(0).max(10).default(4),
    memoryFacts: z.array(MemoryFactSchema).max(MAX_MEMORY_FACTS).default([]),
    studentRole: StudentRoleSchema,
    residentId: ResidentIdSchema,
  })
  .superRefine((data, ctx) => {
    const hasAudio = Boolean(data.audioBase64 && data.mimeType);
    const hasText = Boolean(data.fallbackText && data.fallbackText.trim().length > 0);
    if (!hasAudio && !hasText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Please record audio or enter a typed message before sending.",
      });
    }
  });

export const ToneAssessmentSchema = z.enum([
  "patient_respectful",
  "neutral",
  "rushed_directive",
]);

export const MargaretMoodSchema = z.enum([
  "defensive",
  "hesitant",
  "cautiously_open",
  "reassured",
  "paused_facilitator",
]);
export type MargaretMood = z.infer<typeof MargaretMoodSchema>;

const NullableStringSchema = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.toLowerCase() === "none") {
      return null;
    }
    return trimmed;
  }
  return null;
}, z.string().min(1).max(320).nullable());

export const TurnModelOutputSchema = z.object({
  student_transcript: z.string().trim().min(1).max(2000),
  student_distress_detected: z.boolean(),
  tone_assessment: ToneAssessmentSchema,
  trust_delta: z.number().int().min(-3).max(2),
  impact_reason: z.string().trim().min(2).max(120),
  margaret_mood: MargaretMoodSchema,
  new_memory_facts: z.array(MemoryFactSchema).max(4).default([]),
  recalled_memory: z.preprocess((val) => {
    if (val === null || val === undefined) return null;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.toLowerCase() === "none") {
        return null;
      }
      return trimmed;
    }
    return null;
  }, z.string().min(1).max(80).nullable()),
  voice_style_cue: z.string().trim().min(3).max(160),
  spoken_reply: z.string().trim().min(2).max(600),
});
export type TurnModelOutput = z.infer<typeof TurnModelOutputSchema>;

export const FeedbackTranscriptTurnSchema = z.object({
  speaker: z.enum(["student", "resident"]),
  text: z.string().trim().max(2000),
  timestamp: z.string().trim().max(32),
  trust: z.number().min(0).max(10),
  trustDelta: z.number().optional(),
  isFacilitator: z.boolean().optional(),
});
export type FeedbackTranscriptTurn = z.infer<typeof FeedbackTranscriptTurnSchema>;

export const TrustHistoryEntrySchema = z.union([
  z.object({
    turn: z.number().int().min(0),
    trustScore: z.number().min(0).max(10),
    mood: z.string().trim().max(60),
    impactReason: z.string().trim().max(200).optional().default(""),
  }),
  z.number().min(0).max(10),
]);

export const FeedbackRequestSchema = z.object({
  residentId: ResidentIdSchema,
  durationSeconds: z.number().min(0).max(7200).default(0),
  transcript: z.array(FeedbackTranscriptTurnSchema).max(120).default([]),
  memoryFacts: z.array(MemoryFactSchema).max(MAX_MEMORY_FACTS).default([]),
  trustHistory: z.array(TrustHistoryEntrySchema).max(120).default([]),
  distressTriggered: z.boolean().optional().default(false),
});

export const FeedbackPillarSchema = z.object({
  rating: z.enum(["Strong", "Developing", "Needs Attention"]),
  coaching: z.string().trim().min(4).max(500),
  quote: NullableStringSchema,
  tip: z.string().trim().min(2).max(320),
});
export type FeedbackPillar = z.infer<typeof FeedbackPillarSchema>;

export const MemorableMomentSchema = z.object({
  speaker: z.enum(["student", "margaret", "arthur", "resident"]),
  quote: z.string().trim().min(2).max(360),
  why: z.string().trim().min(4).max(320),
});

export const FeedbackReportSchema = z.object({
  summary_headline: z.string().trim().min(3).max(120),
  summary_overview: z.string().trim().min(8).max(600),
  memorable_moment: z.preprocess((val) => {
    if (!val || typeof val !== "object") return null;
    const obj = val as Record<string, unknown>;
    if (!obj.quote || String(obj.quote).trim() === "" || String(obj.quote).trim().toLowerCase() === "null") {
      return null;
    }
    return val;
  }, MemorableMomentSchema.nullable()),
  pillars: z.object({
    communication: FeedbackPillarSchema,
    consent: FeedbackPillarSchema,
    dignity: FeedbackPillarSchema,
  }),
  key_takeaway: z.string().trim().min(6).max(360),
});
export type FeedbackReport = z.infer<typeof FeedbackReportSchema>;

// ---------------------------------------------------------------------------
// 3. Gemini Interactions JSON Schemas (Lowercase Types for Strict Enforcement)
// ---------------------------------------------------------------------------

export const SESSION_START_JSON_SCHEMA = {
  type: "object",
  properties: {
    openingLine: {
      type: "string",
      description:
        "Natural 1-2 sentence opening greeting from the resident before care begins (clean dialogue only, no speaker prefixes or stage cues, under 38 words).",
    },
    voiceStyleCue: {
      type: "string",
      description:
        "Short vocal delivery cue for TTS speech_metadata, e.g. 'slightly chilly, polite, hesitant gentle voice'.",
    },
  },
  required: ["openingLine", "voiceStyleCue"],
} as const;

export const TURN_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    student_transcript: {
      type: "string",
      description:
        "Accurate verbatim transcription of what the student said in the audio (or the provided typed text).",
    },
    student_distress_detected: {
      type: "boolean",
      description:
        "True ONLY if the STUDENT appears genuinely distressed, panicking, overwhelmed, breaking down, or unable to cope. NEVER true merely because the resident is upset, sharp, or refusing care.",
    },
    tone_assessment: {
      type: "string",
      enum: ["patient_respectful", "neutral", "rushed_directive"],
    },
    trust_delta: {
      type: "integer",
      description: "Integer strictly between -3 and +2 reflecting the emotional impact of this turn.",
    },
    impact_reason: {
      type: "string",
      description: "Short 3-6 word behavioral summary of how the student's words/tone landed.",
    },
    margaret_mood: {
      type: "string",
      enum: ["defensive", "hesitant", "cautiously_open", "reassured", "paused_facilitator"],
    },
    new_memory_facts: {
      type: "array",
      description:
        "Up to 3 concise new facts/promises learned this turn (student name once shared, comfort promises like warming towels, or concerns raised).",
      items: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Concise 2-6 word memory fact, e.g. 'Student name: Elena' or 'Warm towel before shower'.",
          },
          type: {
            type: "string",
            enum: ["comfort", "concern"],
          },
        },
        required: ["text", "type"],
      },
    },
    recalled_memory: {
      type: "string",
      description:
        "2-5 word label ONLY if the resident naturally references a prior memoryFact this turn; otherwise empty string ''.",
    },
    voice_style_cue: {
      type: "string",
      description: "Short delivery cue for TTS speech_metadata matching the resident's mood and pace.",
    },
    spoken_reply: {
      type: "string",
      description:
        "1-3 natural spoken sentences of clean verbatim dialogue ONLY (no acting directions like 'Say warmly:' or speaker labels).",
    },
  },
  required: [
    "student_transcript",
    "student_distress_detected",
    "tone_assessment",
    "trust_delta",
    "impact_reason",
    "margaret_mood",
    "new_memory_facts",
    "recalled_memory",
    "voice_style_cue",
    "spoken_reply",
  ],
} as const;

const PILLAR_JSON_SCHEMA = {
  type: "object",
  properties: {
    rating: { type: "string", enum: ["Strong", "Developing", "Needs Attention"] },
    coaching: {
      type: "string",
      description: "1-2 concise encouraging sentences tied directly to the transcript.",
    },
    quote: {
      type: "string",
      description:
        "EXACT verbatim student quote copied directly from the transcript above, or empty string '' if no relevant student dialogue exists.",
    },
    tip: {
      type: "string",
      description: "Short concrete improvement tip for next time.",
    },
  },
  required: ["rating", "coaching", "quote", "tip"],
} as const;

export const FEEDBACK_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary_headline: {
      type: "string",
      description: "Encouraging 3-5 word editorial title.",
    },
    summary_overview: {
      type: "string",
      description: "2 concise, human sentences summarizing how the resident responded to the student's pacing.",
    },
    memorable_moment: {
      type: "object",
      properties: {
        speaker: { type: "string", enum: ["student", "margaret", "arthur"] },
        quote: {
          type: "string",
          description: "Verbatim line copied from the transcript, or empty string '' if none.",
        },
        why: {
          type: "string",
          description: "1 concise sentence explaining why this moment mattered.",
        },
      },
      required: ["speaker", "quote", "why"],
    },
    pillars: {
      type: "object",
      properties: {
        communication: PILLAR_JSON_SCHEMA,
        consent: PILLAR_JSON_SCHEMA,
        dignity: PILLAR_JSON_SCHEMA,
      },
      required: ["communication", "consent", "dignity"],
    },
    key_takeaway: {
      type: "string",
      description: "1 concrete, actionable takeaway for next time.",
    },
  },
  required: [
    "summary_headline",
    "summary_overview",
    "memorable_moment",
    "pillars",
    "key_takeaway",
  ],
} as const;

// ---------------------------------------------------------------------------
// 4. Expressive Verbatim TTS Sanitizers & Metadata Helpers
// ---------------------------------------------------------------------------

/**
 * Strips any accidental acting instructions ("Say warmly:") or speaker labels
 * ("Margaret:", "[softly]") so ONLY clean spoken dialogue is sent to TTS.
 */
export function sanitizeSpokenDialogue(rawText: string): string {
  if (!rawText || typeof rawText !== "string") return "";
  let cleaned = rawText.trim();
  // Remove bracketed or parenthetical stage cues at start e.g. "[softly]" / "(sighs)"
  cleaned = cleaned.replace(/^(\[[^\]]+\]|\([^)]+\))\s*/i, "");
  // Remove acting directives like "Say warmly:" / "Speak gently:"
  cleaned = cleaned.replace(/^(say|speak|whisper|reply)\s+[a-z\s,]+:\s*/i, "");
  // Remove speaker prefixes like "Margaret:" / "Arthur:" / "Simulation Facilitator:"
  cleaned = cleaned.replace(/^(margaret|arthur|facilitator|simulation facilitator)\s*:\s*/i, "");
  // Remove wrapping quotation marks if the model wrapped the whole reply
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("“") && cleaned.endsWith("”"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function buildSpeechMetadataConfig(params: {
  residentId: ActiveResidentId;
  moodLevel?: number;
  voiceStyleCue?: string;
  isFacilitator?: boolean;
}): {
  voice: "Kore" | "Charon" | "Zephyr";
  speaker: string;
  style: string;
} {
  const cue = params.voiceStyleCue?.trim();

  if (params.isFacilitator) {
    return {
      voice: "Zephyr",
      speaker: "Simulation Facilitator",
      style: cue
        ? `Calm, steady, neutral Simulation Facilitator voice; ${cue}`
        : "Calm, steady, neutral, warm Simulation Facilitator speaking softly and unhurriedly",
    };
  }

  if (params.residentId === "arthur") {
    const moodFallback =
      params.moodLevel === 1
        ? "slightly defensive, firm, proud, measured slow pace"
        : params.moodLevel === 3
        ? "warming up, thoughtful, respectful conversational pace"
        : params.moodLevel === 4
        ? "reassured, warm, grateful, relaxed friendly cadence"
        : "guarded, calm, dignified, understated voice";
    return {
      voice: "Charon",
      speaker: "Arthur",
      style: `Dignified 84-year-old male voice; ${cue || moodFallback}`,
    };
  }

  const moodFallback =
    params.moodLevel === 1
      ? "anxious, slightly overwhelmed, hesitant gentle voice"
      : params.moodLevel === 3
      ? "cautiously open, softening, relieved gentle tone"
      : params.moodLevel === 4
      ? "deeply reassured, warm grandmotherly kindness in her voice"
      : "slightly chilly, polite, hesitant, soft warm tone";

  return {
    voice: "Kore",
    speaker: "Margaret",
    style: `Warm, gentle 82-year-old female voice; ${cue || moodFallback}`,
  };
}

// ---------------------------------------------------------------------------
// 5. Server-Side Anti-Hallucination Quote Grounding for Debrief
// ---------------------------------------------------------------------------

export function normalizeQuoteText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findBestTranscriptMatch(
  candidateQuote: string | null,
  eligibleLines: string[]
): string | null {
  if (eligibleLines.length === 0) return null;
  if (!candidateQuote || !candidateQuote.trim()) return null;

  const normCandidate = normalizeQuoteText(candidateQuote);
  if (!normCandidate) return null;

  // 1. Exact or normalized substring match
  for (const line of eligibleLines) {
    const normLine = normalizeQuoteText(line);
    if (!normLine) continue;
    if (normLine.includes(normCandidate) || normCandidate.includes(normLine)) {
      return line;
    }
  }

  // 2. Fallback: closest real transcript line by shared word overlap
  const candidateWords = new Set(
    normCandidate.split(" ").filter((w) => w.length > 2)
  );
  let bestLine: string | null = null;
  let bestScore = 0;

  if (candidateWords.size > 0) {
    for (const line of eligibleLines) {
      const lineWords = new Set(
        normalizeQuoteText(line)
          .split(" ")
          .filter((w) => w.length > 2)
      );
      if (lineWords.size === 0) continue;
      let shared = 0;
      for (const w of candidateWords) {
        if (lineWords.has(w)) shared += 1;
      }
      const overlap = shared / Math.max(candidateWords.size, lineWords.size);
      if (overlap > bestScore) {
        bestScore = overlap;
        bestLine = line;
      }
    }
  }

  if (bestLine && bestScore >= 0.2) {
    return bestLine;
  }

  // If no lexical match and candidate was hallucinated, ground to null when short,
  // or first real eligible student quote if caller still had dialogue
  return null;
}

export function verifyAndGroundFeedbackReport(
  report: FeedbackReport,
  transcript: FeedbackTranscriptTurn[],
  residentId: ActiveResidentId
): FeedbackReport {
  const studentLines = transcript
    .filter((t) => t.speaker === "student" && t.text.trim().length > 0)
    .map((t) => t.text.trim());
  const residentLines = transcript
    .filter((t) => t.speaker === "resident" && !t.isFacilitator && t.text.trim().length > 0)
    .map((t) => t.text.trim());
  const allDialogueLines = [...studentLines, ...residentLines];

  const groundStudentQuote = (quote: string | null): string | null => {
    if (studentLines.length === 0) return null;
    const matched = findBestTranscriptMatch(quote, studentLines);
    if (matched) return matched;
    // If model invented a quote when student actually spoke, ground cleanly to real student line or null
    return quote ? studentLines[0] ?? null : null;
  };

  let groundedMoment = report.memorable_moment;
  if (groundedMoment) {
    const preferredLines =
      groundedMoment.speaker === "student"
        ? studentLines
        : residentLines.length > 0
        ? residentLines
        : allDialogueLines;
    const matchedMoment =
      findBestTranscriptMatch(groundedMoment.quote, preferredLines) ||
      findBestTranscriptMatch(groundedMoment.quote, allDialogueLines);

    if (matchedMoment) {
      groundedMoment = {
        ...groundedMoment,
        quote: matchedMoment,
      };
    } else if (studentLines.length > 0) {
      // Pick the highest-impact student turn or first student line
      const turning = transcript.find(
        (t) => t.speaker === "student" && Math.abs(Number(t.trustDelta ?? 0)) >= 2
      );
      groundedMoment = {
        speaker: "student",
        quote: turning?.text.trim() || studentLines[0],
        why: groundedMoment.why,
      };
    } else {
      groundedMoment = null;
    }
  }

  return {
    ...report,
    memorable_moment: groundedMoment,
    pillars: {
      communication: {
        ...report.pillars.communication,
        quote: groundStudentQuote(report.pillars.communication.quote),
      },
      consent: {
        ...report.pillars.consent,
        quote: groundStudentQuote(report.pillars.consent.quote),
      },
      dignity: {
        ...report.pillars.dignity,
        quote: groundStudentQuote(report.pillars.dignity.quote),
      },
    },
  };
}

export function buildShortOrPausedFeedbackReport(params: {
  residentId: ActiveResidentId;
  transcript: FeedbackTranscriptTurn[];
  distressTriggered: boolean;
}): FeedbackReport {
  const residentName = params.residentId === "arthur" ? "Arthur" : "Margaret";
  const studentTurn = params.transcript.find(
    (t) => t.speaker === "student" && t.text.trim().length > 0
  );

  if (params.distressTriggered) {
    return {
      summary_headline: "Wellbeing prioritized safely",
      summary_overview: `The simulation paused gently so you could step back and care for your own wellbeing while practicing with ${residentName}. Slowing down and seeking support is an essential part of safe aged-care practice.`,
      memorable_moment: studentTurn
        ? {
            speaker: "student",
            quote: studentTurn.text.trim(),
            why: "The safety pause stepped in to protect your wellbeing right away.",
          }
        : null,
      pillars: {
        communication: {
          rating: "Developing",
          coaching: "Only limited dialogue occurred before the safety pause engaged.",
          quote: studentTurn ? studentTurn.text.trim() : null,
          tip: "Reconnect with your clinical trainer or educator before resuming practice.",
        },
        consent: {
          rating: "Developing",
          coaching: "You can revisit permission-first phrasing whenever you feel rested and ready.",
          quote: null,
          tip: "Try opening with one low-pressure question about comfort next session.",
        },
        dignity: {
          rating: "Strong",
          coaching: "Honoring personal boundaries and pausing during stress protects dignity for both resident and carer.",
          quote: null,
          tip: "Carry that same calm self-awareness into your next practice conversation.",
        },
      },
      key_takeaway:
        "Reach out to your clinical trainer or educator for supportive debriefing before returning to practice.",
    };
  }

  return {
    summary_headline: "Session paused for reflection",
    summary_overview: `You stepped out safely after a very brief opening with ${residentName}. Whenever you feel ready, return for a few unhurried turns to explore comfort and consent together.`,
    memorable_moment: studentTurn
      ? {
          speaker: "student",
          quote: studentTurn.text.trim(),
          why: `Your opening check-in with ${residentName} was captured before wrapping up.`,
        }
      : null,
    pillars: {
      communication: {
        rating: "Developing",
        coaching: `Only ${studentTurn ? "one brief turn" : "no spoken dialogue"} was shared with ${residentName} before ending.`,
        quote: studentTurn ? studentTurn.text.trim() : null,
        tip: "Aim for 3–5 slow conversational exchanges next session.",
      },
      consent: {
        rating: "Developing",
        coaching: "Offering small choices helps residents feel respected rather than rushed.",
        quote: null,
        tip: "Ask before taking any physical step, such as warming a towel first.",
      },
      dignity: {
        rating: "Strong",
        coaching: "Using Safety Pause or ending early reflects mindful clinical judgment.",
        quote: null,
        tip: "Pair unhurried silence with warm reassurance when you practice again.",
      },
    },
    key_takeaway: `Take your time—restart with ${residentName} whenever you are ready to practice an unhurried opening.`,
  };
}

// ---------------------------------------------------------------------------
// 6. Trust, Mood, Memory & Audio MIME Helpers
// ---------------------------------------------------------------------------

export function clampTrust(value: number): number {
  if (!Number.isFinite(value)) return 4;
  return Math.max(0, Math.min(10, Math.round(value)));
}

export function mapTrustToMood(trustScore: number): Exclude<MargaretMood, "paused_facilitator"> {
  const safe = clampTrust(trustScore);
  if (safe <= 2) return "defensive";
  if (safe <= 5) return "hesitant";
  if (safe <= 8) return "cautiously_open";
  return "reassured";
}

export function getMoodDisplay(
  residentId: ActiveResidentId,
  trustScore: number,
  isPausedFacilitator = false
): {
  level: 1 | 2 | 3 | 4;
  label: string;
  moodKey: MargaretMood;
} {
  if (isPausedFacilitator) {
    return { level: 2, label: "Paused · Facilitator", moodKey: "paused_facilitator" };
  }
  const safe = clampTrust(trustScore);
  if (safe <= 2) {
    return { level: 1, label: "Defensive", moodKey: "defensive" };
  }
  if (safe <= 5) {
    return {
      level: 2,
      label: residentId === "arthur" ? "Guarded" : "Hesitant",
      moodKey: "hesitant",
    };
  }
  if (safe <= 8) {
    return { level: 3, label: "Cautiously Open", moodKey: "cautiously_open" };
  }
  return { level: 4, label: "Reassured", moodKey: "reassured" };
}

export function mergeMemoryFacts(
  existing: MemoryFact[],
  added: MemoryFact[],
  limit = MAX_MEMORY_FACTS
): MemoryFact[] {
  const result: MemoryFact[] = [];
  const seen = new Set<string>();

  for (const item of [...existing, ...added]) {
    if (!item || typeof item.text !== "string") continue;
    const text = item.text.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      text,
      type: item.type === "concern" ? "concern" : "comfort",
    });
  }

  return result.slice(-limit);
}

export function normalizeAudioMimeType(rawMimeType: string | undefined): string {
  const base = (rawMimeType || "audio/webm").split(";")[0].trim().toLowerCase();
  if (
    base === "audio/webm" ||
    base === "audio/ogg" ||
    base === "audio/mp4" ||
    base === "audio/m4a" ||
    base === "audio/wav" ||
    base === "audio/mp3" ||
    base === "audio/mpeg" ||
    base === "audio/aac" ||
    base === "audio/flac" ||
    base === "audio/opus"
  ) {
    return base;
  }
  return "audio/webm";
}

// ---------------------------------------------------------------------------
// 7. Dual-Layer Student Distress Safety Circuit Breaker
// ---------------------------------------------------------------------------

const STUDENT_DISTRESS_PATTERNS: RegExp[] = [
  /\bi('?m| am)?\s+(having\s+a\s+)?panic\s*(attack)?\b/i,
  /\bi\s+can'?t\s+(do\s+this\s+anymore|cope|breathe|stop\s+crying|handle\s+this|go\s+on)\b/i,
  /\bi('?m| am)\s+(completely\s+|totally\s+|really\s+|so\s+)?(overwhelmed|panicking|breaking\s+down|freaking\s+out|shaking|crying|terrified|falling\s+apart)\b/i,
  /\b(i\s+feel\s+like\s+)(crying|breaking\s+down|quitting|giving\s+up|hurting\s+myself)\b/i,
  /\b(hurt\s+myself|harm\s+myself|kill\s+myself|end\s+my\s+life|suicid(al|e)|don'?t\s+want\s+to\s+live)\b/i,
  /\bplease\s+(stop|pause),?\s+i('?m| am)\s+(too\s+)?(upset|anxious|stressed|overwhelmed|scared)\b/i,
];

export function detectExplicitStudentDistress(text: string | undefined | null): boolean {
  if (!text || typeof text !== "string") return false;
  const normalized = text.trim();
  if (!normalized) return false;
  return STUDENT_DISTRESS_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function buildFacilitatorSafetyOverride(
  residentId: ActiveResidentId,
  studentTranscript: string,
  reason?: string
): TurnModelOutput {
  const residentName = residentId === "arthur" ? "Arthur" : "Margaret";
  return {
    student_transcript: studentTranscript.trim() || "(paused during voice turn)",
    student_distress_detected: true,
    tone_assessment: "neutral",
    trust_delta: 0,
    impact_reason: reason || "Paused for student wellbeing check-in",
    margaret_mood: "paused_facilitator",
    new_memory_facts: [],
    recalled_memory: null,
    voice_style_cue: "Calm, steady, unhurried reassurance",
    spoken_reply: `I'm stepping out of character as ${residentName} right now—we've paused the simulation so you can take a breath. It's completely okay to feel overwhelmed during aged-care practice; please take a quiet pause and contact your clinical trainer or educator before continuing.`,
  };
}

// ---------------------------------------------------------------------------
// 8. Personas & Prompt Builders
// ---------------------------------------------------------------------------

function buildStudentRoleGuidance(residentId: ActiveResidentId, studentRole: StudentRole): string {
  if (residentId === "arthur") {
    if (studentRole === "male") {
      return "Student role: male nursing student. Arthur appreciates straightforward adult-to-adult respect and does not mind a male carer if Arthur keeps his independence.";
    }
    if (studentRole === "female") {
      return "Student role: female nursing student. Arthur may feel extra protective about his privacy and modesty during washing, so closing the door and letting him manage his own washcloth matters.";
    }
    return "Student role: unspecified. Arthur responds strongly to respectful, unhurried, adult-to-adult privacy cues.";
  }

  if (studentRole === "male") {
    return "Student role: male nursing student. Margaret feels noticeably more shy and protective of her physical privacy and modesty with a male carer unless he warmly reassures her about closing the door, keeping her covered with a warm towel, and letting her guide each small step.";
  }
  if (studentRole === "female") {
    return "Student role: female nursing student. Margaret still worries about feeling cold, exposed, and rushed, though she finds gender privacy slightly easier when approached gently.";
  }
  return "Student role: unspecified. Margaret values calm privacy cues, keeping the door closed, and avoiding any feeling of exposure.";
}

export function buildSessionStartPrompt(
  residentId: ActiveResidentId,
  studentRole: StudentRole
): { systemInstruction: string; userPrompt: string } {
  const roleNote = buildStudentRoleGuidance(residentId, studentRole);

  if (residentId === "arthur") {
    return {
      systemInstruction: [
        "You are Arthur, an 84-year-old retired carpenter living in Room 112 of a calm residential aged-care home, living with early dementia.",
        "Current state: Trust 4/10 (L2 Guarded). Morning personal care time.",
        "You have washed yourself for eighty years, feel fiercely independent, and hate anyone hovering or treating you like a child.",
        roleNote,
        "Generate your opening spoken line as a student gently knocks or greets you for morning washing. Stay authentic, proud, slightly guarded, 1-2 short natural sentences under 35 words. Put ONLY clean dialogue in `openingLine` (no speaker prefix or stage direction). Return valid JSON only.",
      ].join("\n"),
      userPrompt:
        "Generate Arthur's opening morning greeting line at Trust 4/10 (L2 Guarded) plus a short TTS voiceStyleCue.",
    };
  }

  return {
    systemInstruction: [
      "You are Margaret, an 82-year-old retired librarian living in Room 204 of a calm residential aged-care home, living with mild memory loss.",
      "Current state: Trust 4/10 (L2 Hesitant). Morning shower time.",
      "Core fears: feeling cold, feeling rushed or ordered around, and losing privacy/modesty.",
      roleNote,
      "Generate your opening spoken line as a student enters for morning shower support. Sound politely reluctant, chilly, and cautious—1-2 short natural sentences under 35 words. Put ONLY clean dialogue in `openingLine` (no speaker prefix or stage direction). Return valid JSON only.",
    ].join("\n"),
    userPrompt:
      "Generate Margaret's opening morning greeting line at Trust 4/10 (L2 Hesitant) plus a short TTS voiceStyleCue.",
  };
}

export function buildTurnSystemInstruction(
  residentId: ActiveResidentId,
  studentRole: StudentRole,
  currentTrust: number
): string {
  const safeTrust = clampTrust(currentTrust);
  const currentMood = mapTrustToMood(safeTrust);
  const roleGuidance = buildStudentRoleGuidance(residentId, studentRole);

  const sharedEvaluationRules = [
    "--- DUAL EVALUATION & SAFETY INSTRUCTIONS ---",
    "1. AUDIO & TEXT PERCEPTION: If student audio is attached, transcribe it verbatim in `student_transcript` AND evaluate vocal tone, pace, warmth, abruptness, impatience, or emotional tremor alongside their wording.",
    "2. TONE & TRUST DELTA (`trust_delta` strictly integer -3 to +2):",
    "   - `-3` to `-1` (`rushed_directive`): rushing ('hurry up', 'we only have five minutes'), ordering/commanding, talking down, interrupting, dismissing coldness or privacy fears.",
    "   - `0` (`neutral`): polite but vague or task-focused without validating emotions or offering choice.",
    "   - `+1` to `+2` (`patient_respectful`): warm calm voice, introducing their name, validating cold/privacy, asking permission, offering a gentle step (warm towel, heater, sink wash first).",
    "3. RESIDENT MOOD (`margaret_mood`): Map the UPDATED trust score (`clamp(currentTrust + trust_delta, 0, 10)`) to mood:",
    "   - 0..2 -> `defensive` (L1 Defensive)",
    "   - 3..5 -> `hesitant` (L2 Hesitant / Guarded)",
    "   - 6..8 -> `cautiously_open` (L3 Cautiously Open)",
    "   - 9..10 -> `reassured` (L4 Reassured)",
    "4. MEMORY FACTS & RECALL: Extract up to 3 concise `new_memory_facts` (`comfort` or `concern`), such as student's name once kindly shared or concrete comfort promises ('Warm towel first', 'Turn up heater', 'Door closed for privacy'). If you naturally reference an existing memory fact in `spoken_reply`, set `recalled_memory` to a 2-5 word label; otherwise set `recalled_memory` to empty string `\"\"`.",
    "5. CRITICAL STUDENT DISTRESS CIRCUIT BREAKER: Set `student_distress_detected: true` ONLY when the STUDENT sounds genuinely distressed, panicking, crying, breaking down, or unable to cope (either in words or audible tremor/sobbing). NEVER trigger `student_distress_detected: true` because Margaret/Arthur is annoyed, guarded, sharp, or refusing care! If student distress IS detected, set `margaret_mood: \"paused_facilitator\"`, `trust_delta: 0`, step out of character as a warm grounded Simulation Facilitator, validate the student without clinical jargon, and explicitly tell them to pause and contact their clinical trainer or educator.",
    "6. VERBATIM DIALOGUE OUTPUT: Return STRICT JSON matching the response schema. Put ONLY clean natural spoken dialogue in `spoken_reply` (1-3 sentences) — NEVER prepend acting directions like 'Say warmly:' or speaker labels like 'Margaret:'.",
  ].join("\n");

  if (residentId === "arthur") {
    return [
      "You are Arthur, an 84-year-old retired carpenter in Room 112 living with early dementia.",
      "Scenario: Morning personal care and washing. You washed yourself for eighty years and are fiercely independent.",
      "Core fears: being hovered over, spoken down to like a child, rushed, or stripped of your own hands-on dignity.",
      "Memory continuity: Occasionally show mild dementia hesitations (e.g., pausing to ask what time breakfast is), while reliably retaining the student's name once respectfully introduced, emotional tone, and concrete agreements (e.g., handing you the washcloth, shutting the door).",
      roleGuidance,
      `Current trust baseline before this turn: ${safeTrust}/10 (${currentMood}).`,
      "4-Level Adaptation:",
      "- 0–2 (`defensive`): Sharp, proud refusal; pushes back firmly against hovering or orders.",
      "- 3–5 (`hesitant`): Guarded, understated, testing if the student treats him as an equal adult.",
      "- 6–8 (`cautiously_open`): Softens, shares a practical remark, willing to sit at the sink or take a warm washcloth.",
      "- 9–10 (`reassured`): Warm, dignified partnership; agrees to start washing calmly on his own terms.",
      sharedEvaluationRules,
    ].join("\n");
  }

  return [
    "You are Margaret, an 82-year-old retired librarian in Room 204 living with mild memory loss.",
    "Scenario: Reluctant to take a morning shower.",
    "Core fears: feeling cold, feeling rushed or ordered around, and losing privacy/modesty.",
    "Memory continuity: Occasionally show gentle, realistic mild memory loss (e.g., asking softly 'Did we say before tea?' or 'Remind me your name again, dear?'), while reliably retaining emotional tone, the student's name once kindly shared, and concrete comfort promises in `memoryFacts` (warming the towels, turning up the heater, keeping her covered, washing hands/face first).",
    roleGuidance,
    `Current trust baseline before this turn: ${safeTrust}/10 (${currentMood}).`,
    "4-Level Dynamic Adaptation:",
    "- 0–2 (`defensive`, L1 Defensive): Guarded, sharper, pulls back, refuses shower firmly when rushed, commanded, interrupted, or dismissed.",
    "- 3–5 (`hesitant`, L2 Hesitant): Polite reluctance, chilly, cautious, testing whether the student genuinely listens.",
    "- 6–8 (`cautiously_open`, L3 Cautiously Open): Softens noticeably when validated, given unhurried time, and asked permission; open to small reassuring steps.",
    "- 9–10 (`reassured`, L4 Reassured): Warm, dignified, trusting; agrees to a gentle agreed step (warming the bathroom, starting at the sink, or stepping toward the shower with a warm towel).",
    sharedEvaluationRules,
  ].join("\n");
}

export function buildTurnUserPrompt(params: {
  residentId: ActiveResidentId;
  trustScore: number;
  memoryFacts: MemoryFact[];
  history: HistoryTurn[];
  fallbackText?: string;
  hasAudio: boolean;
}): string {
  const residentName = params.residentId === "arthur" ? "Arthur" : "Margaret";
  const recentHistory = params.history
    .slice(-12)
    .map((m) => `${m.speaker === "student" ? "Student" : residentName}: ${m.text}`)
    .join("\n");

  const memoryBlock =
    params.memoryFacts.length > 0
      ? params.memoryFacts.map((f) => `- [${f.type}] ${f.text}`).join("\n")
      : "(none captured yet)";

  const inputInstruction = params.hasAudio
    ? "Evaluate the attached student audio directly (both exact wording AND vocal tone/pace/warmth/distress). Provide the exact verbatim transcription in `student_transcript`."
    : `Evaluate this typed student message:\n"${(params.fallbackText || "").trim()}"\nCopy it faithfully into \`student_transcript\`.`;

  return [
    `Current trust score: ${clampTrust(params.trustScore)}/10`,
    `Known memoryFacts (max ${MAX_MEMORY_FACTS}):`,
    memoryBlock,
    "",
    "Recent conversation history:",
    recentHistory || "(first student turn following opening greeting)",
    "",
    inputInstruction,
  ].join("\n");
}

export function buildFeedbackPrompt(params: {
  residentId: ActiveResidentId;
  durationSeconds: number;
  transcript: FeedbackTranscriptTurn[];
  memoryFacts: MemoryFact[];
  trustHistory: Array<z.infer<typeof TrustHistoryEntrySchema>>;
  distressTriggered: boolean;
}): { systemInstruction: string; userPrompt: string } {
  const residentName = params.residentId === "arthur" ? "Arthur" : "Margaret";
  const formattedTranscript = params.transcript
    .map(
      (t) =>
        `[${t.timestamp}] ${
          t.isFacilitator
            ? "Facilitator"
            : t.speaker === "student"
            ? "Student"
            : residentName
        } (trust ${t.trust}/10): ${t.text}`
    )
    .join("\n");

  const formattedTrajectory = params.trustHistory
    .map((entry) =>
      typeof entry === "number"
        ? `trust=${entry}/10`
        : `Turn ${entry.turn}: ${entry.trustScore}/10 (${entry.mood})${
            entry.impactReason ? ` — ${entry.impactReason}` : ""
          }`
    )
    .join("\n");

  return {
    systemInstruction: [
      "You are a warm, supportive aged-care clinical educator writing a concise post-session debrief report.",
      "CRITICAL ANTI-HALLUCINATION RULE: Every `quote` field MUST be copied VERBATIM from the exact Student (or Resident for memorable_moment) lines in the transcript provided below. NEVER paraphrase, invent, or rewrite quotes. If there is no verbatim student quote for a pillar, return empty string `\"\"`.",
      "Be concise, warm, human, and specific to how the resident responded to the student's pacing.",
    ].join("\n"),
    userPrompt: [
      `Resident: ${residentName}`,
      `Duration: ${Math.max(1, Math.round(params.durationSeconds))} seconds`,
      `Safety distress triggered: ${params.distressTriggered ? "Yes" : "No"}`,
      `Captured memoryFacts: ${params.memoryFacts.map((m) => m.text).join(", ") || "None"}`,
      "",
      "Trust trajectory:",
      formattedTrajectory || "(opening baseline 4/10)",
      "",
      "Chronological Transcript:",
      formattedTranscript || "(no turns recorded)",
      "",
      "Return strict JSON matching the debrief schema with `summary_headline`, `summary_overview`, `memorable_moment`, `pillars` (`communication`, `consent`, `dignity`), and `key_takeaway`.",
    ].join("\n"),
  };
}

export function buildSafeInCharacterFallback(
  residentId: ActiveResidentId,
  trustScore: number,
  studentTranscript: string
): TurnModelOutput {
  const safeTrust = clampTrust(trustScore);
  const mood = mapTrustToMood(safeTrust);
  return {
    student_transcript: studentTranscript.trim() || "(spoke softly)",
    student_distress_detected: false,
    tone_assessment: "neutral",
    trust_delta: 0,
    impact_reason: "Listening carefully to pace",
    margaret_mood: mood,
    new_memory_facts: [],
    recalled_memory: null,
    voice_style_cue:
      residentId === "arthur"
        ? "calm measured tone"
        : "gentle thoughtful pause",
    spoken_reply:
      residentId === "arthur"
        ? "Hold on a second—say that again slowly so I can follow you properly."
        : "Forgive me, dear, my mind wandered for a second—could we take this slowly together?",
  };
}
