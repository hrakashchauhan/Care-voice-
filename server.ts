import "dotenv/config";
import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  buildFacilitatorSafetyOverride,
  buildFeedbackPrompt,
  openingLines,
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
  callConfiguredProvider,
  generateStructuredWithRecovery,
  providerDisplayName,
  ProviderConfigurationError,
  readProviderConfiguration,
  transcribeWithGroq,
} from "./server/aiProviders.ts";
import {
  ActivePracticeSession,
  createActivePractice,
  finishActivePractice,
  formatSessionTimestamp,
  loadActivePracticeById,
  saveActivePractice,
  SessionConflictError,
} from "./server/sessionStore.ts";
import { retrievePolicy } from "./server/rag.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === "production" || ["start", "preview"].includes(process.env.npm_lifecycle_event ?? "");
const PORT = Number(process.env.PORT || 3000);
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
  if (count > 30) {
    res.set("Retry-After", "60").status(429).json({error: "Please pause for a minute before trying again."});
    return;
  }
  next();
});
app.use(express.json({limit: "5mb"}));
app.use(((err, _req, res, next) => {
  if (err.status === 413 || err.status === 400) {
    res.status(400).json({error: "Invalid or oversized JSON request."});
  } else next(err);
}) as express.ErrorRequestHandler);

app.get("/api/healthz", (_req, res) => {
  res.json({ status: "ok", sessionStorage: "ephemeral" });
});

app.post("/api/session/finish", (req, res) => {
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
    res.status(400).json({ error: "A valid active session is required." });
    return;
  }
  if (!loadActivePracticeById(sessionId)) {
    res.status(404).json({ error: "This active practice could not be found." });
    return;
  }
  finishActivePractice(sessionId);
  res.status(204).end();
});

app.post("/api/session/start", (req, res) => {
  const parsed = SessionStartRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({error: "Invalid session start parameters."});
    return;
  }
  try {
    const session = createActivePractice({
      residentId: parsed.data.residentId,
      studentRole: parsed.data.studentRole,
      openingLine: openingLines[parsed.data.residentId],
      initialTrust: 4,
    });
    res.status(201).json({
      ...clientSession(session),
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
      requestId,
      elapsedSeconds,
      audioBase64,
      mimeType,
      fallbackText,
      clientSttMs,
    } = parsedReq.data;
    const session = loadActivePracticeById(sessionId);
    if (!session) {
      res.status(404).json({ error: "This active practice could not be found. Reload to resume." });
      return;
    }
    if (session.turn_count >= 20) {
      res.status(409).json({ error: "20 turns completed. End the practice for feedback." });
      return;
    }

    const requestStartedAt = performance.now();
    const config = readProviderConfiguration();
    const sttStartedAt = performance.now();
    const transcriptForTurn = fallbackText?.trim() || await transcribeWithGroq(
      config, {base64: audioBase64!, mimeType: normalizeAudioMimeType(mimeType)}
    );
    const sttMs = fallbackText
      ? Math.max(0, clientSttMs ?? 0)
      : Math.round(performance.now() - sttStartedAt);
    if (!transcriptForTurn || transcriptForTurn.length > 2000) {
      res.status(422).json({error: "Please speak clearly for a shorter time or use text."});
      return;
    }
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
      policyEvidence,
      fallbackText: transcriptForTurn,
      hasAudio: false,
    });
    const llmStartedAt = performance.now();
    const generated = await generateStructuredWithRecovery({
      primaryProvider: config.primaryProvider,
      fallbackProviders: config.fallbackProviders,
      initialPrompt: userPrompt,
      validate: (value) => TurnModelOutputSchema.safeParse(value),
      callProvider: (providerId, prompt) => callConfiguredProvider(providerId, config, {
        systemInstruction,
        userPrompt: prompt,
        schemaName: "carevoice_turn",
        jsonSchema: TURN_RESPONSE_JSON_SCHEMA,
      }),
    });
    const llmMs = Math.round(performance.now() - llmStartedAt);
    const provider = providerDisplayName(generated.provider);
    const model = generated.model;
    const fallbackUsed = generated.fallbackUsed;
    const usage: unknown = generated.usage;
    const ruleDistressDetected = detectExplicitStudentDistress(transcriptForTurn);
    const modelDistressDetected =
      generated.data.student_distress_detected && hasStudentDistressAttribution(transcriptForTurn);
    const triggeredSafety = ruleDistressDetected || modelDistressDetected;
    const validatedOutput: TurnModelOutput = {
      ...generated.data,
      student_transcript: transcriptForTurn.trim(),
      student_distress_detected: triggeredSafety,
      trust_delta: enforceToneTrustDelta(
        generated.data.tone_assessment,
        generated.data.trust_delta
      ),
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
        : enforceToneTrustDelta(rawFinalOutput.tone_assessment, rawFinalOutput.trust_delta),
    };

    const cleanSpokenReply = sanitizeSpokenDialogue(rawFinalOutput.spoken_reply);
    if (!cleanSpokenReply) throw new Error("Empty dialogue");
    const finalOutput: TurnModelOutput = {
      ...rawFinalOutput,
      spoken_reply: cleanSpokenReply,
    };

    const newTrust = triggeredSafety
      ? currentTrust
      : clampTrust(currentTrust + finalOutput.trust_delta);

    const moodMeta = getMoodDisplay(session.resident_id, newTrust, triggeredSafety);
    const normalizedMood = triggeredSafety ? "paused_facilitator" : moodMeta.moodKey;
    const updatedMemoryFacts = mergeMemoryFacts(
      session.memory_facts,
      finalOutput.memoryFacts,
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
    const responseData = {
      ...finalOutput,
      provider,
      model,
      fallbackUsed,
      margaret_mood: normalizedMood,
      newTrust,
      moodLevel: moodMeta.level,
      moodLabel: moodMeta.label,
      memoryFacts: updatedMemoryFacts,
      usage,
      metrics: {
        sttMs,
        ragMs,
        llmMs,
        ttsMs: 0,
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
    const saved = saveActivePractice({
      sessionId: session.id,
      expectedVersion: session.version,
      requestId,
      transcript: nextTranscript,
      trustScore: newTrust,
      trustHistory: nextTrustHistory,
      memoryFacts: updatedMemoryFacts,
      turnCount: nextTurnCount,
      elapsedSeconds,
      distressTriggered: responseData.distressTriggered,
      response: responseData,
    });
    res.json(saved.duplicate ? saved.response : responseData);
  } catch (err) {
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

    const session = loadActivePracticeById(parsedReq.data.sessionId);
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
    const generated = await generateStructuredWithRecovery({
      primaryProvider: config.primaryProvider,
      fallbackProviders: config.fallbackProviders,
      initialPrompt: userPrompt,
      validate: (value) => FeedbackReportSchema.safeParse(value),
      callProvider: (provider, prompt) =>
        callConfiguredProvider(provider, config, {
          systemInstruction,
          userPrompt: prompt,
          schemaName: "carevoice_feedback",
          jsonSchema: FEEDBACK_RESPONSE_JSON_SCHEMA,
        }),
    });

    // Anti-hallucination server-side quote grounding check
    const groundedReport = verifyAndGroundFeedbackReport(
      generated.data,
      transcript,
      session.resident_id
    );

    finishActivePractice(session.id);
    res.json({
      ...groundedReport,
      provider: providerDisplayName(generated.provider),
      model: generated.model,
      fallbackUsed: generated.fallbackUsed,
      usage: generated.usage,
      policyCitations: policyResult.clauses.map(({ id, title }) => ({ id, title })),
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

startServer();
