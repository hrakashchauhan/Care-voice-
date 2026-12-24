import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  FeedbackTranscriptTurnSchema,
  MemoryFactSchema,
  ResidentIdSchema,
  StudentRoleSchema,
  TrustHistoryEntrySchema,
  type FeedbackTranscriptTurn,
  type MemoryFact,
} from "./prompts.ts";

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TOKEN_LENGTH = 150_000;
const localSecret = randomBytes(32);

const SessionSchema = z.object({
  id: z.string().uuid(),
  resident_id: ResidentIdSchema,
  student_role: StudentRoleSchema,
  accent_locale: z.enum(["en-AU", "en-IN", "hi-IN"]),
  opening_line: z.string().min(1).max(600),
  transcript: z.array(FeedbackTranscriptTurnSchema).max(50),
  trust_score: z.number().int().min(0).max(10),
  trust_history: z.array(TrustHistoryEntrySchema).max(26),
  memory_facts: z.array(MemoryFactSchema).max(12),
  turn_count: z.number().int().min(0).max(25),
  elapsed_seconds: z.number().int().min(0).max(7200),
  distress_triggered: z.boolean(),
  version: z.number().int().min(0).max(25),
  expires_at: z.number().int(),
}).strict();

export type ActivePracticeSession = z.infer<typeof SessionSchema> & {
  transcript: FeedbackTranscriptTurn[];
  memory_facts: MemoryFact[];
};

export class SessionConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "SessionConflictError";
  }
}

function signingKey(): Buffer {
  const configured = process.env.SESSION_SIGNING_SECRET?.trim();
  if (configured && Buffer.byteLength(configured, "utf8") >= 32) return Buffer.from(configured, "utf8");
  if (process.env.VERCEL?.trim()) throw new SessionConflictError("Session signing is not configured on this deployment.");
  return localSecret;
}

export function encodeSession(session: ActivePracticeSession): string {
  const payload = Buffer.from(JSON.stringify(SessionSchema.parse(session))).toString("base64url");
  const signature = createHmac("sha256", signingKey()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function decodeSession(token: string, sessionId: string): ActivePracticeSession | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts.every(Boolean)) return null;
  const [payload, signature] = parts;
  const expected = createHmac("sha256", signingKey()).update(payload).digest();
  let actual: Buffer;
  try { actual = Buffer.from(signature, "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = SessionSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (!parsed.success || parsed.data.id !== sessionId || parsed.data.expires_at <= Date.now()) return null;
    return parsed.data;
  } catch { return null; }
}

export function createActivePractice(input: {
  residentId: z.infer<typeof ResidentIdSchema>;
  studentRole: z.infer<typeof StudentRoleSchema>;
  accentLocale: "en-AU" | "en-IN" | "hi-IN";
  openingLine: string;
  initialTrust: number;
  memoryFacts?: MemoryFact[];
}): ActivePracticeSession {
  const trust = Math.max(0, Math.min(10, Math.round(input.initialTrust)));
  return SessionSchema.parse({
    id: randomUUID(),
    resident_id: input.residentId,
    student_role: input.studentRole,
    accent_locale: input.accentLocale,
    opening_line: input.openingLine,
    transcript: [],
    trust_score: trust,
    trust_history: [{ turn: 0, trustScore: trust, mood: "Hesitant", impactReason: "Session opening baseline" }],
    memory_facts: input.memoryFacts ?? [],
    turn_count: 0,
    elapsed_seconds: 0,
    distress_triggered: false,
    version: 0,
    expires_at: Date.now() + SESSION_TTL_MS,
  });
}

export function advanceSession(session: ActivePracticeSession, input: {
  transcript: unknown;
  trustScore: number;
  trustHistory: unknown;
  memoryFacts: unknown;
  turnCount: number;
  elapsedSeconds: number;
  distressTriggered: boolean;
}): ActivePracticeSession {
  if (session.turn_count >= 25 || input.turnCount !== session.turn_count + 1) {
    throw new SessionConflictError("25 turns completed. End the practice for feedback.");
  }
  return SessionSchema.parse({
    ...session,
    transcript: z.array(FeedbackTranscriptTurnSchema).max(50).parse(input.transcript),
    trust_score: Math.max(0, Math.min(10, Math.round(input.trustScore))),
    trust_history: z.array(TrustHistoryEntrySchema).max(26).parse(input.trustHistory),
    memory_facts: z.array(MemoryFactSchema).max(12).parse(input.memoryFacts),
    turn_count: input.turnCount,
    elapsed_seconds: Math.max(0, Math.min(7200, Math.floor(input.elapsedSeconds))),
    distress_triggered: input.distressTriggered,
    version: session.version + 1,
    expires_at: Date.now() + SESSION_TTL_MS,
  });
}

export function formatSessionTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}
