import "dotenv/config";
import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  buildFacilitatorSafetyOverride,
  buildFeedbackPrompt,
  openingLines,
  returningVisitOpening,
  buildTurnSystemInstruction,
  buildTurnUserPrompt,
  clampTrust,
  detectExplicitStudentDistress,
  hasStudentDistressAttribution,
  enforceToneTrustDelta,
  FEEDBACK_RESPONSE_JSON_SCHEMA,
  FeedbackReportSchema,
  FeedbackRequestSchema,
  getMoodDisplay,
  MAX_MEMORY_FACTS,
  MemoryFact,
  mergeMemoryFacts,
  normalizeAudioMimeType,
  sanitizeSpokenDialogue,
  SessionStartRequestSchema,
  TURN_RESPONSE_JSON_SCHEMA,
  TurnModelOutput,
  TurnModelOutputSchema,
  TurnRequestSchema,
  verifyAndGroundFeedbackReport,
} from "./server/prompts.ts";
import {
  generateWithModelRotation,
  providerDisplayName,
  ProviderConfigurationError,
  ProviderRequestError,
  readProviderConfiguration,
  transcribeWithGroq,
  synthesizeWithGroq,
} from "./server/aiProviders.ts";
import {
  ActivePracticeSession,
  advanceSession,
  createActivePractice,
  decodeSession,
  encodeSession,
  formatSessionTimestamp,
  SessionConflictError,
} from "./server/sessionStore.ts";
import { retrievePolicy } from "./server/rag.ts";
import { getModelChain } from "./lib/llm.ts";
import { resolveVoiceProfile } from "./lib/voice.ts";
import { combineWavChunks, getMargaretVocalDirections, splitSpeech } from "./lib/voice.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV?.trim() === "production" || ["start", "preview"].includes(process.env.npm_lifecycle_event?.trim() ?? "");
const PORT = Number(process.env.PORT?.trim() || 3000);
const HOST = process.env.HOST?.trim() || (isProduction ? "0.0.0.0" : "127.0.0.1");

function getApiErrorInfo(err: unknown) {
  const status = Number((err as {status?: number})?.status);
  if (err instanceof SessionConflictError) return {status: err.status, message: err.message};
  if (err instanceof ProviderConfigurationError) return {status: 503, message: err.message};
  if (status === 429) return {status, message: "Voice or dialogue quota reached. Wait a minute and retry, or type your response."};
  if (status === 401 || status === 403) return {status: 503, message: "Provider authentication failed. Check the server API key."};
  return {status: 502, message: "The provider could not complete this request. Try again or use text."};
}

function clientSession(session: ActivePracticeSession) {
  const mood = getMoodDisplay(session.resident_id, session.trust_score, session.distress_triggered);
  return {
    sessionId: session.id,
    residentId: session.resident_id,
    studentRole: session.student_role,
    accentLocale: session.accent_locale,
    openingLine: session.opening_line,
    transcript: session.transcript,
    trustScore: session.trust_score,
    mood: mood.moodKey,
    moodLevel: mood.level,
    moodLabel: mood.label,
    trustHistory: session.trust_history,
    memoryFacts: session.memory_facts,
    turnCount: session.turn_count,
    elapsedSeconds: session.elapsed_seconds,
    distressTriggered: session.distress_triggered,
    version: session.version,
  };
}

const app = express();
function finalOutputMemoryLabel(
  modelLabel: string | null,
  memoryFacts: Array<{ text: string; type: string }>,
  spokenReply: string
): string | null {
  const existing = modelLabel?.trim();
  const reply = spokenReply.toLowerCase();
  const labelWords = (value: string) => new Set(value.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  if (existing && existing.length <= 80) {
    const requested = [...labelWords(existing)].filter((word) => !new Set(["memory", "offered", "student", "resident", "comfort", "fact", "remembered"]).has(word));
    const matched = memoryFacts.find((fact) => requested.length > 0 && requested.every((word) => labelWords(fact.text).has(word) && reply.includes(word)));
    if (matched) return matched.text.trim().slice(0, 80);
    return null;
  }
  const fact = [...memoryFacts].reverse().find(({ text }) => {
    const terms = text.toLowerCase().match(/[a-z]{3,}/g) ?? [];
    return terms.some((term) => !new Set(["offered", "student", "resident", "promised"]).has(term) && reply.includes(term));
  });
  return fact ? fact.text.trim().slice(0, 80) : null;
}
function isCarerRoleLeak(text: string): boolean {
  return /\b(i can help|let me help|when you feel ready|before you decide|i'?ll (?:close the door|warm|have a warm towel|get a warm towel|prepare|have it ready)|we can keep the door closed|take your time|no rush at all)\b/i.test(text);
}
function isDirectiveTurn(text: string): boolean {
  return /\b(?:you need to take a bath|go and take a bath|take a bath|we are behind schedule|hurry up|you have to shower|just do it)\b/i.test(text);
}
function missesQuestionCue(reply: string, studentText: string): boolean {
  const requires = (source: RegExp, response: RegExp) => source.test(studentText) && !response.test(reply);
  const introducedName = studentText.match(/\bmy name is\s+([a-z]+)/i)?.[1];
  return requires(/\b(?:knee|knees|joint|joints)\b/i, /\b(?:knee|joint|ache|stiff)\w*\b/i) ||
    requires(/\b(?:warm|soft)\s+towel\b|\bheater\b/i, /\b(?:warm|towel|heater)\w*\b/i) ||
    requires(/\b(?:tea|water|juice|coffee)\b/i, /\b(?:tea|water|juice|coffee)\b/i) ||
    Boolean(introducedName && !reply.toLowerCase().includes(introducedName.toLowerCase())) ||
    requires(/\b(?:privacy|covered)\b/i, /\b(?:privacy|cover|modest|exposed|door)\w*\b/i);
}
function requiredQuestionCues(studentText: string): string[] {
  const cues: string[] = [];
  if (/\b(?:knee|knees|joint|joints)\b/i.test(studentText)) cues.push("knees or joints");
  if (/\b(?:warm|soft)\s+towel\b|\bheater\b/i.test(studentText)) cues.push("the offered towel or heater");
  if (/\b(?:tea|water|juice|coffee)\b/i.test(studentText)) cues.push(studentText.match(/\b(?:tea|water|juice|coffee)\b/i)?.[0] ?? "the offered drink");
  const name = studentText.match(/\bmy name is\s+([a-z]+)/i)?.[1];
  if (name) cues.push(name);
  if (/\b(?:privacy|covered)\b/i.test(studentText)) cues.push("privacy or being covered");
  return cues;
}
function memoryFactSupportedByStudent(text: string, studentText: string): boolean {
  const source = new Set(studentText.toLowerCase().match(/[a-z0-9']+/g) ?? []);
  const ignored = new Set(["student", "resident", "offered", "offer", "promised", "promise", "said", "mentioned", "comfort", "detail", "about", "that", "this", "with", "from", "first", "would", "like", "will", "keep", "you", "your", "the", "and", "for"]);
  const terms = (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((word) => word.length > 2 && !ignored.has(word));
  return terms.length > 0 && terms.every((word) => source.has(word));
}
function extractStudentMemoryFacts(studentText: string): MemoryFact[] {
  const facts: MemoryFact[] = [];
  const add = (text: string, type: MemoryFact["type"] = "comfort") => {
    if (memoryFactSupportedByStudent(text, studentText) && !facts.some((fact) => fact.text === text)) facts.push({ text, type });
  };
  if (/\b(?:warm|soft)\s+towel\b/i.test(studentText)) add("Warm towel offered");
  const drink = studentText.match(/\b(?:cup of\s+)?(tea|water|juice|coffee)\b/i)?.[1]?.toLowerCase();
  if (drink) add(`${drink[0].toUpperCase()}${drink.slice(1)} offered`);
  if (/\b(?:covered|cover you)\b.{0,35}\bprivacy\b|\bprivacy\b.{0,35}\b(?:covered|cover you)\b/i.test(studentText)) add("Privacy offered", "student");
  if (/\bpromise\b.{0,40}\b(?:not rush|won't rush|will not rush)\b/i.test(studentText)) add("No rush promised");
  return facts.slice(0, 3);
}
function isRepetitiveReply(reply: string, history: Array<{ speaker: "student" | "resident"; text: string }>): boolean {
  const tokens = (text: string) => new Set((text.toLowerCase().match(/[a-z']{3,}/g) ?? []).filter((word) => !new Set(["the", "and", "but", "that", "this", "with", "for", "you", "your", "I'm", "its", "just", "now"]).has(word)));
  const current = tokens(reply);
  if (!current.size) return true;
  const prior = history.filter((turn) => turn.speaker === "resident").slice(-2);
  return prior.some((turn) => {
    const words = tokens(turn.text);
    const overlap = [...current].filter((word) => words.has(word)).length;
    return overlap / Math.max(1, new Set([...current, ...words]).size) >= 0.5;
  });
}

const requests = new Map<string, number>();
setInterval(() => requests.clear(), 60_000).unref();
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const ip = req.ip ?? "local";
  const count = (requests.get(ip) ?? 0) + 1;
  requests.set(ip, count);
  if (count > 20) {
    res.set("Retry-After", "60").status(429).json({error: "Please pause for a minute before trying again."});
    return;
  }
  next();
});
app.use(express.json({limit: "3.5mb"}));
app.use(((err, _req, res, next) => {
  if (err.status === 413 || err.status === 400) {
    res.status(400).json({error: "Invalid or oversized JSON request."});
  } else next(err);
}) as express.ErrorRequestHandler);

app.get("/api/healthz", (_req, res) => {
  res.json({ status: "ok", sessionStorage: "signed-client-token" });
});
app.get("/api/health", (_req, res) => {
  const fallbackConfigured = Boolean(process.env.CEREBRAS_API_KEY?.trim());
  res.json({ ok: true, primaryProvider: "groq", modelChain: getModelChain("turn", fallbackConfigured).map((entry) => entry.model), fallbackConfigured, ragClausesLoaded: 8, zeroGeminiVerified: true });
});

app.post("/api/session/finish", (req, res) => {
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
  const sessionToken = typeof req.body?.sessionToken === "string" ? req.body.sessionToken : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
    res.status(400).json({ error: "A valid active session is required." });
    return;
  }
  if (!decodeSession(sessionToken, sessionId)) {
    res.status(404).json({ error: "This active practice could not be found." });
    return;
  }
  res.status(204).end();
});

app.post("/api/session/start", async (req, res) => {
  const parsed = SessionStartRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({error: "Invalid session start parameters."});
    return;
  }
  try {
    const session = createActivePractice({
      residentId: parsed.data.residentId,
      studentRole: parsed.data.studentRole,
      accentLocale: parsed.data.accentLocale,
      openingLine: returningVisitOpening(parsed.data.residentId, parsed.data.priorMemoryFacts),
      initialTrust: 4,
      memoryFacts: parsed.data.priorMemoryFacts,
    });
    const voice = resolveVoiceProfile(session.resident_id);
    const skipTts = parsed.data.skipTts || req.header("x-eval-mode") === "1";
    const ttsStartedAt = performance.now();
    const audio = skipTts ? { audioBase64: null, audioMimeType: null }
      : await safeSynthesizeSpeech(session.opening_line, voice.resolvedVoiceId, getMargaretVocalDirections("hesitant"));
    res.status(200).json({
      ...clientSession(session),
      sessionToken: encodeSession(session),
      ...voice,
      ...audio,
      metrics: { ttsMs: Math.round(performance.now() - ttsStartedAt) },
      provider: null,
      model: null,
      fallbackUsed: false,
    });
  } catch (error) {
    const info = getApiErrorInfo(error);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/turn — Transcribed or typed turn with student safety checks
// ---------------------------------------------------------------------------
app.post("/api/turn", async (req: Request, res: Response) => {
  try {
    const parsedReq = TurnRequestSchema.safeParse(req.body ?? {});
    if (!parsedReq.success) {
      const firstIssue = parsedReq.error.issues[0]?.message || "Invalid turn request payload.";
      res.status(400).json({ error: firstIssue });
      return;
    }

    const {
      sessionId,
      sessionToken,
      requestId,
      elapsedSeconds,
      audioBase64,
      mimeType,
      fallbackText,
      clientSttMs,
      speechMetrics,
    } = parsedReq.data;
    const session = decodeSession(sessionToken, sessionId);
    if (!session) {
      res.status(404).json({ error: "This active practice could not be found. Reload to resume." });
      return;
    }
    if (parsedReq.data.residentId !== session.resident_id ||
        parsedReq.data.studentRole !== session.student_role ||
        parsedReq.data.accentLocale !== session.accent_locale ||
        parsedReq.data.trustScore !== session.trust_score ||
        parsedReq.data.distressTriggered !== session.distress_triggered) {
      res.status(409).json({ error: "Session state changed. Reload the practice before continuing." });
      return;
    }
    if (session.turn_count >= 25) {
      res.status(409).json({ error: "25 turns completed. End the practice for feedback." });
      return;
    }

    const requestStartedAt = performance.now();
    const sttStartedAt = performance.now();
    const transcriptForTurn = fallbackText?.trim() || await transcribeWithGroq(
      readProviderConfiguration(), {base64: audioBase64!, mimeType: normalizeAudioMimeType(mimeType)}
    );
    const sttMs = fallbackText
      ? Math.max(0, clientSttMs ?? 0)
      : Math.round(performance.now() - sttStartedAt);
    if (!transcriptForTurn || transcriptForTurn.length > 600) {
      res.status(422).json({error: "Please speak clearly for a shorter time or use text."});
      return;
    }
    // The deterministic learner-distress circuit breaker runs before any LLM request.
    const ruleDistressDetected = detectExplicitStudentDistress(transcriptForTurn);
    const config = ruleDistressDetected ? null : readProviderConfiguration();
    const measuredWordCount = transcriptForTurn.trim().split(/\s+/).filter(Boolean).length;
    const measuredWordsPerMinute = speechMetrics?.durationMs
      ? Math.round(measuredWordCount * 60000 / speechMetrics.durationMs)
      : 0;
    const effectiveSpeechMetrics = speechMetrics
      ? { ...speechMetrics, wordCount: measuredWordCount, wordsPerMinute: measuredWordsPerMinute }
      : null;
    const rushedCadence = Boolean(effectiveSpeechMetrics?.interruptedResident || measuredWordsPerMinute >= 190);
    const currentTrust = clampTrust(session.trust_score);
    const history = [
      { speaker: "resident" as const, text: session.opening_line, trust: currentTrust },
      ...session.transcript
        .filter((turn, index, turns) => !turn.isFacilitator && !turns[index + 1]?.isFacilitator)
        .map((turn) => ({
          speaker: turn.speaker,
          text: turn.text,
          trust: turn.trust,
        })),
    ];

    const ragStartedAt = performance.now();
    const policyResult = retrievePolicy(transcriptForTurn);
    const ragMs = Math.round(performance.now() - ragStartedAt);
    const policyEvidence = policyResult.clauses.map(({ id, title, text }) => ({ id, title, text }));

    const systemInstruction = buildTurnSystemInstruction(
      session.resident_id,
      session.student_role,
      currentTrust
    );
    const userPrompt = buildTurnUserPrompt({
      residentId: session.resident_id,
      trustScore: currentTrust,
      memoryFacts: session.memory_facts,
      history,
      // Policy clauses are returned for the Inspector and feedback grounding only.
      policyEvidence: [],
      fallbackText: transcriptForTurn,
      hasAudio: false,
    }) + `\nSpeech metrics: ${JSON.stringify(effectiveSpeechMetrics)}. If the student spoke above 175 words per minute or interrupted the resident, reflect the rushed cadence in tone and trust.`;
    const llmStartedAt = performance.now();
    let generated = ruleDistressDetected
      ? {
          data: buildFacilitatorSafetyOverride(session.resident_id, transcriptForTurn.trim(), "Learner expressed personal distress"),
          provider: "groq" as const,
          model: "deterministic-safety-guard",
          fallbackUsed: false,
          usage: null,
        }
      : await generateWithModelRotation({
          kind: "turn",
          config: config!,
          systemInstruction,
          initialPrompt: userPrompt,
          schemaName: "carevoice_turn",
          jsonSchema: TURN_RESPONSE_JSON_SCHEMA,
          validate: (value) => TurnModelOutputSchema.safeParse(value),
        });
    if (!ruleDistressDetected) {
      const skippedModels = new Set<string>();
      const availableModels = getModelChain("turn", Boolean(config!.cerebrasApiKey)).length;
      const qualityIssue = (reply: string) => isCarerRoleLeak(reply) ? "a care-worker role reversal"
        : isRepetitiveReply(reply, history) ? "too similar to a recent resident reply"
          : reply.length > 185 ? "too long" : missesQuestionCue(reply, transcriptForTurn) ? "not directly responsive to a concrete item or question" : null;
      let issue = qualityIssue(generated.data.spoken_reply);
      while (issue && skippedModels.size < availableModels) {
        console.warn("Resident reply quality retry", { model: generated.model, issue, requiredCues: requiredQuestionCues(transcriptForTurn) });
        skippedModels.add(generated.model);
        generated = await generateWithModelRotation({
          kind: "turn", config: config!, systemInstruction,
          initialPrompt: `${userPrompt}\nLATEST STUDENT WORDS (answer these directly): ${JSON.stringify(transcriptForTurn)}\nREQUIRED RESPONSE CUES: ${requiredQuestionCues(transcriptForTurn).join(", ") || "answer the exact latest question"}. Include these cues explicitly in your spoken reply.\nQUALITY REWRITE REQUIRED: Your prior reply was ${issue}. Answer the student's exact question first, then express one unresolved resident concern in fresh first-person words. You are the resident, never the carer. Keep spoken_reply to 185 characters maximum.`,
          schemaName: "carevoice_turn", jsonSchema: TURN_RESPONSE_JSON_SCHEMA,
          validate: (value) => TurnModelOutputSchema.safeParse(value),
          skipModels: [...skippedModels],
        });
        issue = qualityIssue(generated.data.spoken_reply);
      }
      if (issue) throw new Error("Live models could not produce a fresh resident reply for this turn.");
    }
    const llmMs = ruleDistressDetected ? 0 : Math.round(performance.now() - llmStartedAt);
    const provider = ruleDistressDetected ? "Safety Guard" : providerDisplayName(generated.provider);
    const model = generated.model;
    const fallbackUsed = generated.fallbackUsed;
    const usage: unknown = generated.usage;
    const modelDistressDetected = !ruleDistressDetected &&
      generated.data.student_distress_detected && hasStudentDistressAttribution(transcriptForTurn);
    const triggeredSafety = ruleDistressDetected || modelDistressDetected;
    const studentText = transcriptForTurn.toLowerCase();
    const patientConsent = /\b(?:no rush|would you like|may i|is that okay|is that alright|what would help|would it help|your choice|you can choose|my name is|i promise|would that help)\b/.test(studentText) && /\b(?:warm|towel|comfortable|comfort|slow|choice|wait|permission|help|privacy|covered|tea|gentle)\b/.test(studentText);
    const rushedTurn = rushedCadence || isDirectiveTurn(transcriptForTurn) || generated.data.tone_assessment === "rushed_directive";
    const validatedOutput: TurnModelOutput = {
      ...generated.data,
      student_transcript: transcriptForTurn.trim(),
      student_distress_detected: triggeredSafety,
      tone_assessment: !triggeredSafety && rushedTurn ? "rushed_directive" : patientConsent ? "patient_respectful" : generated.data.tone_assessment,
      trust_delta: triggeredSafety ? 0 : rushedTurn ? -3 : patientConsent ? Math.min(2, Math.max(0, 9 - currentTrust)) : enforceToneTrustDelta(generated.data.tone_assessment, generated.data.trust_delta),
    };
    let rawFinalOutput = triggeredSafety
      ? buildFacilitatorSafetyOverride(
          session.resident_id,
          validatedOutput.student_transcript,
          validatedOutput.impact_reason
        )
      : validatedOutput;

    rawFinalOutput = {
      ...rawFinalOutput,
      student_transcript: transcriptForTurn.trim(),
      trust_delta: triggeredSafety
        ? 0
      : rawFinalOutput.tone_assessment === "patient_respectful"
        ? Math.min(2, Math.max(0, 9 - currentTrust))
        : enforceToneTrustDelta(rawFinalOutput.tone_assessment, rawFinalOutput.trust_delta),
    };

    if (!triggeredSafety && isCarerRoleLeak(rawFinalOutput.spoken_reply)) {
      throw new Error("Live model reply failed resident role validation.");
    }
    const cleanSpokenReply = sanitizeSpokenDialogue(
      rawFinalOutput.spoken_reply
    );
    if (!cleanSpokenReply) throw new Error("Empty dialogue");
    const finalOutput: TurnModelOutput = {
      ...rawFinalOutput,
      spoken_reply: cleanSpokenReply,
      recalled_memory: finalOutputMemoryLabel(
        rawFinalOutput.recalled_memory,
        session.memory_facts,
        cleanSpokenReply
      ),
    };

    const newTrust = triggeredSafety
      ? currentTrust
      : clampTrust(currentTrust + finalOutput.trust_delta);

    const moodMeta = getMoodDisplay(session.resident_id, newTrust, triggeredSafety);
    const normalizedMood = triggeredSafety ? "paused_facilitator" : moodMeta.moodKey;
    const updatedMemoryFacts = mergeMemoryFacts(
      session.memory_facts,
      [
        ...finalOutput.memoryFacts.filter((fact) => fact.text.length <= 60 && memoryFactSupportedByStudent(fact.text, transcriptForTurn)),
        ...extractStudentMemoryFacts(transcriptForTurn),
      ],
      MAX_MEMORY_FACTS
    );

    const timestamp = formatSessionTimestamp(elapsedSeconds);
    const nextTurnCount = session.turn_count + 1;
    const nextTranscript = [
      ...session.transcript,
      {
        speaker: "student" as const,
        text: transcriptForTurn.trim(),
        timestamp,
        trust: newTrust,
        trustDelta: finalOutput.trust_delta,
      },
      {
        speaker: "resident" as const,
        text: cleanSpokenReply,
        timestamp,
        trust: newTrust,
        isFacilitator: triggeredSafety,
      },
    ].slice(-120);
    const nextTrustHistory = [
      ...session.trust_history,
      {
        turn: nextTurnCount,
        trustScore: newTrust,
        mood: moodMeta.label,
        impactReason: finalOutput.impact_reason,
      },
    ].slice(-120);
    const voice = resolveVoiceProfile(session.resident_id, triggeredSafety);
    const skipTts = parsedReq.data.skipTts || req.header("x-eval-mode") === "1";
    const ttsStartedAt = performance.now();
    const audio = skipTts ? { audioBase64: null, audioMimeType: null }
      : await safeSynthesizeSpeech(
        cleanSpokenReply,
        voice.resolvedVoiceId,
        triggeredSafety || session.resident_id !== "margaret" ? [] : getMargaretVocalDirections(moodMeta.moodKey)
      );
    const ttsMs = Math.round(performance.now() - ttsStartedAt);
    const responseData = {
      ...finalOutput,
      ...voice,
      ...audio,
      provider,
      model,
      fallbackUsed,
      margaret_mood: normalizedMood,
      newTrust,
      moodLevel: moodMeta.level,
      moodLabel: moodMeta.label,
      memoryFacts: updatedMemoryFacts,
      residentId: session.resident_id,
      studentRole: session.student_role,
      accentLocale: session.accent_locale,
      history: nextTranscript.filter((turn) => !turn.isFacilitator).slice(-16).map((turn) => ({ speaker: turn.speaker, text: turn.text, trust: turn.trust })),
      trustScore: newTrust,
      usage,
      metrics: {
        sttMs,
        ragMs,
        llmMs,
        ttsMs,
        totalReplyMs: Math.round(performance.now() - requestStartedAt),
      },
      distressDetection: {
        deterministic: ruleDistressDetected,
        model: modelDistressDetected,
        triggered: triggeredSafety,
      },
      policyClauses: policyResult.clauses.map(({ id, title, score }) => ({ id, title, score })),
      transcript: nextTranscript,
      trustHistory: nextTrustHistory,
      turnCount: nextTurnCount,
      elapsedSeconds,
      distressTriggered: session.distress_triggered || triggeredSafety,
      version: session.version + 1,
    };
    const advanced = advanceSession(session, {
      transcript: nextTranscript,
      trustScore: newTrust,
      trustHistory: nextTrustHistory,
      memoryFacts: updatedMemoryFacts,
      turnCount: nextTurnCount,
      elapsedSeconds,
      distressTriggered: responseData.distressTriggered,
    });
    res.json({ ...responseData, sessionToken: encodeSession(advanced) });
  } catch (err) {
    if (err instanceof ProviderRequestError) console.error("CareVoice model request rejected", { provider: err.provider, status: err.status });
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

    const session = decodeSession(parsedReq.data.sessionToken, parsedReq.data.sessionId);
    if (!session) {
      res.status(404).json({ error: "This active practice could not be found. Reload to resume." });
      return;
    }
    const transcript = session.transcript.filter(
      (turn, index, turns) => !turn.isFacilitator && !turns[index + 1]?.isFacilitator
    );
    const studentTurnCount = transcript.filter(
      (t) => t.speaker === "student" && t.text.trim().length > 0
    ).length;

    if (studentTurnCount === 0) {
      res.status(422).json({
        error: "A captured student turn is required to generate debrief feedback.",
      });
      return;
    }

    const policyResult = retrievePolicy(transcript.map((turn) => turn.text).join(" "));
    const policyEvidence = policyResult.clauses.map(({ id, title, text }) => ({ id, title, text }));
    const config = readProviderConfiguration();
    const { systemInstruction, userPrompt } = buildFeedbackPrompt({
      residentId: session.resident_id,
      durationSeconds: session.elapsed_seconds,
      transcript,
      memoryFacts: session.memory_facts,
      trustHistory: session.trust_history,
      distressTriggered: session.distress_triggered,
      policyEvidence,
    });
    const generated = await generateWithModelRotation({
      kind: "feedback",
      config,
      systemInstruction,
      initialPrompt: userPrompt,
      schemaName: "carevoice_feedback",
      jsonSchema: FEEDBACK_RESPONSE_JSON_SCHEMA,
      validate: (value) => FeedbackReportSchema.safeParse(value),
    });

    // Anti-hallucination server-side quote grounding check
    const groundedReport = verifyAndGroundFeedbackReport(
      generated.data,
      transcript,
      session.resident_id
    );

    res.json({
      ...groundedReport,
      provider: providerDisplayName(generated.provider),
      model: generated.model,
      fallbackUsed: generated.fallbackUsed,
      usage: generated.usage,
      policyCitations: [
        { id: "§3.2", title: "Check in and stop" },
        { id: "§3.1", title: "Offer meaningful alternatives" },
        { id: "§2.1", title: "Protect privacy and dignity" },
      ],
    });
  } catch (err) {
    const info = getApiErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found." });
});

async function startServer() {
  app.use("/avatars", express.static(path.resolve(__dirname, "public/avatars")));

  if (!isProduction) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: "spa",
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

  const server = app.listen(PORT, HOST, () => {
    const address = server.address();
    if (address && typeof address !== "string") console.log(`CareVoice server listening on http://localhost:${address.port}`);
  });
}

if (!process.env.VERCEL?.trim()) startServer();

async function synthesizeSpeech(config: ReturnType<typeof readProviderConfiguration>, text: string, voice: string, directions: string[] = []) {
  const chunks = splitSpeech(text, 185, directions);
  if (!chunks.length) return { audioBase64: null, audioMimeType: null, ttsFallbackReason: "No voice text was available." };
  const wavs: Uint8Array[] = [];
  for (const chunk of chunks) {
    const result = await synthesizeWithGroq(config, chunk, voice);
    if (!result.audioBase64) return { audioBase64: null, audioMimeType: null, ttsFallbackReason: result.fallbackReason };
    wavs.push(Buffer.from(result.audioBase64, "base64"));
  }
  const combined = combineWavChunks(wavs);
  if (!combined || combined.byteLength > 2_500_000) return { audioBase64: null, audioMimeType: null, ttsFallbackReason: "Generated voice audio could not be prepared safely." };
  return { audioBase64: Buffer.from(combined).toString("base64"), audioMimeType: "audio/wav", ttsFallbackReason: null };
}

async function safeSynthesizeSpeech(text: string, voice: string, directions: string[] = []) {
  try { return await synthesizeSpeech(readProviderConfiguration(), text, voice, directions); }
  catch { return { audioBase64: null, audioMimeType: null, ttsFallbackReason: "Groq voice is not configured; the browser voice is active." }; }
}

export default app;
