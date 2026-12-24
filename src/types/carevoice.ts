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
  telemetry?: TurnTelemetry;
}

export interface TurnLatencyMetrics {
  sttMs: number;
  ragMs: number;
  llmMs: number;
  ttsMs: number;
  totalReplyMs: number;
}

export interface PolicyCitation {
  id: string;
  title: string;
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

export type FeedbackPillarRating = "Strong" | "Developing" | "Needs Attention";

export interface FeedbackPillar {
  rating: FeedbackPillarRating;
  coaching: string;
  quote: string | null;
  tip: string;
}

export interface DebriefReportData {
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
