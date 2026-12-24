import { randomUUID } from "node:crypto";
import {
  FeedbackTranscriptTurnSchema,
  MemoryFactSchema,
  ResidentIdSchema,
  StudentRoleSchema,
  TrustHistoryEntrySchema,
  type FeedbackTranscriptTurn,
  type MemoryFact,
} from "./prompts.ts";
import { z } from "zod";

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 100;

export interface ActivePracticeSession {
  id: string;
  resident_id: z.infer<typeof ResidentIdSchema>;
  student_role: z.infer<typeof StudentRoleSchema>;
  opening_line: string;
  transcript: FeedbackTranscriptTurn[];
  trust_score: number;
  trust_history: Array<z.infer<typeof TrustHistoryEntrySchema>>;
  memory_facts: MemoryFact[];
  turn_count: number;
  elapsed_seconds: number;
  distress_triggered: boolean;
  version: number;
  expires_at: number;
  last_request_id: string | null;
  last_response: unknown;
}

const sessions = new Map<string, ActivePracticeSession>();

export class SessionConflictError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = "SessionConflictError";
  }
}

function pruneExpiredSessions(now = Date.now()): void {
  for (const [id, session] of sessions) {
    if (session.expires_at <= now) sessions.delete(id);
  }
}

export function createActivePractice(input: {
  residentId: z.infer<typeof ResidentIdSchema>;
  studentRole: z.infer<typeof StudentRoleSchema>;
  openingLine: string;
  initialTrust: number;
}): ActivePracticeSession {
  const now = Date.now();
  pruneExpiredSessions(now);
  if (sessions.size >= MAX_ACTIVE_SESSIONS) {
    throw new SessionConflictError("Practice capacity is temporarily full. Try again shortly.");
  }
  const trust = Math.max(0, Math.min(10, Math.round(input.initialTrust)));
  const session: ActivePracticeSession = {
    id: randomUUID(),
    resident_id: input.residentId,
    student_role: input.studentRole,
    opening_line: input.openingLine,
    transcript: [],
    trust_score: trust,
    trust_history: [{
      turn: 0,
      trustScore: trust,
      mood: "Hesitant",
      impactReason: "Session opening baseline",
    }],
    memory_facts: [],
    turn_count: 0,
    elapsed_seconds: 0,
    distress_triggered: false,
    version: 0,
    expires_at: now + SESSION_TTL_MS,
    last_request_id: null,
    last_response: null,
  };
  sessions.set(session.id, session);
  return session;
}

export function loadActivePracticeById(sessionId: string): ActivePracticeSession | null {
  pruneExpiredSessions();
  const session = sessions.get(sessionId);
  return session ? { ...session } : null;
}

export function saveActivePractice(input: {
  sessionId: string;
  expectedVersion: number;
  requestId: string;
  transcript: unknown;
  trustScore: number;
  trustHistory: unknown;
  memoryFacts: unknown;
  turnCount: number;
  elapsedSeconds: number;
  distressTriggered: boolean;
  response: unknown;
}): { duplicate: boolean; response?: unknown; version?: number } {
  const session = loadActivePracticeById(input.sessionId);
  if (!session) throw new SessionConflictError("This practice expired. Start a new practice.");
  if (session.last_request_id === input.requestId) {
    return { duplicate: true, response: session.last_response, version: session.version };
  }
  if (session.version !== input.expectedVersion) {
    throw new SessionConflictError("This practice changed in another request. Retry the turn.");
  }

  const current = sessions.get(input.sessionId)!;
  current.transcript = z.array(FeedbackTranscriptTurnSchema).max(120).parse(input.transcript);
  current.trust_score = Math.max(0, Math.min(10, Math.round(input.trustScore)));
  current.trust_history = z.array(TrustHistoryEntrySchema).max(120).parse(input.trustHistory);
  current.memory_facts = z.array(MemoryFactSchema).max(12).parse(input.memoryFacts);
  current.turn_count = Math.max(0, Math.min(20, Math.floor(input.turnCount)));
  current.elapsed_seconds = Math.max(0, Math.min(7200, Math.floor(input.elapsedSeconds)));
  current.distress_triggered = input.distressTriggered;
  current.version += 1;
  current.expires_at = Date.now() + SESSION_TTL_MS;
  current.last_request_id = input.requestId;
  current.last_response = input.response;
  return { duplicate: false, response: input.response, version: current.version };
}

export function finishActivePractice(sessionId: string): void {
  sessions.delete(sessionId);
}

export function formatSessionTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}
