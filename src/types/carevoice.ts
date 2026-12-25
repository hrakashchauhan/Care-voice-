export type ActiveResidentId = "margaret" | "arthur";
export type ResidentId = ActiveResidentId | "lakshmi";
export type StudentRole = "female" | "male" | "unspecified";
export type SpeechLocale = "en-AU" | "en-IN" | "hi-IN";
export type TtsEngine = "system";
export type MoodLevel = 1 | 2 | 3 | 4;
export type ScreenId = "brief" | "roleplay" | "safety-pause" | "debrief" | "review";

export type ToneAssessment =
  | "patient_respectful"
  | "neutral"
  | "rushed_directive";

export type MargaretMood =
  | "defensive"
  | "hesitant"
  | "cautiously_open"
  | "reassured"
  | "paused_facilitator";

export interface SafetyPauseContext {
  trigger: "student" | "safety-check";
  reason?: string;
  facilitatorMessage?: string;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  turnId?: string;
}

export interface MemoryFact {
  text: string;
  type: "comfort" | "student" | "concern";
}

export interface ResidentProfile {
  id: ResidentId;
  name: string;
  gender: "female" | "male";
  age: number;
  room: string;
  scenarioTitle: string;
  conditionLabel: string;
  moodChipDefault: string;
  cardSummary: string;
  briefPrompt: string;
  status: "active" | "ready" | "coming-soon";
  avatar: string;
  portraitsByLevel?: Record<MoodLevel, string>;
  initialTrust: number;
  initialMoodLevel: MoodLevel;
  initialMoodLabel: string;
}

export interface ActiveResidentAudio {
  id: string;
  text: string;
  moodLevel: MoodLevel;
  audioBase64: string | null;
  audioMimeType: string | null;
  voiceStyleCue?: string;
  ttsFallbackReason?: string | null;
  resolvedVoiceId?: string;
  voiceGender?: "female" | "male";
}

export interface TranscriptTurn {
  id: string;
  speaker: "student" | "resident";
  text: string;
  timestamp: string;
  seconds: number;
  trust: number;
  moodLevel: MoodLevel;
  trustDelta?: number;
  isTurningPoint?: boolean;
  turningPointLabel?: string;
  isMemoryCheck?: boolean;
  memoryCheckLabel?: string;
  voiceStyleCue?: string;
  isFacilitator?: boolean;
  studentAudioId?: string;
  telemetry?: TurnTelemetry;
}

export interface TurnLatencyMetrics {
  sttMs: number;
  ragMs: number;
  llmMs: number;
  ttsMs: number;
  networkMs?: number;
  totalReplyMs: number;
}

export interface PolicyCitation {
  id: string;
  title: string;
  text?: string;
  pillar?: "communication" | "consent" | "dignity";
  scoringBasis?: string[];
  score?: number;
}

export interface TurnTelemetry {
  metrics: TurnLatencyMetrics;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  policyClauses: PolicyCitation[];
}

export interface TrustHistoryEntry {
  turn: number;
  trustScore: number;
  mood: string;
  impactReason: string;
}

export interface TurnPayload {
  audioBase64?: string;
  mimeType?: string;
  fallbackText?: string;
  sttMs?: number;
  studentAudioId?: string;
  speechMetrics?: { durationMs: number; wordCount: number; wordsPerMinute: number; interruptedResident: boolean };
}

export interface UsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
}

export interface ProviderInfo {
  provider: string;
  model: string;
}

export type DiagnosticEndpoint =
  | "/api/session/start"
  | "/api/session/finish"
  | "/api/turn"
  | "/api/feedback";

export interface DiagnosticTraceEntry {
  endpoint: DiagnosticEndpoint;
  status: number | null;
  latencyMs: number;
  fallback: "Unknown" | "Pending" | "Used" | "Not used";
}

export interface DiagnosticNetworkState {
  httpStatus: number | null;
  latencyMs: number | null;
  endpoint: DiagnosticEndpoint | null;
  fallback: DiagnosticTraceEntry["fallback"];
  lastError: string | null;
  trace: DiagnosticTraceEntry[];
}

export interface DiagnosticAudioState {
  mic: "Ready" | "Blocked";
  stt: "WebSpeech" | "Audio" | "Text";
  tts: "AudioClip" | "SpeechSynth" | "Idle";
  audioContext: "running" | "suspended";
  ttsError?: string | null;
  ttsMs?: number;
  ttsTurnId?: string | null;
  voiceName?: string | null;
  voiceGender?: "female" | "male";
}

export interface RoleplayEvaluatorState {
  trust: number;
  lastDelta: number;
  lastImpact: string;
  moodLevel: MoodLevel;
  moodLabel: string;
  margaretMood: MargaretMood;
  detectedTone: string;
  toneNote: string;
  memoryFacts: MemoryFact[];
  recalledToast: string | null;
  safetyStatus: "Clear" | "Check-In";
  safetyNote: string;
  turnCount: number;
  sessionTokens: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
}

export type FeedbackPillarSignal = "strong" | "developing" | "needs_focus";
export type FeedbackPillarRating = "Strong" | "Developing" | "Needs Attention";

export interface FeedbackPillar {
  score: number;
  signal: FeedbackPillarSignal;
  rating: FeedbackPillarRating;
  short_summary: string;
  scoring_basis: string[];
  coaching: string;
  quote: string | null;
  tip: string;
  policy_id: string;
  policy_title: string;
}

export interface DebriefReportData {
  overall_score: number;
  policyCitations?: PolicyCitation[];
  summary_headline: string;
  summary_overview: string;
  memorable_moment: {
    speaker: "student" | "margaret" | "arthur" | "resident";
    quote: string;
    why: string;
  } | null;
  pillars: {
    communication: FeedbackPillar;
    consent: FeedbackPillar;
    dignity: FeedbackPillar;
  };
  key_takeaway: string;
}

export const ACTIVE_SESSION_STORAGE_KEY = "carevoice_active_session_v1";
export const LOCAL_HISTORY_STORAGE_KEY = "carevoice_local_history_v1";

export interface LocalSession {
  sessionId: string;
  sessionToken: string;
  residentId: ActiveResidentId;
  studentRole: StudentRole;
  accentLocale: SpeechLocale;
  transcript: TranscriptTurn[];
  trustScore: number;
  trustHistory: TrustHistoryEntry[];
  memoryFacts: MemoryFact[];
  elapsedSeconds: number;
  distressTriggered: boolean;
  openingLine: string;
  savedAt: number;
}

export interface SavedDebriefRun {
  id: string;
  completedAt: string;
  residentId: ActiveResidentId;
  finalTrust: number;
  moodLabel: string;
  memoryFacts: MemoryFact[];
  summaryHeadline: string;
  keyTakeaway: string;
  transcript: TranscriptTurn[];
  feedback: DebriefReportData;
}
