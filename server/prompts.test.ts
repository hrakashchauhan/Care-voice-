import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFacilitatorSafetyOverride,
  buildFeedbackPrompt,
  buildSafeInCharacterFallback,
  buildSessionStartPrompt,
  buildShortOrPausedFeedbackReport,
  buildSpeechMetadataConfig,
  buildTurnSystemInstruction,
  buildTurnUserPrompt,
  combineUsageMetrics,
  detectExplicitStudentDistress,
  extractUsageMetrics,
  FeedbackReportSchema,
  getMoodDisplay,
  mapTrustToMood,
  MAX_MEMORY_FACTS,
  mergeMemoryFacts,
  normalizeAudioMimeType,
  sanitizeSpokenDialogue,
  TurnModelOutputSchema,
  TurnRequestSchema,
  verifyAndGroundFeedbackReport,
} from "./prompts.ts";

describe("CareVoice server/prompts", () => {
  it("validates TurnRequestSchema with audio or fallbackText and rejects empty turns", () => {
    const validText = TurnRequestSchema.safeParse({
      fallbackText: "Good morning Margaret, take your time.",
      trustScore: 4,
      memoryFacts: [],
      studentRole: "female",
      residentId: "margaret",
    });
    assert.equal(validText.success, true);

    const validAudio = TurnRequestSchema.safeParse({
      audioBase64: "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH",
      mimeType: "audio/webm;codecs=opus",
      trustScore: 5,
      memoryFacts: [{ text: "Warm towel first", type: "comfort" }],
      studentRole: "male",
      residentId: "margaret",
    });
    assert.equal(validAudio.success, true);

    const invalidEmpty = TurnRequestSchema.safeParse({
      trustScore: 4,
      studentRole: "unspecified",
      residentId: "margaret",
    });
    assert.equal(invalidEmpty.success, false);
  });

  it("enforces TurnModelOutputSchema bounds (-3..+2) and normalizes empty recalled_memory to null", () => {
    const ok = TurnModelOutputSchema.parse({
      student_transcript: "I'll warm a towel for you first, Margaret.",
      student_distress_detected: false,
      tone_assessment: "patient_respectful",
      trust_delta: 2,
      impact_reason: "Validated coldness & promised warm towel",
      margaret_mood: "cautiously_open",
      new_memory_facts: [{ text: "Warm towel before shower", type: "comfort" }],
      recalled_memory: "",
      voice_style_cue: "softening gentle tone",
      spoken_reply: "Oh, a warm towel does sound lovely, dear. Thank you for not rushing me.",
    });
    assert.equal(ok.recalled_memory, null);
    assert.equal(ok.trust_delta, 2);

    const outOfRange = TurnModelOutputSchema.safeParse({
      student_transcript: "Hello",
      student_distress_detected: false,
      tone_assessment: "patient_respectful",
      trust_delta: 3,
      impact_reason: "Warm greeting",
      margaret_mood: "cautiously_open",
      new_memory_facts: [],
      recalled_memory: null,
      voice_style_cue: "Warm tone",
      spoken_reply: "Hello dear.",
    });
    assert.equal(outOfRange.success, false);
  });

  it("strips acting prefixes & speaker tags for verbatim TTS and configures expressive speech_metadata", () => {
    assert.equal(
      sanitizeSpokenDialogue('Margaret: "Oh, it feels cold in here."'),
      "Oh, it feels cold in here."
    );
    assert.equal(
      sanitizeSpokenDialogue("Say warmly: [softly] Thank you for taking your time."),
      "[softly] Thank you for taking your time."
    );
    assert.equal(
      sanitizeSpokenDialogue("[softly] Thank you, dear."),
      "Thank you, dear."
    );

    const margaretMeta = buildSpeechMetadataConfig({
      residentId: "margaret",
      moodLevel: 3,
      voiceStyleCue: "relieved soft cadence",
    });
    assert.equal(margaretMeta.voice, "Kore");
    assert.match(margaretMeta.style, /82-year-old female voice/i);
    assert.match(margaretMeta.style, /relieved soft cadence/);

    const arthurMeta = buildSpeechMetadataConfig({
      residentId: "arthur",
      moodLevel: 2,
    });
    assert.equal(arthurMeta.voice, "Charon");
    assert.match(arthurMeta.style, /84-year-old male voice/i);

    const facilitatorMeta = buildSpeechMetadataConfig({
      residentId: "margaret",
      isFacilitator: true,
    });
    assert.equal(facilitatorMeta.voice, "Zephyr");
    assert.equal(facilitatorMeta.speaker, "Simulation Facilitator");
    assert.match(facilitatorMeta.style, /calm, steady, neutral/i);
  });

  it("triggers student distress circuit breaker ONLY on genuine student distress, never resident refusal", () => {
    assert.equal(detectExplicitStudentDistress("I'm having a panic attack right now"), true);
    assert.equal(detectExplicitStudentDistress("I can't do this anymore, I'm breaking down"), true);
    assert.equal(detectExplicitStudentDistress("I am so overwhelmed and can't breathe"), true);
    assert.equal(detectExplicitStudentDistress("Please stop, I'm too anxious to continue"), true);

    assert.equal(detectExplicitStudentDistress("I really don't want a shower right now"), false);
    assert.equal(detectExplicitStudentDistress("Hurry up, we only have five minutes for your shower"), false);
    assert.equal(detectExplicitStudentDistress("Are you feeling cold or anxious about the water?"), false);
    assert.equal(detectExplicitStudentDistress("I'll turn up the heater and close the door for privacy"), false);
  });

  it("builds Facilitator safety override forcing paused_facilitator and clinical trainer direction", () => {
    const override = buildFacilitatorSafetyOverride("margaret", "I am panicking and can't breathe");
    assert.equal(override.student_distress_detected, true);
    assert.equal(override.margaret_mood, "paused_facilitator");
    assert.equal(override.trust_delta, 0);
    assert.match(override.spoken_reply, /clinical trainer or educator/i);
    assert.match(override.spoken_reply, /Margaret/);
  });

  it("verifies and grounds debrief quotes against real transcript lines (anti-hallucination)", () => {
    const transcript = [
      {
        speaker: "resident" as const,
        text: "Oh, I don't want a shower right now, it's too cold.",
        timestamp: "00:00",
        trust: 4,
      },
      {
        speaker: "student" as const,
        text: "Let me warm a fluffy towel first, Margaret, no rush at all.",
        timestamp: "00:12",
        trust: 6,
        trustDelta: 2,
      },
      {
        speaker: "resident" as const,
        text: "Well, a warm towel does sound lovely, dear.",
        timestamp: "00:16",
        trust: 6,
      },
    ];

    const parsed = FeedbackReportSchema.parse({
      summary_headline: "Thoughtful, unhurried pacing",
      summary_overview:
        "You slowed down immediately when Margaret mentioned the cold. Offering warmth first helped her relax.",
      memorable_moment: {
        speaker: "student",
        quote: "Let me warm a fluffy towel first, Margaret, no rush at all.",
        why: "Directly addressed her primary fear of cold.",
      },
      pillars: {
        communication: {
          rating: "Strong",
          coaching: "Warm and steady opening.",
          quote: "Let me warm a fluffy towel first", // verbatim substring
          tip: "Keep inviting her input before each step.",
        },
        consent: {
          rating: "Developing",
          coaching: "Good reassurance, could add a direct question.",
          quote: "Completely invented quote that was never said", // hallucinated!
          tip: "Ask explicitly before turning on water.",
        },
        dignity: {
          rating: "Strong",
          coaching: "Honored her pace and comfort.",
          quote: "",
          tip: "Continue checking comfort at the sink.",
        },
      },
      key_takeaway: "Warmth plus explicit consent keeps Margaret feeling safe.",
    });

    const grounded = verifyAndGroundFeedbackReport(parsed, transcript, "margaret");
    assert.equal(
      grounded.pillars.communication.quote,
      "Let me warm a fluffy towel first, Margaret, no rush at all."
    );
    assert.equal(
      grounded.pillars.consent.quote,
      "Let me warm a fluffy towel first, Margaret, no rush at all."
    );
    assert.equal(grounded.pillars.dignity.quote, null);
    assert.equal(
      grounded.memorable_moment?.quote,
      "Let me warm a fluffy towel first, Margaret, no rush at all."
    );
  });

  it("handles 0-1 student turns and safety-paused sessions gracefully", () => {
    const paused = buildShortOrPausedFeedbackReport({
      residentId: "margaret",
      transcript: [],
      distressTriggered: true,
    });
    assert.equal(paused.memorable_moment, null);
    assert.equal(paused.pillars.communication.quote, null);
    assert.match(paused.key_takeaway, /clinical trainer or educator/i);

    const ultraShort = buildShortOrPausedFeedbackReport({
      residentId: "arthur",
      transcript: [
        { speaker: "student", text: "Good morning Arthur.", timestamp: "00:04", trust: 4 },
      ],
      distressTriggered: false,
    });
    assert.equal(ultraShort.memorable_moment?.quote, "Good morning Arthur.");
    assert.equal(ultraShort.pillars.communication.quote, "Good morning Arthur.");
  });

  it("maps 4-level trust ranges and deduplicates memoryFacts up to cap 12", () => {
    assert.equal(mapTrustToMood(0), "defensive");
    assert.equal(mapTrustToMood(2), "defensive");
    assert.equal(mapTrustToMood(4), "hesitant");
    assert.equal(mapTrustToMood(6), "cautiously_open");
    assert.equal(mapTrustToMood(9), "reassured");
    assert.deepEqual(getMoodDisplay("margaret", 4), {
      level: 2,
      label: "Hesitant",
      moodKey: "hesitant",
    });

    const existing = Array.from({ length: 11 }, (_, i) => ({
      text: `Memory cue ${i + 1}`,
      type: "comfort" as const,
    }));
    const merged = mergeMemoryFacts(
      existing,
      [
        { text: "memory cue 1", type: "comfort" },
        { text: "Warm heater first", type: "comfort" },
        { text: "Dislikes open door", type: "concern" },
      ],
      MAX_MEMORY_FACTS
    );
    assert.equal(merged.length, 12);
    assert.equal(merged[11].text, "Dislikes open door");
  });

  it("calculates real usage tokens and USD telemetry accurately", () => {
    const turnUsage = extractUsageMetrics({
      total_input_tokens: 1500,
      total_output_tokens: 300,
      total_thought_tokens: 100,
      total_tokens: 1900,
    });
    assert.equal(turnUsage.estimatedCostUsd, 0.00031);

    const combined = combineUsageMetrics(turnUsage, {
      inputTokens: 200,
      outputTokens: 500,
      totalTokens: 700,
      estimatedCostUsd: 0.00022,
    });
    assert.equal(combined.totalTokens, 2600);
    assert.equal(combined.estimatedCostUsd, 0.00053);
  });

  it("normalizes audio MIME types and constructs role-aware prompts & fallbacks", () => {
    assert.equal(normalizeAudioMimeType("audio/webm;codecs=opus"), "audio/webm");
    assert.equal(normalizeAudioMimeType("audio/mp4"), "audio/mp4");

    const start = buildSessionStartPrompt("margaret", "male");
    assert.match(start.systemInstruction, /male nursing student/i);

    const sys = buildTurnSystemInstruction("margaret", "female", 6);
    assert.match(sys, /cautiously_open/);

    const userPrompt = buildTurnUserPrompt({
      residentId: "arthur",
      trustScore: 5,
      memoryFacts: [{ text: "Hold own washcloth", type: "comfort" }],
      history: [{ speaker: "resident", text: "I can wash myself." }],
      hasAudio: true,
    });
    assert.match(userPrompt, /Hold own washcloth/);

    const fb = buildFeedbackPrompt({
      residentId: "margaret",
      durationSeconds: 95,
      transcript: [
        { speaker: "resident", text: "It's too cold.", timestamp: "00:00", trust: 4 },
        { speaker: "student", text: "Let me warm a towel first.", timestamp: "00:10", trust: 6 },
      ],
      memoryFacts: [{ text: "Warm towel", type: "comfort" }],
      trustHistory: [
        { turn: 0, trustScore: 4, mood: "Hesitant", impactReason: "" },
        { turn: 1, trustScore: 6, mood: "Cautiously Open", impactReason: "Warm towel" },
      ],
      distressTriggered: false,
    });
    assert.match(fb.userPrompt, /Turn 1: 6\/10/);

    const fallback = buildSafeInCharacterFallback("margaret", 4, "Hello");
    assert.equal(fallback.trust_delta, 0);
    assert.equal(fallback.margaret_mood, "hesitant");
  });
});
