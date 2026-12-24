import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeNormalizedAmplitude,
  extractFinalSpeechText,
  isAccidentalShortTap,
  MIN_RECORDING_MS,
  pickSupportedRecorderMime,
  sanitizeVerbatimDialogue,
  selectBrowserVoice,
  smoothAmplitude,
  supportsSpeechRecognition,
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

  it("detects standard and prefixed SpeechRecognition and ignores interim text", () => {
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

  it("keeps browser voices locked to the resident gender", () => {
    const voices = [
      { name: "Microsoft David", lang: "en-US" },
      { name: "Microsoft Zira", lang: "en-US" },
      { name: "Google UK English Male", lang: "en-GB" },
      { name: "Google US English", lang: "en-US" },
    ] as SpeechSynthesisVoice[];
    assert.equal(selectBrowserVoice(voices, "female", "en-AU")?.name, "Microsoft Zira");
    assert.equal(selectBrowserVoice(voices, "male", "en-AU")?.name, "Microsoft David");
    assert.equal(selectBrowserVoice([voices[0]], "female", "en-AU"), null);
    assert.equal(selectBrowserVoice([voices[1]], "male", "en-AU"), null);
    assert.equal(selectBrowserVoice([voices[1]], "female", "hi-IN")?.name, "Microsoft Zira");
    assert.equal(sanitizeVerbatimDialogue("[sighs] Margaret: Hello, dear. (softly)"), "Hello, dear.");
  });
});
