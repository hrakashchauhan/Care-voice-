import { ActiveResidentId, MoodLevel } from "../types/carevoice";

export const MIN_RECORDING_MS = 400;

export function sanitizeVerbatimDialogue(rawText: string): string {
  return rawText
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]+\*/g, " ")
    .replace(/^(?:say|speak|whisper|reply)\s+[a-z ,]+:\s*/i, "")
    .replace(/^(?:margaret|arthur|facilitator|simulation facilitator)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[“"'`]+|[”"'`]+$/g, "")
    .trim();
}

export interface PlaybackState {
  isPlaying: boolean;
  progress: number;
  currentTime: number;
  duration: number;
  usingFallback: boolean;
  activeTurnId?: string | null;
  ttsEngine?: "AudioClip" | "Kokoro" | "SpeechSynth" | "Idle";
  ttsError?: string | null;
  ttsMs?: number;
  ttsTurnId?: string | null;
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

export function extractFinalSpeechText(
  results: ArrayLike<SpeechRecognitionResultLike>,
  resultIndex = 0
): string {
  const finalParts: string[] = [];
  for (let index = Math.max(0, resultIndex); index < results.length; index += 1) {
    const result = results[index];
    if (!result?.isFinal) continue;
    const text = result[0]?.transcript?.trim();
    if (text) finalParts.push(text);
  }
  return finalParts.join(" ").trim();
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
  private bufferSource: AudioBufferSourceNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private rafId: number | null = null;
  private fallbackTimer: number | null = null;
  private amplitudeListeners = new Set<(amp: number) => void>();
  private currentAmp = 0;

  // Caches raw audio clips cleanly by turnId and line key
  private turnClipCache = new Map<string, {
    audioBase64: string;
    mimeType: string;
    engine: "AudioClip" | "Kokoro";
  }>();
  private lineUrlCache = new Map<string, string>();
  private turnUrlCache = new Map<string, string>();
  private kokoroModelPromise: Promise<import("kokoro-js").KokoroTTS> | null = null;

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
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  /**
   * Call directly inside user-gesture handlers ("Start Voice Conversation")
   * so autoplay policies allow immediate voice playback of Margaret's greeting.
   */
  unlockAudioContext(): void {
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
    engine: "AudioClip" | "Kokoro" = "AudioClip"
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

  clearSessionCache(): void {
    this.stop();
    for (const url of this.lineUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    for (const url of this.turnUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.turnClipCache.clear();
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

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
    if (ctx && !prefersReducedMotion()) {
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
          this.emitAmplitude(computeNormalizedAmplitude(bins));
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

  async startVoiceCapture(locale: string = "en-AU"): Promise<MicRecorderSession> {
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
        recognition.interimResults = false;
        recognition.onresult = (event) => {
          const speechEvent = event as SpeechRecognitionEventLike;
          const nextText = extractFinalSpeechText(
            speechEvent.results,
            speechEvent.resultIndex ?? 0
          );
          if (nextText) {
            recognizedText = [recognizedText, nextText].filter(Boolean).join(" ");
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

        if (recognizedText.trim() && !recognitionFailed) {
          return {
            audioBase64:
              recordedAudio && !recordedAudio.tooShort
                ? recordedAudio.audioBase64
                : "",
            mimeType: recordedAudio?.mimeType || "text/plain",
            durationMs,
            tooShort: false,
            fallbackText: recognizedText.trim(),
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
      ttsEngine?: "system" | "kokoro";
      speechLocale?: string;
      ttsError?: string;
      generatedByKokoro?: boolean;
      ttsMs?: number;
    }
  ): Promise<void> {
    this.stop();

    const turnId = options?.turnId ?? null;
    if (turnId && audioBase64) {
      this.cacheTurnAudio(
        turnId,
        audioBase64,
        mimeType,
        options?.generatedByKokoro ? "Kokoro" : "AudioClip"
      );
    }

    const effectiveClip =
      audioBase64
        ? {
            audioBase64,
            mimeType: mimeType || "audio/wav",
            engine: options?.generatedByKokoro ? "Kokoro" as const : "AudioClip" as const,
          }
        : turnId
        ? this.turnClipCache.get(turnId)
        : undefined;

    if (!effectiveClip?.audioBase64) {
      if (options?.ttsEngine === "kokoro" && options.speechLocale !== "hi-IN") {
        await this.speakWithKokoro(text, residentId, moodLevel, onState, options);
        return;
      }
      this.speakBrowserFallback(text, residentId, onState, {
        ...options,
        ttsError: options?.ttsEngine === "kokoro" && options.speechLocale === "hi-IN"
          ? "Kokoro voice is not enabled for Hindi; using the selected system voice."
          : options?.ttsError,
      });
      return;
    }
    const playbackEngine = effectiveClip.engine;

    // Prefer Web Audio API AudioBufferSourceNode + AnalyserNode for reactive rings/equalizer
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
        source.connect(analyser);
        analyser.connect(ctx.destination);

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
        this.speakBrowserFallback(text, residentId, onState, options);
        return;
      }
    }

    await this.playObjectUrl(objectUrl, text, residentId, onState, options);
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
      ttsEngine?: "system" | "kokoro";
      speechLocale?: string;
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
          generatedByKokoro: cached.engine === "Kokoro",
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
      ttsEngine?: "system" | "kokoro";
      speechLocale?: string;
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
          generatedByKokoro: clip.engine === "Kokoro",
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

  private async speakWithKokoro(
    text: string,
    residentId: ActiveResidentId,
    moodLevel: MoodLevel,
    onState: (state: PlaybackState) => void,
    options: {
      turnId?: string;
      isFacilitator?: boolean;
      ttsEngine?: "system" | "kokoro";
      speechLocale?: string;
      ttsError?: string;
      generatedByKokoro?: boolean;
    }
  ): Promise<void> {
    const cleanText = sanitizeVerbatimDialogue(text);
    const playbackId = this.playbackId;
    const ttsStartedAt = performance.now();
    const duration = Math.max(2.5, Math.min(10, cleanText.split(/\s+/).length * 0.42));
    onState({
      isPlaying: true,
      progress: 0,
      currentTime: 0,
      duration,
      usingFallback: true,
      activeTurnId: options.turnId ?? null,
      ttsEngine: "Kokoro",
      ttsError: null,
    });

    try {
      if (!cleanText) throw new Error("No clean dialogue was available for local speech.");
      if (!this.kokoroModelPromise) {
        this.kokoroModelPromise = import("kokoro-js").then(({ KokoroTTS }) =>
          KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
            dtype: "q8",
            device: "wasm",
          })
        );
      }
      const model = await this.kokoroModelPromise;
      const generatedAudio = await model.generate(cleanText, {
        voice: residentId === "arthur" ? "bm_george" : "bf_emma",
      });
      if (playbackId !== this.playbackId) return;
      const audioBase64 = await blobToBase64(generatedAudio.toBlob());
      if (playbackId !== this.playbackId) return;
      const ttsMs = Math.round(performance.now() - ttsStartedAt);
      onState({
        isPlaying: true,
        progress: 0,
        currentTime: 0,
        duration,
        usingFallback: true,
        activeTurnId: options.turnId ?? null,
        ttsEngine: "Kokoro",
        ttsError: null,
        ttsMs,
        ttsTurnId: options.turnId ?? null,
      });
      await this.playAudioBase64(
        cleanText,
        residentId,
        moodLevel,
        audioBase64,
        "audio/wav",
        onState,
        { ...options, ttsEngine: "kokoro", generatedByKokoro: true, ttsMs }
      );
    } catch (error) {
      if (playbackId !== this.playbackId) return;
      this.kokoroModelPromise = null;
      const ttsError = error instanceof Error
        ? `Kokoro unavailable; using system voice. ${error.message}`
        : "Kokoro unavailable; using system voice.";
      this.speakBrowserFallback(text, residentId, onState, {
        ...options,
        ttsError,
      });
    }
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
      generatedByKokoro?: boolean;
      ttsMs?: number;
    }
  ): Promise<void> {
    const audio = new Audio(objectUrl);
    this.audioEl = audio;
    const turnId = options?.turnId ?? null;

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
        ttsEngine: options?.generatedByKokoro ? "Kokoro" : "AudioClip",
        ttsError: null,
        ttsMs: options?.ttsMs ?? 0,
        ttsTurnId: turnId,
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
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 6;
      this.emitAmplitude(0);
      onState({
        isPlaying: false,
        progress: 1,
        currentTime: dur,
        duration: dur,
        usingFallback: false,
        activeTurnId: null,
        ttsEngine: options?.generatedByKokoro ? "Kokoro" : "AudioClip",
        ttsError: null,
        ttsMs: options?.ttsMs ?? 0,
        ttsTurnId: turnId,
      });
    };
    audio.onerror = () => {
      this.speakBrowserFallback(text, residentId, onState, options);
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
      });
    }
  }

  private speakBrowserFallback(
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
      });
      return;
    }

    const playbackId = this.playbackId;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = options?.speechLocale ?? "en-AU";
    utterance.rate = options?.isFacilitator ? 0.94 : residentId === "arthur" ? 0.9 : 0.86;
    utterance.pitch = options?.isFacilitator ? 0.98 : residentId === "arthur" ? 0.84 : 1.02;

    const voices = window.speechSynthesis.getVoices();
    const requestedLocale = (options?.speechLocale ?? "en-AU").toLowerCase();
    const localeVoices = voices.filter((voice) => {
      const language = voice.lang.toLowerCase().replace(/_/g, "-");
      return language === requestedLocale || language.startsWith(`${requestedLocale.split("-")[0]}-`);
    });
    const preferred = options?.isFacilitator
      ? undefined
      : localeVoices.find((voice) =>
          residentId === "arthur"
            ? /male|david|daniel|oliver|george/i.test(voice.name)
            : /female|samantha|karen|victoria|kate|moira/i.test(voice.name)
        ) ?? localeVoices[0];
    if (preferred) utterance.voice = preferred;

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
}

export const voiceAudio = new VoiceAudioController();

export const startMicRecording = () => voiceAudio.startMicRecording();
export const startVoiceCapture = (locale?: string) => voiceAudio.startVoiceCapture(locale);
