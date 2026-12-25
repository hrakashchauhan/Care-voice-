import { ActiveResidentId, MoodLevel } from "../types/carevoice";

export const MIN_RECORDING_MS = 400;
export const AUDIO_VOLUME_STORAGE_KEY = "carevoice_audio_volume_v1";
export const VAD_MIN_THRESHOLD = 0.032;
export const VAD_NOISE_MULTIPLIER = 2.0;
export const VAD_CALIBRATION_MS = 300;
export const DEFAULT_WAV_GAIN_BOOST = 1.65;
export const MAX_WAV_GAIN = 2.0;

export function sanitizeVerbatimDialogue(rawText: string): string {
  return rawText
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]+\*/g, " ")
    .trim()
    .replace(/^(?:say|speak|whisper|reply)\s+[a-z ,]+:\s*/i, "")
    .replace(/^(?:margaret|arthur|facilitator|simulation facilitator)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[“"'`]+|[”"'`]+$/g, "")
    .trim();
}

export interface VolumeState {
  volume: number;
  muted: boolean;
}

export interface VoiceCaptureOptions {
  onInterimText?: (text: string) => void;
}

export interface PlaybackState {
  isPlaying: boolean;
  progress: number;
  currentTime: number;
  duration: number;
  usingFallback: boolean;
  activeTurnId?: string | null;
  ttsEngine?: "AudioClip" | "SpeechSynth" | "Idle";
  ttsError?: string | null;
  ttsMs?: number;
  ttsTurnId?: string | null;
  voiceName?: string | null;
  resolvedVoiceId?: string | null;
  voiceGender?: "female" | "male";
}

const FEMALE = /\b(?:zira|hazel|susan|linda|catherine|karen|aria|jenny|sara|sonia|libby|natasha|neerja|heera|samantha|victoria|female|google uk english female|google us english)\b/i;
const MALE = /\b(?:david|mark|george|daniel|guy|ryan|james|alex|oliver|ravi|prabhat|male|google uk english male)\b/i;
const NATURAL_VOICE_RE = /\b(?:natural|neural|online)\b/i;
const PREFERRED_QUALITY_VOICE_RE =
  /google uk english (?:female|male)|google us english|\bmicrosoft (?:libby|sonia|aria|natasha|ryan|guy)\b|\b(?:samantha|karen|daniel)\b/i;
const LEGACY_ROBOTIC_VOICE_RE = /\bmicrosoft (?:zira|david|mark)\b/i;

export function selectBrowserVoice(voices: SpeechSynthesisVoice[], gender: "female" | "male", locale: string): SpeechSynthesisVoice | null {
  const wanted = gender === "female" ? FEMALE : MALE;
  const blocked = gender === "female" ? MALE : FEMALE;
  const eligible = voices.filter((voice) => wanted.test(voice.name) && !blocked.test(voice.name));
  if (eligible.length === 0) return null;

  const normalizedLocale = locale.toLowerCase().replace(/_/g, "-");
  const language = normalizedLocale.split("-")[0];

  const scoreVoice = (voice: SpeechSynthesisVoice): number => {
    const voiceLang = voice.lang.toLowerCase().replace(/_/g, "-");
    let score = 0;
    if (voiceLang === normalizedLocale) score += 90;
    else if (voiceLang.startsWith(language)) score += 15;
    else if (voiceLang.startsWith("en")) score += 5;

    if (NATURAL_VOICE_RE.test(voice.name)) score += 40;
    if (PREFERRED_QUALITY_VOICE_RE.test(voice.name)) score += 25;
    if (LEGACY_ROBOTIC_VOICE_RE.test(voice.name)) score -= 85;
    return score;
  };

  let best = eligible[0];
  let bestScore = scoreVoice(best);
  for (let i = 1; i < eligible.length; i += 1) {
    const candidate = eligible[i];
    const candidateScore = scoreVoice(candidate);
    if (candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
    }
  }
  return best;
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

export function computeBoostedGain(volume: number, muted: boolean): number {
  if (muted) return 0;
  return Math.min(MAX_WAV_GAIN, clampVolume(volume) * DEFAULT_WAV_GAIN_BOOST);
}

export function normalizeAgedCareTranscript(text: string): string {
  return text
    .replace(/\btake\s+(?:a\s+)?about\b/gi, "take a bath")
    .replace(/\bsponge\s+about\b/gi, "sponge bath")
    .replace(/\bbed\s+about\b/gi, "bed bath")
    .replace(/\b(warm|warmer|soft)\s+tower(s?)\b/gi, "$1 towel$2")
    .replace(/\bmargret\b/gi, "Margaret")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeVadThreshold(noiseFloor: number): number {
  const safeFloor = Number.isFinite(noiseFloor) ? Math.max(0, noiseFloor) : 0;
  return Math.max(VAD_MIN_THRESHOLD, safeFloor * VAD_NOISE_MULTIPLIER);
}

export class AdaptiveVadDetector {
  private startedAt: number;
  private calibrationMs: number;
  private noiseSamples: number[] = [];
  private noiseFloor = 0;
  public heard = false;
  public lastVoiceAt = 0;

  constructor(startedAt = Date.now(), calibrationMs = VAD_CALIBRATION_MS) {
    this.startedAt = startedAt;
    this.calibrationMs = Math.max(0, calibrationMs);
  }

  reset(startedAt = Date.now()): void {
    this.startedAt = startedAt;
    this.noiseSamples = [];
    this.noiseFloor = 0;
    this.heard = false;
    this.lastVoiceAt = 0;
  }

  markSpeechHeard(now = Date.now()): void {
    this.heard = true;
    this.lastVoiceAt = now;
  }

  getNoiseFloor(): number {
    return this.noiseFloor;
  }

  getThreshold(): number {
    return computeVadThreshold(this.noiseFloor);
  }

  isCalibrating(now = Date.now()): boolean {
    return now - this.startedAt < this.calibrationMs;
  }

  processAmplitude(amplitude: number, now = Date.now()): {
    calibrating: boolean;
    speechDetected: boolean;
    threshold: number;
    noiseFloor: number;
  } {
    const safeAmp = Math.max(0, Math.min(1, Number.isFinite(amplitude) ? amplitude : 0));
    if (this.isCalibrating(now)) {
      this.noiseSamples.push(safeAmp);
      const sum = this.noiseSamples.reduce((acc, sample) => acc + sample, 0);
      this.noiseFloor = sum / this.noiseSamples.length;
      return {
        calibrating: true,
        speechDetected: false,
        threshold: this.getThreshold(),
        noiseFloor: this.noiseFloor,
      };
    }

    const threshold = this.getThreshold();
    const speechDetected = safeAmp > threshold;
    if (speechDetected) {
      this.heard = true;
      this.lastVoiceAt = now;
    }
    return {
      calibrating: false,
      speechDetected,
      threshold,
      noiseFloor: this.noiseFloor,
    };
  }
}

export async function waitForVoices(synthesis: SpeechSynthesis, timeoutMs = 600): Promise<SpeechSynthesisVoice[]> {
  const initial = synthesis.getVoices();
  if (initial.length) return initial;
  return await new Promise((resolve) => {
    let settled = false;
    const done = () => { if (settled) return; settled = true; clearTimeout(timer); synthesis.removeEventListener("voiceschanged", done); resolve(synthesis.getVoices()); };
    const timer = setTimeout(done, timeoutMs);
    synthesis.addEventListener("voiceschanged", done);
  });
}

export interface RecordedAudioResult {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  tooShort: boolean;
  fallbackText?: string;
  sttMs?: number;
}

export interface MicRecorderSession {
  startedAt: number;
  stop: () => Promise<RecordedAudioResult | null>;
  cancel: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionAlternativeLike> {
  isFinal?: boolean;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: unknown) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export function isAccidentalShortTap(durationMs: number): boolean {
  if (!Number.isFinite(durationMs)) return true;
  return durationMs < MIN_RECORDING_MS;
}

export function supportsSpeechRecognition(target: object | null): boolean {
  if (!target) return false;
  const browser = target as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return (
    typeof browser.SpeechRecognition === "function" ||
    typeof browser.webkitSpeechRecognition === "function"
  );
}

export function getPreferredSpeechInput(target: object | null): "WebSpeech" | "Audio" {
  return supportsSpeechRecognition(target) ? "WebSpeech" : "Audio";
}

export function extractSpeechTranscript(
  results: ArrayLike<SpeechRecognitionResultLike>,
  resultIndex = 0
): { finalText: string; interimText: string } {
  const finalParts: string[] = [];
  const interimParts: string[] = [];
  for (let index = Math.max(0, resultIndex); index < results.length; index += 1) {
    const result = results[index];
    const text = result?.[0]?.transcript?.trim();
    if (!text) continue;
    if (result?.isFinal) finalParts.push(text);
    else interimParts.push(text);
  }
  return {
    finalText: finalParts.join(" ").trim(),
    interimText: interimParts.join(" ").trim(),
  };
}

export function extractFinalSpeechText(
  results: ArrayLike<SpeechRecognitionResultLike>,
  resultIndex = 0
): string {
  return extractSpeechTranscript(results, resultIndex).finalText;
}

export function pickSupportedRecorderMime(
  isTypeSupported?: (mime: string) => boolean
): string {
  const checker =
    isTypeSupported ||
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (m: string) => MediaRecorder.isTypeSupported(m)
      : undefined);

  if (!checker) return "";

  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  for (const mime of candidates) {
    if (checker(mime)) return mime;
  }
  return "";
}

export function computeNormalizedAmplitude(bins: ArrayLike<number>): number {
  if (!bins || bins.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < bins.length; i++) {
    const norm = Math.max(0, Math.min(1, Number(bins[i] || 0) / 255));
    sumSq += norm * norm;
  }
  const rms = Math.sqrt(sumSq / bins.length);
  // Gentle conversational speech gain curve clamped cleanly 0..1
  return Math.max(0, Math.min(1, rms * 1.85));
}

export function smoothAmplitude(previous: number, target: number, factor = 0.28): number {
  const safePrev = Number.isFinite(previous) ? previous : 0;
  const safeTarget = Math.max(0, Math.min(1, Number.isFinite(target) ? target : 0));
  return safePrev + (safeTarget - safePrev) * factor;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = res.indexOf(",");
      resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Could not read recorded audio."));
    reader.readAsDataURL(blob);
  });
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.includes(",") ? base64.split(",")[1] : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

class VoiceAudioController {
  private audioCtx: AudioContext | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private rafId: number | null = null;
  private fallbackTimer: number | null = null;
  private amplitudeListeners = new Set<(amp: number) => void>();
  private rawAmplitudeListeners = new Set<(amp: number) => void>();
  private volumeListeners = new Set<(state: VolumeState) => void>();
  private currentAmp = 0;
  private volume = 1;
  private muted = false;

  // Caches raw audio clips cleanly by turnId, line key, and studentAudioId
  private turnClipCache = new Map<string, {
    audioBase64: string;
    mimeType: string;
    engine: "AudioClip";
  }>();
  private studentClipCache = new Map<string, {
    audioBase64: string;
    mimeType: string;
  }>();
  private lineUrlCache = new Map<string, string>();
  private turnUrlCache = new Map<string, string>();

  constructor() {
    const persisted = this.readPersistedVolumeState();
    if (persisted) {
      this.volume = persisted.volume;
      this.muted = persisted.muted;
    }
  }

  private getStorage(): Storage | null {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
      }
      if (typeof globalThis !== "undefined") {
        const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
        if (desc && "value" in desc && desc.value) {
          return desc.value as Storage;
        }
      }
    } catch {
      // Storage blocked
    }
    return null;
  }

  private readPersistedVolumeState(): VolumeState | null {
    const storage = this.getStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(AUDIO_VOLUME_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<VolumeState> | null;
      if (!parsed || typeof parsed !== "object") return null;
      return {
        volume: typeof parsed.volume === "number" ? clampVolume(parsed.volume) : 1,
        muted: Boolean(parsed.muted),
      };
    } catch {
      return null;
    }
  }

  private persistVolumeState(): void {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      storage.setItem(
        AUDIO_VOLUME_STORAGE_KEY,
        JSON.stringify({ volume: this.volume, muted: this.muted })
      );
    } catch {
      // Ignore storage quota/security errors
    }
  }

  private getEffectiveVolume(): number {
    return this.muted ? 0 : this.volume;
  }

  private applyEffectiveVolume(): void {
    const effective = this.getEffectiveVolume();
    if (this.masterGain) {
      this.masterGain.gain.value = computeBoostedGain(this.volume, this.muted);
    }
    if (this.audioEl) {
      this.audioEl.volume = effective;
    }
  }

  getVolumeState(): VolumeState {
    const persisted = this.readPersistedVolumeState();
    if (persisted) {
      this.volume = persisted.volume;
      this.muted = persisted.muted;
    }
    return { volume: this.volume, muted: this.muted };
  }

  setVolume(nextVolume: number): VolumeState {
    this.volume = clampVolume(nextVolume);
    this.persistVolumeState();
    this.applyEffectiveVolume();
    const state = { volume: this.volume, muted: this.muted };
    for (const listener of this.volumeListeners) {
      listener(state);
    }
    return state;
  }

  setMuted(muted: boolean): VolumeState {
    this.muted = Boolean(muted);
    this.persistVolumeState();
    this.applyEffectiveVolume();
    const state = { volume: this.volume, muted: this.muted };
    for (const listener of this.volumeListeners) {
      listener(state);
    }
    return state;
  }

  subscribeVolume(listener: (state: VolumeState) => void): () => void {
    this.volumeListeners.add(listener);
    return () => {
      this.volumeListeners.delete(listener);
    };
  }

  getAudioContextState(): "running" | "suspended" {
    return this.audioCtx?.state === "running" ? "running" : "suspended";
  }

  private getOrCreateAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (this.audioCtx && this.audioCtx.state !== "closed") {
      return this.audioCtx;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.audioCtx = new Ctor();
      this.masterCompressor = null;
      this.masterGain = null;
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private getOrCreateOutputInput(ctx: AudioContext): AudioNode {
    if (
      this.masterCompressor &&
      this.masterGain &&
      this.masterCompressor.context === ctx &&
      this.masterGain.context === ctx
    ) {
      this.masterGain.gain.value = computeBoostedGain(this.volume, this.muted);
      return this.masterCompressor;
    }
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 24;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;

    const gain = ctx.createGain();
    gain.gain.value = computeBoostedGain(this.volume, this.muted);
    compressor.connect(gain);
    gain.connect(ctx.destination);

    this.masterCompressor = compressor;
    this.masterGain = gain;
    return compressor;
  }

  /**
   * Call directly inside user-gesture handlers ("Start Voice Conversation",
   * Mic, or Replay) so autoplay policies allow immediate voice playback and
   * browser voices are warmed up.
   */
  unlockAudioContext(): void {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      void waitForVoices(window.speechSynthesis, 600);
    }
    const ctx = this.getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        // Ignore resume failure in restricted environments
      });
    }
    try {
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore silent unlock fallback error
    }
  }

  subscribeAmplitude(listener: (amp: number) => void): () => void {
    this.amplitudeListeners.add(listener);
    return () => {
      this.amplitudeListeners.delete(listener);
    };
  }

  subscribeRawAmplitude(listener: (amp: number) => void): () => void {
    this.rawAmplitudeListeners.add(listener);
    return () => {
      this.rawAmplitudeListeners.delete(listener);
    };
  }

  private emitRawAmplitude(rawTarget: number): void {
    const safe = Math.max(0, Math.min(1, Number.isFinite(rawTarget) ? rawTarget : 0));
    for (const listener of this.rawAmplitudeListeners) {
      listener(safe);
    }
  }

  emitAmplitude(rawTarget: number): void {
    const reduced = prefersReducedMotion();
    const next = reduced ? 0 : smoothAmplitude(this.currentAmp, rawTarget);
    this.currentAmp = next;
    for (const listener of this.amplitudeListeners) {
      listener(next);
    }
  }

  cacheTurnAudio(
    turnId: string,
    audioBase64: string | null | undefined,
    mimeType: string | null | undefined,
    engine: "AudioClip" = "AudioClip"
  ): void {
    if (!turnId || !audioBase64) return;
    this.turnClipCache.set(turnId, {
      audioBase64,
      mimeType: mimeType || "audio/wav",
      engine,
    });
  }

  hasCachedTurnAudio(turnId: string): boolean {
    return this.turnClipCache.has(turnId);
  }

  cacheStudentClip(
    studentAudioId: string,
    audioBase64: string | null | undefined,
    mimeType: string | null | undefined
  ): void {
    if (!studentAudioId || !audioBase64) return;
    if (this.studentClipCache.size >= 50 && !this.studentClipCache.has(studentAudioId)) {
      const oldestKey = this.studentClipCache.keys().next().value;
      if (oldestKey !== undefined) this.studentClipCache.delete(oldestKey);
    }
    this.studentClipCache.set(studentAudioId, {
      audioBase64,
      mimeType: mimeType || "audio/webm",
    });
  }

  hasStudentClip(studentAudioId: string): boolean {
    return this.studentClipCache.has(studentAudioId);
  }

  clearSessionCache(): void {
    this.stop();
    for (const url of this.lineUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    for (const url of this.turnUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.turnClipCache.clear();
    this.studentClipCache.clear();
    this.lineUrlCache.clear();
    this.turnUrlCache.clear();
  }

  private playbackId = 0;
  stop(): void {
    this.playbackId++;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.fallbackTimer !== null) {
      window.clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.bufferSource) {
      try {
        this.bufferSource.onended = null;
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // already stopped
      }
      this.bufferSource = null;
    }
    if (this.playbackAnalyser) {
      try {
        this.playbackAnalyser.disconnect();
      } catch {
        // ignore
      }
      this.playbackAnalyser = null;
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
      this.audioEl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.currentAmp = 0;
    for (const listener of this.amplitudeListeners) {
      listener(0);
    }
  }

  async startMicRecording(): Promise<MicRecorderSession> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      throw new Error("Microphone recording is unavailable in this browser.");
    }

    // Abort any overlapping resident voice immediately before capturing student mic
    this.stop();

    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const chosenMime = pickSupportedRecorderMime();
    let recorder: MediaRecorder;
    try {
      recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
    } catch (error) {
      stream.getTracks().forEach(track => track.stop());
      throw error;
    }

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    // Real-time AnalyserNode attached to active microphone stream (no output echo)
    let micSource: MediaStreamAudioSourceNode | null = null;
    let micAnalyser: AnalyserNode | null = null;
    let micRafId: number | null = null;
    const ctx = this.getOrCreateAudioContext();
    if (ctx) {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
        micSource = ctx.createMediaStreamSource(stream);
        micAnalyser = ctx.createAnalyser();
        micAnalyser.fftSize = 64;
        micAnalyser.smoothingTimeConstant = 0.72;
        micSource.connect(micAnalyser);

        const bins = new Uint8Array(micAnalyser.frequencyBinCount);
        const tickMicAmp = () => {
          if (!micAnalyser) return;
          micAnalyser.getByteFrequencyData(bins);
          const amp = computeNormalizedAmplitude(bins);
          this.emitRawAmplitude(amp);
          this.emitAmplitude(amp);
          micRafId = requestAnimationFrame(tickMicAmp);
        };
        micRafId = requestAnimationFrame(tickMicAmp);
      } catch {
        // Non-fatal if AudioContext unavailable
      }
    }

    const startedAt = performance.now();
    let cancelled = false;

    const cleanupStream = () => {
      if (micRafId !== null) {
        cancelAnimationFrame(micRafId);
        micRafId = null;
      }
      if (micSource) {
        try {
          micSource.disconnect();
        } catch {
          // ignore
        }
        micSource = null;
      }
      if (micAnalyser) {
        try {
          micAnalyser.disconnect();
        } catch {
          // ignore
        }
        micAnalyser = null;
      }
      stream.getTracks().forEach((t) => t.stop());
      this.emitRawAmplitude(0);
      this.emitAmplitude(0);
    };

    try {
      recorder.start(150);
    } catch (error) {
      cleanupStream();
      throw error;
    }

    return {
      startedAt,
      stop: () =>
        new Promise<RecordedAudioResult | null>((resolve) => {
          const durationMs = performance.now() - startedAt;
          const tooShort = isAccidentalShortTap(durationMs);

          if (recorder.state === "inactive") {
            cleanupStream();
            resolve(
              tooShort
                ? { audioBase64: "", mimeType: chosenMime || "audio/webm", durationMs, tooShort: true }
                : null
            );
            return;
          }

          recorder.onstop = async () => {
            cleanupStream();
            if (cancelled) {
              resolve(null);
              return;
            }
            const finalMime = (recorder.mimeType || chosenMime || "audio/webm").trim();
            if (tooShort) {
              resolve({
                audioBase64: "",
                mimeType: finalMime,
                durationMs,
                tooShort: true,
              });
              return;
            }
            if (chunks.length === 0) {
              resolve(null);
              return;
            }
            const blob = new Blob(chunks, { type: finalMime || "audio/webm" });
            if (blob.size < 200) {
              resolve({
                audioBase64: "",
                mimeType: finalMime,
                durationMs,
                tooShort: true,
              });
              return;
            }
            try {
              const audioBase64 = await blobToBase64(blob);
              resolve({
                audioBase64,
                mimeType: finalMime,
                durationMs,
                tooShort: false,
              });
            } catch {
              resolve(null);
            }
          };

          recorder.stop();
        }),
      cancel: () => {
        cancelled = true;
        if (recorder.state !== "inactive") {
          recorder.stop();
        } else {
          cleanupStream();
        }
      },
    };
  }

  async startVoiceCapture(
    locale: string = "en-AU",
    options?: VoiceCaptureOptions
  ): Promise<MicRecorderSession> {
    const speechWindow =
      typeof window === "undefined"
        ? null
        : (window as Window & {
            SpeechRecognition?: SpeechRecognitionConstructor;
            webkitSpeechRecognition?: SpeechRecognitionConstructor;
          });
    const RecognitionConstructor =
      speechWindow?.SpeechRecognition || speechWindow?.webkitSpeechRecognition;
    const speechStartedAt = performance.now();
    let recognition: SpeechRecognitionLike | null = null;
    let recognitionStarted = false;
    let recognitionFailed = false;
    let recognitionEnded = false;
    let recognizedText = "";
    let finishRecognition: (() => void) | null = null;
    const recognitionEndedPromise = new Promise<void>((resolve) => {
      finishRecognition = resolve;
    });

    if (RecognitionConstructor) {
      try {
        recognition = new RecognitionConstructor();
        recognition.lang = locale;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.onresult = (event) => {
          const speechEvent = event as SpeechRecognitionEventLike;
          const { finalText, interimText } = extractSpeechTranscript(
            speechEvent.results,
            speechEvent.resultIndex ?? 0
          );
          if (finalText) {
            recognizedText = [recognizedText, finalText].filter(Boolean).join(" ");
          }
          const preview = normalizeAgedCareTranscript(
            [recognizedText, interimText].filter(Boolean).join(" ")
          );
          if (preview) {
            options?.onInterimText?.(preview);
          }
        };
        recognition.onerror = () => {
          recognitionFailed = true;
        };
        recognition.onend = () => {
          recognitionEnded = true;
          finishRecognition?.();
        };
        recognition.start();
        recognitionStarted = true;
      } catch {
        recognitionFailed = true;
        recognition = null;
      }
    }

    let recorderSession: MicRecorderSession | null = null;
    try {
      recorderSession = await this.startMicRecording();
    } catch (error) {
      if (!recognitionStarted || (error instanceof DOMException && error.name === "NotAllowedError")) {
        recognition?.abort();
        throw error;
      }
    }

    if (!recognitionStarted && !recorderSession) {
      throw new Error("Voice input is unavailable in this browser.");
    }

    const startedAt = recorderSession?.startedAt ?? speechStartedAt;
    let cancelled = false;
    return {
      startedAt,
      stop: async () => {
        const durationMs = performance.now() - startedAt;
        let recognitionStoppedAt: number | null = null;
        let audioPromise: Promise<RecordedAudioResult | null> = Promise.resolve(null);
        if (recorderSession) audioPromise = recorderSession.stop();

        if (recognition && recognitionStarted && !recognitionEnded) {
          try {
            recognitionStoppedAt = performance.now();
            recognition.stop();
          } catch {
            recognitionFailed = true;
          }
        } else {
          finishRecognition?.();
        }

        await Promise.race([
          recognitionEndedPromise,
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]);
        const sttMs = recognitionStoppedAt === null
          ? 0
          : Math.max(0, Math.round(performance.now() - recognitionStoppedAt));
        const recordedAudio = await audioPromise;
        if (cancelled) return null;

        const tooShort = isAccidentalShortTap(durationMs);
        if (tooShort) {
          return {
            audioBase64: "",
            mimeType: recordedAudio?.mimeType || "audio/webm",
            durationMs,
            tooShort: true,
          };
        }

        const normalizedRecognized = normalizeAgedCareTranscript(recognizedText.trim());
        if (normalizedRecognized && !recognitionFailed) {
          return {
            audioBase64:
              recordedAudio && !recordedAudio.tooShort
                ? recordedAudio.audioBase64
                : "",
            mimeType: recordedAudio?.mimeType || "text/plain",
            durationMs,
            tooShort: false,
            fallbackText: normalizedRecognized,
            sttMs,
          };
        }
        if (recordedAudio) return { ...recordedAudio, durationMs, tooShort: false };
        return null;
      },
      cancel: () => {
        cancelled = true;
        try {
          recognition?.abort();
        } catch {
          recognitionFailed = true;
        }
        recorderSession?.cancel();
        finishRecognition?.();
      },
    };
  }

  private resolvePlaybackIdentity(
    residentId: ActiveResidentId,
    options?: {
      isFacilitator?: boolean;
      resolvedVoiceId?: string;
      voiceGender?: "female" | "male";
      voiceName?: string;
    }
  ): { voiceGender: "female" | "male"; resolvedVoiceId: string; voiceName: string } {
    const voiceGender: "female" | "male" =
      options?.voiceGender ??
      (options?.isFacilitator ? "female" : residentId === "arthur" ? "male" : "female");
    const resolvedVoiceId =
      options?.resolvedVoiceId ??
      (options?.isFacilitator ? "autumn" : residentId === "arthur" ? "daniel" : "diana");
    const displayId = resolvedVoiceId
      ? `${resolvedVoiceId[0].toUpperCase()}${resolvedVoiceId.slice(1)}`
      : "Voice";
    const voiceName = options?.voiceName ?? `${displayId} (Orpheus WAV)`;
    return { voiceGender, resolvedVoiceId, voiceName };
  }

  async playAudioBase64(
    text: string,
    residentId: ActiveResidentId,
    moodLevel: MoodLevel,
    audioBase64: string | null | undefined,
    mimeType: string | null | undefined,
    onState: (state: PlaybackState) => void,
    options?: {
      turnId?: string;
      isFacilitator?: boolean;
      ttsEngine?: "system";
      speechLocale?: string;
      ttsError?: string;
      ttsMs?: number;
      resolvedVoiceId?: string;
      voiceGender?: "female" | "male";
      voiceName?: string;
    }
  ): Promise<void> {
    this.stop();

    const turnId = options?.turnId ?? null;
    if (turnId && audioBase64) {
      this.cacheTurnAudio(
        turnId,
        audioBase64,
        mimeType,
        "AudioClip"
      );
    }

    const effectiveClip =
      audioBase64
        ? {
            audioBase64,
            mimeType: mimeType || "audio/wav",
            engine: "AudioClip" as const,
          }
        : turnId
        ? this.turnClipCache.get(turnId)
        : undefined;

    if (!effectiveClip?.audioBase64) {
      await this.speakBrowserFallback(text, residentId, onState, {
        ...options,
        ttsError: options?.ttsError,
      });
      return;
    }
    const playbackEngine = effectiveClip.engine;
    const identity = this.resolvePlaybackIdentity(residentId, options);

    // Prefer Web Audio API AudioBufferSourceNode + AnalyserNode + Master GainNode
    const ctx = this.getOrCreateAudioContext();
    if (ctx) {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
        const rawBytes = base64ToUint8Array(effectiveClip.audioBase64);
        const arrayBuf = rawBytes.buffer.slice(
          rawBytes.byteOffset,
          rawBytes.byteOffset + rawBytes.byteLength
        ) as ArrayBuffer;
        const audioBuffer = await ctx.decodeAudioData(arrayBuf);
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.78;
        const outputInput = this.getOrCreateOutputInput(ctx);
        source.connect(analyser);
        analyser.connect(outputInput);

        this.bufferSource = source;
        this.playbackAnalyser = analyser;

        const duration = Math.max(0.5, audioBuffer.duration);
        const startedAtCtx = ctx.currentTime;
        const freqBins = new Uint8Array(analyser.frequencyBinCount);

        const tickPlayback = () => {
          if (!this.bufferSource || !this.playbackAnalyser) return;
          const elapsed = Math.max(0, ctx.currentTime - startedAtCtx);
          this.playbackAnalyser.getByteFrequencyData(freqBins);
          this.emitAmplitude(computeNormalizedAmplitude(freqBins));
          onState({
            isPlaying: true,
            progress: Math.min(1, elapsed / duration),
            currentTime: Math.min(duration, elapsed),
            duration,
            usingFallback: false,
            activeTurnId: turnId,
            ttsEngine: playbackEngine,
            ttsError: null,
            ttsMs: options?.ttsMs ?? 0,
            ttsTurnId: turnId,
            voiceName: identity.voiceName,
            resolvedVoiceId: identity.resolvedVoiceId,
            voiceGender: identity.voiceGender,
          });
          this.rafId = requestAnimationFrame(tickPlayback);
        };

        source.onended = () => {
          if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
          }
          this.bufferSource = null;
          this.playbackAnalyser = null;
          this.emitAmplitude(0);
          onState({
            isPlaying: false,
            progress: 1,
            currentTime: duration,
            duration,
            usingFallback: false,
            activeTurnId: null,
            ttsEngine: playbackEngine,
            ttsError: null,
            ttsMs: options?.ttsMs ?? 0,
            ttsTurnId: turnId,
            voiceName: identity.voiceName,
            resolvedVoiceId: identity.resolvedVoiceId,
            voiceGender: identity.voiceGender,
          });
        };

        source.start(0);
        this.rafId = requestAnimationFrame(tickPlayback);
        return;
      } catch {
        // Fall through cleanly to HTMLAudioElement if decodeAudioData fails
      }
    }

    // Fallback: HTMLAudioElement Blob playback
    const cacheKey = `${residentId}:${moodLevel}:${text}`;
    let objectUrl = turnId ? this.turnUrlCache.get(turnId) : this.lineUrlCache.get(cacheKey);
    if (!objectUrl) {
      try {
        const bytes = base64ToUint8Array(effectiveClip.audioBase64);
        const blob = new Blob([bytes.buffer as ArrayBuffer], {
          type: effectiveClip.mimeType || "audio/wav",
        });
        objectUrl = URL.createObjectURL(blob);
        if (turnId) this.turnUrlCache.set(turnId, objectUrl);
        else this.lineUrlCache.set(cacheKey, objectUrl);
      } catch {
        await this.speakBrowserFallback(text, residentId, onState, options);
        return;
      }
    }

    await this.playObjectUrl(objectUrl, text, residentId, onState, {
      ...options,
      resolvedVoiceId: identity.resolvedVoiceId,
      voiceGender: identity.voiceGender,
      voiceName: identity.voiceName,
    });
  }

  async replayTurnAudio(
    turnId: string,
    text: string,
    residentId: ActiveResidentId,
    moodLevel: MoodLevel,
    onState: (state: PlaybackState) => void,
    options?: {
      voiceStyleCue?: string;
      isFacilitator?: boolean;
      ttsEngine?: "system";
      speechLocale?: string;
      resolvedVoiceId?: string;
      voiceGender?: "female" | "male";
      voiceName?: string;
    }
  ): Promise<void> {
    const cached = this.turnClipCache.get(turnId);
    if (cached) {
      await this.playAudioBase64(
        text,
        residentId,
        moodLevel,
        cached.audioBase64,
        cached.mimeType,
        onState,
        {
          turnId,
          isFacilitator: options?.isFacilitator,
          ttsEngine: options?.ttsEngine,
          speechLocale: options?.speechLocale,
          resolvedVoiceId: options?.resolvedVoiceId,
          voiceGender: options?.voiceGender,
          voiceName: options?.voiceName,
        }
      );
      return;
    }

    await this.speakResidentLine(
      text,
      residentId,
      moodLevel,
      onState,
      options?.voiceStyleCue,
      {
        turnId,
        isFacilitator: options?.isFacilitator,
        ttsEngine: options?.ttsEngine,
        speechLocale: options?.speechLocale,
        resolvedVoiceId: options?.resolvedVoiceId,
        voiceGender: options?.voiceGender,
        voiceName: options?.voiceName,
      }
    );
  }

  async speakResidentLine(
    text: string,
    residentId: ActiveResidentId,
    moodLevel: MoodLevel,
    onState: (state: PlaybackState) => void,
    voiceStyleCue?: string,
    options?: {
      turnId?: string;
      isFacilitator?: boolean;
      ttsEngine?: "system";
      speechLocale?: string;
      resolvedVoiceId?: string;
      voiceGender?: "female" | "male";
      voiceName?: string;
    }
  ): Promise<void> {
    this.stop();

    const turnId = options?.turnId;
    if (turnId && this.turnClipCache.has(turnId)) {
      const clip = this.turnClipCache.get(turnId)!;
      await this.playAudioBase64(
        text,
        residentId,
        moodLevel,
        clip.audioBase64,
        clip.mimeType,
        onState,
        {
          turnId,
          isFacilitator: options?.isFacilitator,
          ttsEngine: options?.ttsEngine,
          speechLocale: options?.speechLocale,
          resolvedVoiceId: options?.resolvedVoiceId,
          voiceGender: options?.voiceGender,
          voiceName: options?.voiceName,
        }
      );
      return;
    }

    await this.playAudioBase64(
      text,
      residentId,
      moodLevel,
      null,
      null,
      onState,
      { ...options, turnId }
    );
  }

  private async playObjectUrl(
    objectUrl: string,
    text: string,
    residentId: ActiveResidentId,
    onState: (state: PlaybackState) => void,
    options?: {
      turnId?: string;
      isFacilitator?: boolean;
      ttsError?: string;
      speechLocale?: string;
      ttsMs?: number;
      resolvedVoiceId?: string;
      voiceGender?: "female" | "male";
      voiceName?: string;
    }
  ): Promise<void> {
    const audio = new Audio(objectUrl);
    audio.volume = this.getEffectiveVolume();
    this.audioEl = audio;
    const turnId = options?.turnId ?? null;
    const identity = this.resolvePlaybackIdentity(residentId, options);

    const updateProgress = () => {
      if (!this.audioEl) return;
      const dur =
        Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
          ? this.audioEl.duration
          : 6;
      const cur = this.audioEl.currentTime;
      onState({
        isPlaying: !this.audioEl.paused,
        progress: Math.min(1, cur / dur),
        currentTime: cur,
        duration: dur,
        usingFallback: false,
        activeTurnId: turnId,
        ttsEngine: "AudioClip",
        ttsError: null,
        ttsMs: options?.ttsMs ?? 0,
        ttsTurnId: turnId,
        voiceName: identity.voiceName,
        resolvedVoiceId: identity.resolvedVoiceId,
        voiceGender: identity.voiceGender,
      });
      if (!this.audioEl.paused) {
        this.rafId = requestAnimationFrame(updateProgress);
      }
    };

    audio.onplay = () => {
      this.rafId = requestAnimationFrame(updateProgress);
    };
    audio.onended = () => {
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.audioEl = null;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 6;
      this.emitAmplitude(0);
      onState({
        isPlaying: false,
        progress: 1,
        currentTime: dur,
        duration: dur,
        usingFallback: false,
        activeTurnId: null,
        ttsEngine: "AudioClip",
        ttsError: null,
        ttsMs: options?.ttsMs ?? 0,
        ttsTurnId: turnId,
        voiceName: identity.voiceName,
        resolvedVoiceId: identity.resolvedVoiceId,
        voiceGender: identity.voiceGender,
      });
    };
    audio.onerror = () => {
      void this.speakBrowserFallback(text, residentId, onState, options);
    };

    try {
      await audio.play();
    } catch {
      onState({
        isPlaying: false,
        progress: 0,
        currentTime: 0,
        duration: 6,
        usingFallback: false,
        activeTurnId: null,
        voiceName: identity.voiceName,
        resolvedVoiceId: identity.resolvedVoiceId,
        voiceGender: identity.voiceGender,
      });
    }
  }

  private async speakBrowserFallback(
    text: string,
    residentId: ActiveResidentId,
    onState: (state: PlaybackState) => void,
    options?: {
      turnId?: string;
      isFacilitator?: boolean;
      speechLocale?: string;
      ttsError?: string;
    }
  ) {
    const turnId = options?.turnId ?? null;
    const estDuration = Math.max(2.5, Math.min(10, text.split(/\s+/).length * 0.42));
    const gender = residentId === "arthur" && !options?.isFacilitator ? "male" : "female";
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onState({
        isPlaying: false,
        progress: 0,
        currentTime: 0,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: null,
        ttsEngine: "SpeechSynth",
        ttsError: options?.ttsError ?? "Speech synthesis is unavailable in this browser.",
        ttsTurnId: turnId,
        voiceGender: gender,
        resolvedVoiceId: null,
        voiceName: null,
      });
      return;
    }

    const playbackId = this.playbackId;
    const cleanText = sanitizeVerbatimDialogue(text);
    const voices = await waitForVoices(window.speechSynthesis);
    if (playbackId !== this.playbackId) return;
    const preferred = selectBrowserVoice(voices, gender, options?.speechLocale ?? "en-AU");
    if (!preferred || !cleanText) {
      onState({
        isPlaying: false,
        progress: 0,
        currentTime: 0,
        duration: estDuration,
        usingFallback: true,
        ttsEngine: "SpeechSynth",
        ttsError: "A matching browser voice is unavailable.",
        voiceGender: gender,
        resolvedVoiceId: null,
        voiceName: null,
        ttsTurnId: turnId,
      });
      return;
    }
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = options?.speechLocale ?? "en-AU";
    utterance.volume = this.getEffectiveVolume();
    utterance.rate = options?.isFacilitator ? 0.98 : 0.94;
    utterance.pitch = options?.isFacilitator ? 1.0 : residentId === "arthur" ? 0.95 : 1.0;

    utterance.voice = preferred;
    const displayVoiceName = `${preferred.name} (Browser)`;

    const startedAt = Date.now();
    const ttsStartedAt = performance.now();
    onState({
      isPlaying: true,
      progress: 0,
      currentTime: 0,
      duration: estDuration,
      usingFallback: true,
      activeTurnId: turnId,
      ttsEngine: "SpeechSynth",
      voiceName: displayVoiceName,
      resolvedVoiceId: preferred.name,
      voiceGender: gender,
      ttsError: options?.ttsError ?? null,
      ttsTurnId: turnId,
    });

    utterance.onstart = () => {
      if (playbackId !== this.playbackId) return;
      onState({
        isPlaying: true,
        progress: 0,
        currentTime: 0,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: turnId,
        ttsEngine: "SpeechSynth",
        voiceName: displayVoiceName,
        resolvedVoiceId: preferred.name,
        voiceGender: gender,
        ttsError: options?.ttsError ?? null,
        ttsMs: Math.round(performance.now() - ttsStartedAt),
        ttsTurnId: turnId,
      });
    };

    this.fallbackTimer = window.setInterval(() => {
      const elapsed = (Date.now() - startedAt) / 1000;
      const syntheticPulse =
        0.3 + 0.35 * Math.abs(Math.sin(elapsed * 5.2)) * Math.abs(Math.cos(elapsed * 2.1));
      this.emitAmplitude(syntheticPulse);
      onState({
        isPlaying: true,
        progress: Math.min(0.95, elapsed / estDuration),
        currentTime: Math.min(estDuration, elapsed),
        duration: estDuration,
        usingFallback: true,
        activeTurnId: turnId,
        ttsEngine: "SpeechSynth",
        voiceName: displayVoiceName,
        resolvedVoiceId: preferred.name,
        voiceGender: gender,
        ttsError: options?.ttsError ?? null,
        ttsTurnId: turnId,
      });
    }, 80);

    const finish = () => {
      if (playbackId !== this.playbackId) return;
      if (this.fallbackTimer !== null) {
        window.clearInterval(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      this.emitAmplitude(0);
      onState({
        isPlaying: false,
        progress: 1,
        currentTime: estDuration,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: null,
        ttsEngine: "SpeechSynth",
        voiceName: displayVoiceName,
        resolvedVoiceId: preferred.name,
        voiceGender: gender,
        ttsError: options?.ttsError ?? null,
        ttsTurnId: turnId,
      });
    };

    utterance.onend = finish;
    utterance.onerror = finish;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }

  async speakText(
    text: string,
    options?: {
      locale?: string;
      gender?: "female" | "male";
      rate?: number;
      pitch?: number;
      turnId?: string;
      onState?: (state: PlaybackState) => void;
    }
  ): Promise<void> {
    this.stop();
    const cleanText = sanitizeVerbatimDialogue(text) || text.trim();
    const locale = options?.locale ?? "en-AU";
    const turnId = options?.turnId ?? null;
    const estDuration = Math.max(1.5, Math.min(10, cleanText.split(/\s+/).length * 0.42));

    if (!cleanText || typeof window === "undefined" || !("speechSynthesis" in window)) {
      options?.onState?.({
        isPlaying: false,
        progress: 0,
        currentTime: 0,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: null,
        ttsEngine: "SpeechSynth",
        ttsTurnId: turnId,
        voiceGender: options?.gender,
        resolvedVoiceId: null,
        voiceName: null,
      });
      return;
    }

    const playbackId = this.playbackId;
    const voices = await waitForVoices(window.speechSynthesis);
    if (playbackId !== this.playbackId) return;

    const normalizedLocale = locale.toLowerCase().replace(/_/g, "-");
    const language = normalizedLocale.split("-")[0];
    const preferred = options?.gender
      ? selectBrowserVoice(voices, options.gender, locale)
      : (voices.find((v) => v.lang.toLowerCase().replace(/_/g, "-") === normalizedLocale) ??
          voices.find((v) => v.lang.toLowerCase().replace(/_/g, "-").startsWith(language)) ??
          voices.find((v) => v.lang.toLowerCase().replace(/_/g, "-").startsWith("en")) ??
          voices[0] ??
          null);

    if (options?.gender && !preferred) {
      options?.onState?.({
        isPlaying: false,
        progress: 0,
        currentTime: 0,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: null,
        ttsEngine: "SpeechSynth",
        ttsError: "A matching browser voice is unavailable.",
        ttsTurnId: turnId,
        voiceGender: options.gender,
        resolvedVoiceId: null,
        voiceName: null,
      });
      return;
    }

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = locale;
    utterance.volume = this.getEffectiveVolume();
    utterance.rate = options?.rate ?? 0.96;
    utterance.pitch = options?.pitch ?? 1.0;
    if (preferred) utterance.voice = preferred;

    options?.onState?.({
      isPlaying: true,
      progress: 0,
      currentTime: 0,
      duration: estDuration,
      usingFallback: true,
      activeTurnId: turnId,
      ttsEngine: "SpeechSynth",
      ttsTurnId: turnId,
      voiceGender: options?.gender,
      resolvedVoiceId: preferred?.name ?? null,
      voiceName: preferred?.name ?? null,
    });

    const finish = () => {
      if (playbackId !== this.playbackId) return;
      options?.onState?.({
        isPlaying: false,
        progress: 1,
        currentTime: estDuration,
        duration: estDuration,
        usingFallback: true,
        activeTurnId: null,
        ttsEngine: "SpeechSynth",
        ttsTurnId: turnId,
        voiceGender: options?.gender,
        resolvedVoiceId: preferred?.name ?? null,
        voiceName: preferred?.name ?? null,
      });
    };

    utterance.onend = finish;
    utterance.onerror = finish;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }

  async replayStudentTurn(
    studentAudioId: string | undefined,
    fallbackText: string,
    options?: {
      locale?: string;
      gender?: "female" | "male";
      onState?: (state: PlaybackState) => void;
    }
  ): Promise<void> {
    const cached = studentAudioId ? this.studentClipCache.get(studentAudioId) : undefined;
    if (cached?.audioBase64) {
      this.stop();
      const ctx = this.getOrCreateAudioContext();
      if (ctx) {
        try {
          if (ctx.state === "suspended") await ctx.resume();
          const rawBytes = base64ToUint8Array(cached.audioBase64);
          const arrayBuf = rawBytes.buffer.slice(
            rawBytes.byteOffset,
            rawBytes.byteOffset + rawBytes.byteLength
          ) as ArrayBuffer;
          const audioBuffer = await ctx.decodeAudioData(arrayBuf);
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.78;
          const outputInput = this.getOrCreateOutputInput(ctx);
          source.connect(analyser);
          analyser.connect(outputInput);

          this.bufferSource = source;
          this.playbackAnalyser = analyser;
          const duration = Math.max(0.3, audioBuffer.duration);
          const startedAtCtx = ctx.currentTime;
          const freqBins = new Uint8Array(analyser.frequencyBinCount);

          const tick = () => {
            if (!this.bufferSource || !this.playbackAnalyser) return;
            const elapsed = Math.max(0, ctx.currentTime - startedAtCtx);
            this.playbackAnalyser.getByteFrequencyData(freqBins);
            this.emitAmplitude(computeNormalizedAmplitude(freqBins));
            options?.onState?.({
              isPlaying: true,
              progress: Math.min(1, elapsed / duration),
              currentTime: Math.min(duration, elapsed),
              duration,
              usingFallback: false,
              activeTurnId: studentAudioId ?? null,
              ttsEngine: "AudioClip",
              ttsTurnId: studentAudioId ?? null,
            });
            this.rafId = requestAnimationFrame(tick);
          };

          source.onended = () => {
            if (this.rafId !== null) {
              cancelAnimationFrame(this.rafId);
              this.rafId = null;
            }
            this.bufferSource = null;
            this.playbackAnalyser = null;
            this.emitAmplitude(0);
            options?.onState?.({
              isPlaying: false,
              progress: 1,
              currentTime: duration,
              duration,
              usingFallback: false,
              activeTurnId: null,
              ttsEngine: "AudioClip",
              ttsTurnId: studentAudioId ?? null,
            });
          };

          source.start(0);
          this.rafId = requestAnimationFrame(tick);
          return;
        } catch {
          // Fall through to HTMLAudioElement or speakText
        }
      }

      try {
        const playbackId = this.playbackId;
        const bytes = base64ToUint8Array(cached.audioBase64);
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: cached.mimeType || "audio/webm" });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = this.getEffectiveVolume();
        this.audioEl = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          if (playbackId !== this.playbackId) return;
          this.audioEl = null;
          this.emitAmplitude(0);
          options?.onState?.({
            isPlaying: false,
            progress: 1,
            currentTime: audio.duration || 1,
            duration: audio.duration || 1,
            usingFallback: false,
            activeTurnId: null,
            ttsEngine: "AudioClip",
            ttsTurnId: studentAudioId ?? null,
          });
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          if (playbackId !== this.playbackId) return;
          this.audioEl = null;
          void this.speakText(fallbackText, { ...options, turnId: studentAudioId });
        };
        options?.onState?.({
          isPlaying: true,
          progress: 0,
          currentTime: 0,
          duration: 1,
          usingFallback: false,
          activeTurnId: studentAudioId ?? null,
          ttsEngine: "AudioClip",
          ttsTurnId: studentAudioId ?? null,
        });
        await audio.play();
        return;
      } catch {
        // Fall back cleanly to speakText
      }
    }

    await this.speakText(fallbackText, { ...options, turnId: studentAudioId });
  }
}

export const voiceAudio = new VoiceAudioController();

export const subscribeRawAmplitude = (listener: (amp: number) => void) =>
  voiceAudio.subscribeRawAmplitude(listener);
export const startMicRecording = () => voiceAudio.startMicRecording();
export const startVoiceCapture = (locale?: string, options?: VoiceCaptureOptions) =>
  voiceAudio.startVoiceCapture(locale, options);
export const setVolume = (volume: number) => voiceAudio.setVolume(volume);
export const setMuted = (muted: boolean) => voiceAudio.setMuted(muted);
export const getVolumeState = () => voiceAudio.getVolumeState();
export const cacheStudentClip = (
  studentAudioId: string,
  audioBase64: string | null | undefined,
  mimeType: string | null | undefined
) => voiceAudio.cacheStudentClip(studentAudioId, audioBase64, mimeType);
export const replayStudentTurn = (
  studentAudioId: string | undefined,
  fallbackText: string,
  options?: {
    locale?: string;
    gender?: "female" | "male";
    onState?: (state: PlaybackState) => void;
  }
) => voiceAudio.replayStudentTurn(studentAudioId, fallbackText, options);
export const speakText = (
  text: string,
  options?: {
    locale?: string;
    gender?: "female" | "male";
    rate?: number;
    pitch?: number;
    turnId?: string;
    onState?: (state: PlaybackState) => void;
  }
) => voiceAudio.speakText(text, options);
