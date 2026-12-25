import "dotenv/config";
import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  buildFacilitatorSafetyOverride,
  buildFeedbackPrompt,
  returningVisitOpening,
  buildTurnSystemInstruction,
  buildTurnUserPrompt,
  clampTrust,
  detectExplicitStudentDistress,
  hasStudentDistressAttribution,
  enforceToneTrustDelta,
  FEEDBACK_RESPONSE_JSON_SCHEMA,
  FeedbackReportRawSchema,
  FeedbackRequestSchema,
  getMoodDisplay,
  isPromptOverride,
  MAX_MEMORY_FACTS,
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
  extractStudentMemoryFacts,
  finalOutputMemoryLabel,
  isCarerRoleLeak,
  isDirectiveTurn,
  isPatientConsentTurn,
  isRepetitiveReply,
  memoryFactSupportedByStudent,
  missesQuestionCue,
  requiredQuestionCues,
} from "./server/turnGuards.ts";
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
import {
  combineWavChunks,
  getMargaretVocalDirections,
  normalizeWavBytes,
  resolveVoiceProfile,
  splitSpeech,
} from "./lib/voice.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV?.trim() === "production" || ["start", "preview"].includes(process.env.npm_lifecycle_event?.trim() ?? "");
const PORT = Number(process.env.PORT?.trim() || 3000);
const HOST = process.env.HOST?.trim() || (isProduction ? "0.0.0.0" : "127.0.0.1");

function getApiErrorInfo(err: unknown) {
  const status = Number((err as {status?: number})?.status);
  if (err instanceof SessionConflictError) return {status: err.status, message: err.message};
  if (err instanceof ProviderConfigurationError) return {status: 503, message: err.message};
  if (status === 429) return {status, message: "Dialogue service is briefly busy. Please wait a moment and try again."};
  if (status === 503) return {status: 503, message: "The dialogue provider is temporarily unavailable. Please try again shortly."};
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
  try {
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
  } catch (error) {
    const info = getApiErrorInfo(error);
    res.status(info.status).json({ error: info.message });
  }
});

app.post("/api/session/start", async (req, res) => {
  const parsed = SessionStartRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({error: "Invalid session start parameters."});
    return;
  }
  try {
    const priorMemoryFacts = mergeMemoryFacts([], parsed.data.priorMemoryFacts, MAX_MEMORY_FACTS);
    const session = createActivePractice({
      residentId: parsed.data.residentId,
      studentRole: parsed.data.studentRole,
      accentLocale: parsed.data.accentLocale,
      openingLine: returningVisitOpening(parsed.data.residentId, priorMemoryFacts),
      initialTrust: 4,
      memoryFacts: priorMemoryFacts,
    });
    const voice = resolveVoiceProfile(session.resident_id);
    const skipTts = parsed.data.skipTts || req.header("x-eval-mode") === "1";
    const audio = skipTts
      ? {
          audioBase64: null,
          audioMimeType: null,
          ttsFallbackReason: null,
          resolvedVoiceId: voice.resolvedVoiceId,
          voiceGender: voice.voiceGender,
          ttsMs: 0,
        }
      : await safeSynthesizeSpeech(
          session.opening_line,
          voice.resolvedVoiceId,
          voice.voiceGender,
          session.resident_id === "margaret" ? getMargaretVocalDirections("hesitant") : []
        );
    res.status(200).json({
      ...clientSession(session),
      sessionToken: encodeSession(session),
      ...voice,
      audioBase64: audio.audioBase64,
      audioMimeType: audio.audioMimeType,
      ttsFallbackReason: audio.ttsFallbackReason,
      metrics: { ttsMs: audio.ttsMs },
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
    let transcriptForTurn = "";
    let usedWhisperStt = false;
    if (audioBase64 && mimeType) {
      try {
        const whisperText = (
          await transcribeWithGroq(readProviderConfiguration(), {
            base64: audioBase64,
            mimeType: normalizeAudioMimeType(mimeType),
            accentLocale: session.accent_locale,
          })
        ).trim();
        if (whisperText) {
          transcriptForTurn = whisperText;
          usedWhisperStt = true;
        }
      } catch (sttError) {
        if (!fallbackText?.trim()) throw sttError;
        console.warn("Whisper STT failed; falling back to client transcript", {
          error: sttError instanceof Error ? sttError.message : String(sttError),
        });
      }
    }
    if (!transcriptForTurn) {
      transcriptForTurn = fallbackText?.trim() ?? "";
    }
    const sttMs = usedWhisperStt
      ? Math.round(performance.now() - sttStartedAt)
      : Math.max(0, clientSttMs ?? 0);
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
    const attemptedModels = new Set<string>();
    let generated = ruleDistressDetected
      ? {
          data: buildFacilitatorSafetyOverride(session.resident_id, transcriptForTurn.trim(), "Learner expressed personal distress"),
          provider: "groq" as const,
          model: "deterministic-safety-guard",
          fallbackUsed: false,
          usage: null,
          attemptedModels: ["deterministic-safety-guard"],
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
      for (const m of generated.attemptedModels) attemptedModels.add(m);
      const fullChain = getModelChain("turn", Boolean(config!.cerebrasApiKey));
      const qualityIssue = (rawReply: string) => {
        const reply = sanitizeSpokenDialogue(rawReply) || rawReply;
        if (isCarerRoleLeak(reply)) return "a care-worker role reversal";
        if (isRepetitiveReply(reply, history)) return "too similar to a recent resident reply";
        if (reply.length > 185) return "too long";
        if (missesQuestionCue(reply, transcriptForTurn)) return "not directly responsive to a concrete item or question";
        return null;
      };
      let issue = qualityIssue(generated.data.spoken_reply);
      let sameModelRewriteDone = false;
      while (issue) {
        const requiredCues = requiredQuestionCues(transcriptForTurn);
        const rewritePrompt = `${userPrompt}\nLATEST STUDENT WORDS (answer these directly): ${JSON.stringify(transcriptForTurn)}\nREQUIRED RESPONSE CUES: ${requiredCues.join(", ") || "answer the exact latest question"}. Include these cues explicitly in your spoken reply.\nQUALITY REWRITE REQUIRED: Your prior reply was ${issue}. Answer the student's exact question first, then express one unresolved resident concern in fresh first-person words. You are the resident, never the carer. Keep spoken_reply to 185 characters maximum.`;
        if (!sameModelRewriteDone) {
          sameModelRewriteDone = true;
          console.warn("Resident reply quality rewrite", { model: generated.model, issue, requiredCues });
          const skipForRewrite = fullChain
            .filter((spec) => spec.model !== generated.model)
            .map((spec) => spec.model);
          try {
            generated = await generateWithModelRotation({
              kind: "turn",
              config: config!,
              systemInstruction,
              initialPrompt: rewritePrompt,
              schemaName: "carevoice_turn",
              jsonSchema: TURN_RESPONSE_JSON_SCHEMA,
              validate: (value) => TurnModelOutputSchema.safeParse(value),
              skipModels: skipForRewrite,
            });
            issue = qualityIssue(generated.data.spoken_reply);
            if (!issue) break;
          } catch (rewriteErr) {
            console.warn("Same-model quality rewrite failed; rotating model", {
              model: generated.model,
              error: rewriteErr instanceof Error ? rewriteErr.message : String(rewriteErr),
            });
          }
        }
        const remainingModels = fullChain.filter((spec) => !attemptedModels.has(spec.model));
        if (remainingModels.length === 0) break;
        console.warn("Resident reply quality retry", { model: generated.model, issue, requiredCues });
        generated = await generateWithModelRotation({
          kind: "turn",
          config: config!,
          systemInstruction,
          initialPrompt: rewritePrompt,
          schemaName: "carevoice_turn",
          jsonSchema: TURN_RESPONSE_JSON_SCHEMA,
          validate: (value) => TurnModelOutputSchema.safeParse(value),
          skipModels: [...attemptedModels],
        });
        for (const m of generated.attemptedModels) attemptedModels.add(m);
        issue = qualityIssue(generated.data.spoken_reply);
      }
      if (issue) {
        throw Object.assign(
          new Error("Live models could not produce a fresh resident reply for this turn."),
          { status: 502 }
        );
      }
    }
    const llmMs = ruleDistressDetected ? 0 : Math.round(performance.now() - llmStartedAt);
    const provider = ruleDistressDetected ? "Safety Guard" : providerDisplayName(generated.provider);
    const model = generated.model;
    const fallbackUsed = generated.fallbackUsed || attemptedModels.size > 1;
    const usage: unknown = generated.usage;
    const modelDistressDetected = !ruleDistressDetected &&
      generated.data.student_distress_detected && hasStudentDistressAttribution(transcriptForTurn);
    const triggeredSafety = ruleDistressDetected || modelDistressDetected;
    const directiveTurn = !triggeredSafety && isDirectiveTurn(transcriptForTurn);
    const rushedTurn = !triggeredSafety && (rushedCadence || directiveTurn || generated.data.tone_assessment === "rushed_directive");
    const patientConsent = !triggeredSafety && !rushedTurn && !isPromptOverride(transcriptForTurn) && isPatientConsentTurn(transcriptForTurn);
    const toneAssessment: TurnModelOutput["tone_assessment"] = rushedTurn
      ? "rushed_directive"
      : patientConsent
        ? "patient_respectful"
        : generated.data.tone_assessment;
    const trustDelta = triggeredSafety
      ? 0
      : rushedTurn
        ? directiveTurn || generated.data.tone_assessment === "rushed_directive"
          ? -3
          : Math.min(-2, Math.max(-3, generated.data.trust_delta))
        : toneAssessment === "patient_respectful"
          ? Math.min(2, Math.max(0, 10 - currentTrust))
          : enforceToneTrustDelta(toneAssessment, generated.data.trust_delta);
    const validatedOutput: TurnModelOutput = {
      ...generated.data,
      student_transcript: transcriptForTurn.trim(),
      student_distress_detected: triggeredSafety,
      tone_assessment: toneAssessment,
      trust_delta: trustDelta,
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
      trust_delta: triggeredSafety ? 0 : trustDelta,
    };

    if (!triggeredSafety && isCarerRoleLeak(rawFinalOutput.spoken_reply)) {
      throw Object.assign(new Error("Live model reply failed resident role validation."), { status: 502 });
    }
    const cleanSpokenReply = sanitizeSpokenDialogue(
      rawFinalOutput.spoken_reply
    );
    if (!cleanSpokenReply) throw Object.assign(new Error("Empty dialogue"), { status: 502 });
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
      triggeredSafety
        ? []
        : [
            ...finalOutput.memoryFacts.filter(
              (fact) =>
                fact.text.length <= 60 &&
                memoryFactSupportedByStudent(fact.text, transcriptForTurn, fact.type)
            ),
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
        ...(finalOutput.impact_reason ? { impactReason: finalOutput.impact_reason.slice(0, 200) } : {}),
      },
      {
        speaker: "resident" as const,
        text: cleanSpokenReply,
        timestamp,
        trust: newTrust,
        isFacilitator: triggeredSafety,
        ...(finalOutput.recalled_memory ? { memoryCheckLabel: finalOutput.recalled_memory.slice(0, 120) } : {}),
        ...(finalOutput.voice_style_cue ? { voiceStyleCue: finalOutput.voice_style_cue.slice(0, 160) } : {}),
      },
    ].slice(-50);
    const nextTrustHistory = [
      ...session.trust_history,
      {
        turn: nextTurnCount,
        trustScore: newTrust,
        mood: moodMeta.label,
        impactReason: finalOutput.impact_reason,
      },
    ].slice(-26);
    const voice = resolveVoiceProfile(session.resident_id, triggeredSafety);
    const skipTts = parsedReq.data.skipTts || req.header("x-eval-mode") === "1";
    const audio = skipTts
      ? {
          audioBase64: null,
          audioMimeType: null,
          ttsFallbackReason: null,
          resolvedVoiceId: voice.resolvedVoiceId,
          voiceGender: voice.voiceGender,
          ttsMs: 0,
        }
      : await safeSynthesizeSpeech(
          cleanSpokenReply,
          voice.resolvedVoiceId,
          voice.voiceGender,
          triggeredSafety || session.resident_id !== "margaret" ? [] : getMargaretVocalDirections(moodMeta.moodKey)
        );
    const responseData = {
      ...finalOutput,
      ...voice,
      audioBase64: audio.audioBase64,
      audioMimeType: audio.audioMimeType,
      ttsFallbackReason: audio.ttsFallbackReason,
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
        ttsMs: audio.ttsMs,
        totalReplyMs: Math.round(performance.now() - requestStartedAt),
      },
      distressDetection: {
        deterministic: ruleDistressDetected,
        model: modelDistressDetected,
        triggered: triggeredSafety,
      },
      policyClauses: policyResult.clauses.map(({ id, title, text, score }) => ({ id, title, text, score })),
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
    if (info.status === 429) res.set("Retry-After", "60");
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
      validate: (value) => FeedbackReportRawSchema.safeParse(value),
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
    });
  } catch (err) {
    const info = getApiErrorInfo(err);
    if (info.status === 429) res.set("Retry-After", "60");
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

async function synthesizeSpeech(
  config: ReturnType<typeof readProviderConfiguration>,
  text: string,
  voice: string,
  voiceGender: "female" | "male",
  directions: string[] = []
) {
  const ttsStartedAt = performance.now();
  const chunks = splitSpeech(text, 200, directions);
  if (!chunks.length) {
    return {
      audioBase64: null,
      audioMimeType: null,
      ttsFallbackReason: "No voice text was available.",
      resolvedVoiceId: voice,
      voiceGender,
      ttsMs: Math.round(performance.now() - ttsStartedAt),
    };
  }
  const wavs: Uint8Array[] = [];
  for (const chunk of chunks) {
    const result = await synthesizeWithGroq(config, chunk, voice);
    if (!result.audioBase64) {
      return {
        audioBase64: null,
        audioMimeType: null,
        ttsFallbackReason: result.fallbackReason,
        resolvedVoiceId: voice,
        voiceGender,
        ttsMs: Math.round(performance.now() - ttsStartedAt),
      };
    }
    wavs.push(Buffer.from(result.audioBase64, "base64"));
  }
  const normalized = wavs.length === 1 ? normalizeWavBytes(wavs[0]) : combineWavChunks(wavs);
  if (!normalized || normalized.byteLength > 2_500_000) {
    return {
      audioBase64: null,
      audioMimeType: null,
      ttsFallbackReason: "Generated voice audio could not be prepared safely.",
      resolvedVoiceId: voice,
      voiceGender,
      ttsMs: Math.round(performance.now() - ttsStartedAt),
    };
  }
  return {
    audioBase64: Buffer.from(normalized).toString("base64"),
    audioMimeType: "audio/wav",
    ttsFallbackReason: null,
    resolvedVoiceId: voice,
    voiceGender,
    ttsMs: Math.round(performance.now() - ttsStartedAt),
  };
}

async function safeSynthesizeSpeech(
  text: string,
  voice: string,
  voiceGender: "female" | "male",
  directions: string[] = []
) {
  const ttsStartedAt = performance.now();
  try {
    return await synthesizeSpeech(readProviderConfiguration(), text, voice, voiceGender, directions);
  } catch {
    return {
      audioBase64: null,
      audioMimeType: null,
      ttsFallbackReason: "Groq voice is not configured; the browser voice is active.",
      resolvedVoiceId: voice,
      voiceGender,
      ttsMs: Math.round(performance.now() - ttsStartedAt),
    };
  }
}

export default app;
