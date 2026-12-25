import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AdaptiveVadDetector,
  AUDIO_VOLUME_STORAGE_KEY,
  cacheStudentClip,
  clampVolume,
  computeBoostedGain,
  computeNormalizedAmplitude,
  computeVadThreshold,
  DEFAULT_WAV_GAIN_BOOST,
  extractFinalSpeechText,
  extractSpeechTranscript,
  getVolumeState,
  isAccidentalShortTap,
  MAX_WAV_GAIN,
  MIN_RECORDING_MS,
  normalizeAgedCareTranscript,
  pickSupportedRecorderMime,
  sanitizeVerbatimDialogue,
  selectBrowserVoice,
  setMuted,
  setVolume,
  smoothAmplitude,
  supportsSpeechRecognition,
  voiceAudio,
} from "./audio.ts";

describe("CareVoice audio engine helpers", () => {
  it("guards accidental taps strictly under 400ms", () => {
    assert.equal(MIN_RECORDING_MS, 400);
    assert.equal(isAccidentalShortTap(0), true);
    assert.equal(isAccidentalShortTap(250), true);
    assert.equal(isAccidentalShortTap(399), true);
    assert.equal(isAccidentalShortTap(400), false);
    assert.equal(isAccidentalShortTap(1200), false);
    assert.equal(isAccidentalShortTap(Number.NaN), true);
  });

  it("selects supported MediaRecorder MIME in priority order", () => {
    assert.equal(
      pickSupportedRecorderMime((m) => m === "audio/webm;codecs=opus" || m === "audio/webm"),
      "audio/webm;codecs=opus"
    );
    assert.equal(
      pickSupportedRecorderMime((m) => m === "audio/webm" || m === "audio/mp4"),
      "audio/webm"
    );
    assert.equal(
      pickSupportedRecorderMime((m) => m === "audio/mp4"),
      "audio/mp4"
    );
    assert.equal(
      pickSupportedRecorderMime(() => false),
      ""
    );
  });

  it("detects standard and prefixed SpeechRecognition and separates final vs interim text", () => {
    assert.equal(supportsSpeechRecognition({ SpeechRecognition: class {} }), true);
    assert.equal(supportsSpeechRecognition({ webkitSpeechRecognition: class {} }), true);
    assert.equal(supportsSpeechRecognition({}), false);
    assert.equal(supportsSpeechRecognition(null), false);

    const results = [
      Object.assign([{ transcript: "Good morning Margaret." }], { isFinal: true }),
      Object.assign([{ transcript: "I will warm a towel." }], { isFinal: false }),
      Object.assign([{ transcript: "Would that help?" }], { isFinal: true }),
    ];
    assert.equal(extractFinalSpeechText(results), "Good morning Margaret. Would that help?");
    assert.equal(extractFinalSpeechText(results, 1), "Would that help?");
    assert.deepEqual(extractSpeechTranscript(results), {
      finalText: "Good morning Margaret. Would that help?",
      interimText: "I will warm a towel.",
    });
  });

  it("computes and smooths normalized AnalyserNode speech amplitude", () => {
    assert.equal(computeNormalizedAmplitude([]), 0);
    assert.equal(computeNormalizedAmplitude([0, 0, 0]), 0);

    const mid = computeNormalizedAmplitude([80, 100, 60, 40]);
    assert.ok(mid > 0.2 && mid < 1);

    const clipped = computeNormalizedAmplitude([255, 255, 255]);
    assert.equal(clipped, 1);

    const smoothed = smoothAmplitude(0, 0.8, 0.25);
    assert.equal(Number(smoothed.toFixed(2)), 0.2);
  });

  it("keeps browser voices strictly locked to resident gender across expanded names", () => {
    const voices = [
      { name: "Microsoft David", lang: "en-US" },
      { name: "Microsoft Zira", lang: "en-US" },
      { name: "Google UK English Male", lang: "en-GB" },
      { name: "Google UK English Female", lang: "en-GB" },
      { name: "Google US English", lang: "en-US" },
      { name: "Microsoft Natasha Online (Natural) - English (Australia)", lang: "en-AU" },
      { name: "Microsoft Ravi - English (India)", lang: "en-IN" },
      { name: "Microsoft Neerja - English (India)", lang: "en-IN" },
      { name: "Microsoft Prabhat - English (India)", lang: "en-IN" },
    ] as SpeechSynthesisVoice[];

    assert.equal(selectBrowserVoice(voices, "female", "en-AU")?.name, "Microsoft Natasha Online (Natural) - English (Australia)");
    assert.equal(selectBrowserVoice(voices, "female", "en-IN")?.name, "Microsoft Neerja - English (India)");
    assert.equal(selectBrowserVoice(voices, "male", "en-IN")?.name, "Microsoft Ravi - English (India)");
    assert.equal(selectBrowserVoice(voices, "female", "en-GB")?.name, "Google UK English Female");
    assert.equal(selectBrowserVoice(voices, "male", "en-GB")?.name, "Google UK English Male");
    assert.equal(selectBrowserVoice([{ name: "Google US English", lang: "en-US" }] as SpeechSynthesisVoice[], "male", "en-US"), null);
    assert.equal(selectBrowserVoice([voices[0]], "female", "en-AU"), null); // blocks Microsoft David for female
    assert.equal(selectBrowserVoice([voices[1]], "male", "en-AU"), null); // blocks Microsoft Zira for male
    assert.equal(selectBrowserVoice([voices[1]], "female", "hi-IN")?.name, "Microsoft Zira");
    // Quality ranking prefers Natural/Neural/Google voices over legacy SAPI Zira/David
    assert.equal(
      selectBrowserVoice(
        [
          { name: "Microsoft Zira", lang: "en-US" },
          { name: "Google UK English Female", lang: "en-GB" },
          { name: "Microsoft Libby Online (Natural) - English (United Kingdom)", lang: "en-GB" },
        ] as SpeechSynthesisVoice[],
        "female",
        "en-US"
      )?.name,
      "Microsoft Libby Online (Natural) - English (United Kingdom)"
    );
    assert.equal(
      selectBrowserVoice(
        [
          { name: "Microsoft David", lang: "en-US" },
          { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB" },
          { name: "Google UK English Male", lang: "en-GB" },
        ] as SpeechSynthesisVoice[],
        "male",
        "en-US"
      )?.name,
      "Microsoft Ryan Online (Natural) - English (United Kingdom)"
    );
    assert.equal(sanitizeVerbatimDialogue("[sighs] Margaret: Hello, dear. (softly)"), "Hello, dear.");
  });

  it("computes safe compressed WAV gain boost scaled by UI volume", () => {
    assert.equal(DEFAULT_WAV_GAIN_BOOST, 1.65);
    assert.equal(MAX_WAV_GAIN, 2.0);
    assert.equal(computeBoostedGain(1, false), 1.65);
    assert.equal(Number(computeBoostedGain(0.5, false).toFixed(3)), 0.825);
    assert.equal(computeBoostedGain(1.5, false), 1.65);
    assert.equal(computeBoostedGain(1, true), 0);
    assert.equal(computeBoostedGain(0, false), 0);
  });

  it("clamps volume/mute state and persists to localStorage", () => {
    const store = new Map<string, string>();
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => { store.set(key, val); },
        removeItem: (key: string) => { store.delete(key); },
      },
    });

    try {
      assert.equal(clampVolume(-0.4), 0);
      assert.equal(clampVolume(1.8), 1);
      assert.equal(clampVolume(Number.NaN), 1);
      assert.equal(clampVolume(0.42), 0.42);

      assert.deepEqual(setVolume(1.5), { volume: 1, muted: false });
      assert.deepEqual(setVolume(-0.2), { volume: 0, muted: false });
      assert.deepEqual(setVolume(0.65), { volume: 0.65, muted: false });
      assert.deepEqual(setMuted(true), { volume: 0.65, muted: true });
      assert.deepEqual(getVolumeState(), { volume: 0.65, muted: true });
      assert.equal(
        store.get(AUDIO_VOLUME_STORAGE_KEY),
        JSON.stringify({ volume: 0.65, muted: true })
      );

      setVolume(1);
      setMuted(false);
    } finally {
      if (prevStorage) {
        Object.defineProperty(globalThis, "localStorage", prevStorage);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });

  it("normalizes aged-care STT homophone misrecognitions", () => {
    assert.equal(
      normalizeAgedCareTranscript("Would you like to take about with a warm tower?"),
      "Would you like to take a bath with a warm towel?"
    );
    assert.equal(
      normalizeAgedCareTranscript("Good morning margret, I can bring warm towers or a sponge about."),
      "Good morning Margaret, I can bring warm towels or a sponge bath."
    );
  });

  it("calibrates adaptive noise-floor VAD and caches student clips cleanly", () => {
    assert.equal(computeVadThreshold(0.01), 0.032);
    assert.equal(Number(computeVadThreshold(0.05).toFixed(3)), 0.1);

    const vad = new AdaptiveVadDetector(1000, 300);
    assert.equal(vad.processAmplitude(0.04, 1050).calibrating, true);
    assert.equal(vad.processAmplitude(0.06, 1200).calibrating, true);
    assert.equal(vad.heard, false);

    // Average noise floor = 0.05 -> threshold = max(0.032, 0.05 * 2.0) = 0.1
    const ambient = vad.processAmplitude(0.09, 1350);
    assert.equal(ambient.calibrating, false);
    assert.equal(ambient.speechDetected, false);
    assert.equal(vad.heard, false);

    const speech = vad.processAmplitude(0.14, 1400);
    assert.equal(speech.speechDetected, true);
    assert.equal(vad.heard, true);
    assert.equal(vad.lastVoiceAt, 1400);

    vad.reset(2000);
    assert.equal(vad.heard, false);
    vad.markSpeechHeard(2200);
    assert.equal(vad.heard, true);
    assert.equal(vad.lastVoiceAt, 2200);

    cacheStudentClip("stu-1", "AQID", "audio/webm");
    assert.equal(voiceAudio.hasStudentClip("stu-1"), true);
    voiceAudio.clearSessionCache();
    assert.equal(voiceAudio.hasStudentClip("stu-1"), false);
  });
});
