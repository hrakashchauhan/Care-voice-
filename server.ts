import "dotenv/config";
import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import {
  ActiveResidentId,
  buildFacilitatorSafetyOverride,
  buildFeedbackPrompt,
  buildSafeInCharacterFallback,
  buildSessionStartPrompt,
  buildShortOrPausedFeedbackReport,
  buildSpeechMetadataConfig,
  buildTurnSystemInstruction,
  buildTurnUserPrompt,
  clampTrust,
  combineUsageMetrics,
  DEFAULT_TURN_MODEL,
  detectExplicitStudentDistress,
  extractUsageMetrics,
  FEEDBACK_RESPONSE_JSON_SCHEMA,
  FeedbackReportSchema,
  FeedbackRequestSchema,
  GEMINI_HELIUM_PRICING,
  GEMINI_TTS_PRICING,
  getMoodDisplay,
  MAX_MEMORY_FACTS,
  mergeMemoryFacts,
  normalizeAudioMimeType,
  RawUsageLike,
  sanitizeSpokenDialogue,
  SESSION_START_JSON_SCHEMA,
  SessionStartModelOutputSchema,
  SessionStartRequestSchema,
  TTS_MODEL,
  TURN_RESPONSE_JSON_SCHEMA,
  TurnModelOutput,
  TurnModelOutputSchema,
  TurnRequestSchema,
  UsageMetrics,
  verifyAndGroundFeedbackReport,
} from "./server/prompts.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
const TTS_TIMEOUT_MS = 8500;

// Shared Gemini client for text, multimodal audio evaluation & debrief
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Dedicated v1beta Gemini client for expressive TTS voice synthesis
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

function getApiErrorInfo(err: unknown): { status: number; message: string } {
  const anyErr = err as { status?: number; message?: string; error?: { message?: string } };
  const status = typeof anyErr?.status === "number" ? anyErr.status : 500;
  const rawMessage =
    anyErr?.error?.message ||
    anyErr?.message ||
    "Unable to reach the Gemini service right now.";
  return { status: status >= 400 && status < 600 ? status : 500, message: rawMessage };
}

function parseModelJson(rawText: string | undefined): unknown {
  if (!rawText) throw new Error("Empty model output");
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

function stripDataUrlPrefix(base64OrDataUrl: string): string {
  const commaIdx = base64OrDataUrl.indexOf(",");
  if (base64OrDataUrl.startsWith("data:") && commaIdx !== -1) {
    return base64OrDataUrl.slice(commaIdx + 1).trim();
  }
  return base64OrDataUrl.trim();
}

async function synthesizeResidentSpeech(params: {
  text: string;
  residentId: ActiveResidentId;
  voiceStyleCue?: string;
  moodLevel?: number;
  isFacilitator?: boolean;
}): Promise<{
  audioBase64: string | null;
  audioMimeType: string | null;
  usage: UsageMetrics;
}> {
  // CRITICAL VERBATIM RULE: Only pass clean dialogue text — never acting prefixes or speaker tags
  const cleanDialogue = sanitizeSpokenDialogue(params.text);
  if (!cleanDialogue) {
    return {
      audioBase64: null,
      audioMimeType: null,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
    };
  }

  const meta = buildSpeechMetadataConfig(params);

  const ttsPromise = audioAi.interactions.create({
    model: TTS_MODEL,
    input: [
      {
        type: "text",
        text: cleanDialogue,
        annotations: [
          {
            type: "speech_metadata",
            speaker: meta.speaker,
            style: meta.style,
          },
        ],
      },
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [
        {
          language: "en-US",
          voice: meta.voice,
        },
      ],
    },
    store: false,
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("TTS synthesis timed out")), TTS_TIMEOUT_MS);
  });

  const ttsInteraction = await Promise.race([ttsPromise, timeoutPromise]);

  const usage = extractUsageMetrics(
    ttsInteraction.usage as RawUsageLike | undefined,
    GEMINI_TTS_PRICING
  );
  const audio = ttsInteraction.output_audio;

  return {
    audioBase64: audio?.data ?? null,
    audioMimeType: audio?.mime_type || (audio?.data ? "audio/wav" : null),
    usage,
  };
}

async function bestEffortSpeech(params: Parameters<typeof synthesizeResidentSpeech>[0]): Promise<{
  audioBase64: string | null;
  audioMimeType: string | null;
  usage: UsageMetrics;
}> {
  try {
    return await synthesizeResidentSpeech(params);
  } catch (err) {
    console.warn("TTS synthesis skipped (fallback to client speechSynthesis):", getApiErrorInfo(err).message);
    return {
      audioBase64: null,
      audioMimeType: null,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
    };
  }
}

const app = express();
app.use(express.json({ limit: "12mb" }));

// ---------------------------------------------------------------------------
// POST /api/session/start — Dynamic opening resident greeting + expressive TTS
// ---------------------------------------------------------------------------
app.post("/api/session/start", async (req: Request, res: Response) => {
  try {
    const parsedReq = SessionStartRequestSchema.safeParse(req.body ?? {});
    if (!parsedReq.success) {
      res.status(400).json({ error: "Invalid session start parameters." });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const { residentId, studentRole } = parsedReq.data;
    const { systemInstruction, userPrompt } = buildSessionStartPrompt(residentId, studentRole);

    let usageAccum: UsageMetrics = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };

    const runStartCall = async (promptText: string) => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_TURN_MODEL,
        system_instruction: systemInstruction,
        input: promptText,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: SESSION_START_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      });
      usageAccum = combineUsageMetrics(
        usageAccum,
        extractUsageMetrics(interaction.usage as RawUsageLike | undefined, GEMINI_HELIUM_PRICING)
      );
      return interaction.output_text;
    };

    let openingLine: string | null = null;
    let voiceStyleCue: string | null = null;

    const firstRaw = await runStartCall(userPrompt);
    try {
      const validated = SessionStartModelOutputSchema.parse(parseModelJson(firstRaw));
      openingLine = sanitizeSpokenDialogue(validated.openingLine);
      voiceStyleCue = validated.voiceStyleCue;
    } catch {
      const retryRaw = await runStartCall(
        `${userPrompt}\n\nIMPORTANT: Return STRICT JSON only with keys "openingLine" and "voiceStyleCue".`
      );
      const validatedRetry = SessionStartModelOutputSchema.safeParse(parseModelJson(retryRaw));
      if (validatedRetry.success) {
        openingLine = sanitizeSpokenDialogue(validatedRetry.data.openingLine);
        voiceStyleCue = validatedRetry.data.voiceStyleCue;
      }
    }

    if (!openingLine) {
      res.status(502).json({ error: "Unable to parse resident opening line from model." });
      return;
    }

    const startTrust = 4;
    const moodMeta = getMoodDisplay(residentId, startTrust, false);
    const ttsResult = await bestEffortSpeech({
      text: openingLine,
      residentId,
      voiceStyleCue: voiceStyleCue ?? undefined,
      moodLevel: moodMeta.level,
    });

    const totalUsage = combineUsageMetrics(usageAccum, ttsResult.usage);

    res.json({
      openingLine,
      trustScore: startTrust,
      mood: moodMeta.moodKey,
      moodLevel: moodMeta.level,
      moodLabel: moodMeta.label,
      voiceStyleCue: voiceStyleCue || "",
      audioBase64: ttsResult.audioBase64,
      audioMimeType: ttsResult.audioMimeType,
      usage: totalUsage,
    });
  } catch (err) {
    console.error("/api/session/start error:", err);
    const info = getApiErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/turn — Multimodal voice/text turn, Zod validation, safety breaker, expressive TTS
// ---------------------------------------------------------------------------
app.post("/api/turn", async (req: Request, res: Response) => {
  try {
    const parsedReq = TurnRequestSchema.safeParse(req.body ?? {});
    if (!parsedReq.success) {
      const firstIssue = parsedReq.error.issues[0]?.message || "Invalid turn request payload.";
      res.status(400).json({ error: firstIssue });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const {
      audioBase64,
      mimeType,
      fallbackText,
      history,
      trustScore,
      memoryFacts,
      studentRole,
      residentId,
    } = parsedReq.data;

    const currentTrust = clampTrust(trustScore);
    const hasAudio = Boolean(audioBase64 && mimeType);

    // Layer 1 Pre-Check: explicit student distress in typed text triggers immediate Facilitator safety pause
    if (!hasAudio && detectExplicitStudentDistress(fallbackText)) {
      const safeTurn = buildFacilitatorSafetyOverride(residentId, fallbackText || "");
      const ttsResult = await bestEffortSpeech({
        text: safeTurn.spoken_reply,
        residentId,
        voiceStyleCue: safeTurn.voice_style_cue,
        isFacilitator: true,
      });

      res.json({
        ...safeTurn,
        newTrust: currentTrust,
        moodLevel: 2,
        moodLabel: "Paused · Facilitator",
        memoryFacts: mergeMemoryFacts(memoryFacts, [], MAX_MEMORY_FACTS),
        audioBase64: ttsResult.audioBase64,
        audioMimeType: ttsResult.audioMimeType,
        usage: ttsResult.usage,
      });
      return;
    }

    const systemInstruction = buildTurnSystemInstruction(residentId, studentRole, currentTrust);
    const userPrompt = buildTurnUserPrompt({
      residentId,
      trustScore: currentTrust,
      memoryFacts,
      history,
      fallbackText,
      hasAudio,
    });

    const normalizedMime = hasAudio ? normalizeAudioMimeType(mimeType) : undefined;
    const cleanAudioData = hasAudio && audioBase64 ? stripDataUrlPrefix(audioBase64) : undefined;

    let usageAccum: UsageMetrics = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };

    const callTurnModel = async (extraInstruction?: string) => {
      const textPrompt = extraInstruction ? `${userPrompt}\n\n${extraInstruction}` : userPrompt;
      const inputPayload =
        hasAudio && cleanAudioData && normalizedMime
          ? [
              {
                type: "audio" as const,
                mime_type: normalizedMime,
                data: cleanAudioData,
              },
              {
                type: "text" as const,
                text: textPrompt,
              },
            ]
          : textPrompt;

      const interaction = await ai.interactions.create({
        model: DEFAULT_TURN_MODEL,
        system_instruction: systemInstruction,
        input: inputPayload,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: TURN_RESPONSE_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      });

      usageAccum = combineUsageMetrics(
        usageAccum,
        extractUsageMetrics(interaction.usage as RawUsageLike | undefined, GEMINI_HELIUM_PRICING)
      );

      return interaction.output_text;
    };

    let validatedOutput: TurnModelOutput | null = null;

    // Attempt 1
    try {
      const raw1 = await callTurnModel();
      const parsed1 = TurnModelOutputSchema.safeParse(parseModelJson(raw1));
      if (parsed1.success) {
        validatedOutput = parsed1.data;
      }
    } catch {
      validatedOutput = null;
    }

    // Automatic strict-JSON retry (1 retry max)
    if (!validatedOutput) {
      try {
        const raw2 = await callTurnModel(
          "STRICT JSON RETRY: Return ONLY a single valid JSON object matching every required key: student_transcript, student_distress_detected (boolean), tone_assessment (patient_respectful|neutral|rushed_directive), trust_delta (integer between -3 and 2), impact_reason, margaret_mood (defensive|hesitant|cautiously_open|reassured|paused_facilitator), new_memory_facts, recalled_memory, voice_style_cue, spoken_reply."
        );
        const parsed2 = TurnModelOutputSchema.safeParse(parseModelJson(raw2));
        if (parsed2.success) {
          validatedOutput = parsed2.data;
        }
      } catch {
        validatedOutput = null;
      }
    }

    // Safe in-character fallback ONLY if both attempts yielded malformed JSON
    if (!validatedOutput) {
      validatedOutput = buildSafeInCharacterFallback(
        residentId,
        currentTrust,
        fallbackText || "(spoke softly)"
      );
    }

    // Layer 2 Post-Check: combine Gemini vocal/semantic distress evaluation + regex crisis detector
    const triggeredSafety =
      validatedOutput.student_distress_detected ||
      validatedOutput.margaret_mood === "paused_facilitator" ||
      detectExplicitStudentDistress(validatedOutput.student_transcript);

    const rawFinalOutput: TurnModelOutput = triggeredSafety
      ? buildFacilitatorSafetyOverride(
          residentId,
          validatedOutput.student_transcript,
          validatedOutput.impact_reason
        )
      : validatedOutput;

    const cleanSpokenReply = sanitizeSpokenDialogue(rawFinalOutput.spoken_reply);
    const finalOutput: TurnModelOutput = {
      ...rawFinalOutput,
      spoken_reply: cleanSpokenReply || rawFinalOutput.spoken_reply,
    };

    const newTrust = triggeredSafety
      ? currentTrust
      : clampTrust(currentTrust + finalOutput.trust_delta);

    const moodMeta = getMoodDisplay(residentId, newTrust, triggeredSafety);
    const normalizedMood = triggeredSafety ? "paused_facilitator" : moodMeta.moodKey;
    const updatedMemoryFacts = mergeMemoryFacts(
      memoryFacts,
      finalOutput.new_memory_facts,
      MAX_MEMORY_FACTS
    );

    const ttsResult = await bestEffortSpeech({
      text: finalOutput.spoken_reply,
      residentId,
      voiceStyleCue: finalOutput.voice_style_cue,
      moodLevel: moodMeta.level,
      isFacilitator: triggeredSafety,
    });

    const totalUsage = combineUsageMetrics(usageAccum, ttsResult.usage);

    res.json({
      ...finalOutput,
      margaret_mood: normalizedMood,
      newTrust,
      moodLevel: moodMeta.level,
      moodLabel: moodMeta.label,
      memoryFacts: updatedMemoryFacts,
      audioBase64: ttsResult.audioBase64,
      audioMimeType: ttsResult.audioMimeType,
      usage: totalUsage,
    });
  } catch (err) {
    console.error("/api/turn error:", err);
    const info = getApiErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/feedback — Grounded post-session debrief report + anti-hallucination check
// ---------------------------------------------------------------------------
app.post("/api/feedback", async (req: Request, res: Response) => {
  try {
    const parsedReq = FeedbackRequestSchema.safeParse(req.body ?? {});
    if (!parsedReq.success) {
      res.status(400).json({ error: "Invalid feedback request parameters." });
      return;
    }

    const { residentId, transcript, distressTriggered } = parsedReq.data;
    const studentTurnCount = transcript.filter(
      (t) => t.speaker === "student" && t.text.trim().length > 0
    ).length;

    // Handle ultra-short (0 student turns) or distress-paused sessions without dialogue immediately
    if (studentTurnCount === 0 || (distressTriggered && studentTurnCount <= 1)) {
      const groundedShort = buildShortOrPausedFeedbackReport({
        residentId,
        transcript,
        distressTriggered,
      });
      res.json({
        ...groundedShort,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      if (studentTurnCount <= 1 || distressTriggered) {
        const groundedShort = buildShortOrPausedFeedbackReport({
          residentId,
          transcript,
          distressTriggered,
        });
        res.json({
          ...groundedShort,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
        });
        return;
      }
      res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const { systemInstruction, userPrompt } = buildFeedbackPrompt(parsedReq.data);

    let usageAccum: UsageMetrics = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };

    const callFeedback = async (promptText: string) => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_TURN_MODEL,
        system_instruction: systemInstruction,
        input: promptText,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: FEEDBACK_RESPONSE_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      });
      usageAccum = combineUsageMetrics(
        usageAccum,
        extractUsageMetrics(interaction.usage as RawUsageLike | undefined, GEMINI_HELIUM_PRICING)
      );
      return interaction.output_text;
    };

    let validatedReport = null as ReturnType<typeof FeedbackReportSchema.safeParse> | null;
    try {
      const raw1 = await callFeedback(userPrompt);
      validatedReport = FeedbackReportSchema.safeParse(parseModelJson(raw1));
    } catch {
      validatedReport = null;
    }

    if (!validatedReport?.success) {
      try {
        const raw2 = await callFeedback(
          `${userPrompt}\n\nIMPORTANT: Return STRICT JSON matching the debrief schema with summary_headline, summary_overview, memorable_moment, pillars (communication, consent, dignity), and key_takeaway.`
        );
        validatedReport = FeedbackReportSchema.safeParse(parseModelJson(raw2));
      } catch {
        validatedReport = null;
      }
    }

    // If single-turn or malformed JSON after retry, fall back cleanly without crashing
    if (!validatedReport?.success) {
      if (studentTurnCount <= 1 || distressTriggered) {
        const groundedShort = buildShortOrPausedFeedbackReport({
          residentId,
          transcript,
          distressTriggered,
        });
        res.json({ ...groundedShort, usage: usageAccum });
        return;
      }
      res.status(502).json({ error: "Unable to format debrief feedback. Please try again." });
      return;
    }

    // Anti-hallucination server-side quote grounding check
    const groundedReport = verifyAndGroundFeedbackReport(
      validatedReport.data,
      transcript,
      residentId
    );

    res.json({
      ...groundedReport,
      usage: usageAccum,
    });
  } catch (err) {
    console.error("/api/feedback error:", err);
    const info = getApiErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/tts — Replay Audio via Gemini 3.8 Flash Lite TTS
// ---------------------------------------------------------------------------
app.post("/api/tts", async (req: Request, res: Response) => {
  try {
    const {
      text,
      residentId = "margaret",
      moodLevel = 2,
      voiceStyleCue,
      isFacilitator = false,
    } = req.body as {
      text?: string;
      residentId?: ActiveResidentId;
      moodLevel?: number;
      voiceStyleCue?: string;
      isFacilitator?: boolean;
    };

    if (!text || typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Text is required for speech synthesis." });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: "GEMINI_API_KEY is not configured." });
      return;
    }

    const safeResident: ActiveResidentId = residentId === "arthur" ? "arthur" : "margaret";
    const result = await synthesizeResidentSpeech({
      text,
      residentId: safeResident,
      voiceStyleCue,
      moodLevel,
      isFacilitator: Boolean(isFacilitator),
    });

    if (!result.audioBase64) {
      res.status(502).json({ error: "Speech audio was not returned by TTS." });
      return;
    }

    res.json({
      audioBase64: result.audioBase64,
      mimeType: result.audioMimeType || "audio/wav",
      usage: result.usage,
    });
  } catch (err) {
    console.error("/api/tts error:", err);
    const info = getApiErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

async function startServer() {
  app.use("/avatars", express.static(path.resolve(__dirname, "public/avatars")));

  if (!isProduction) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use((req, _res, next) => {
      if (req.url && req.url.startsWith("/src/")) {
        const cleanUrl = req.url.split("?")[0];
        const filePath = path.resolve(__dirname, `.${cleanUrl}`);
        const mods = vite.moduleGraph.getModulesByFile(filePath);
        if (mods) {
          for (const mod of mods) {
            vite.moduleGraph.invalidateModule(mod);
          }
        }
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found. Run npm run build first.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`CareVoice server listening on http://localhost:${PORT}`);
  });
}

startServer();
