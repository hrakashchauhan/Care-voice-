import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPausedEmptyDebrief,
  buildTrustCurve,
  clampTrust,
  filterTimelineTurns,
  formatClock,
  formatReadableDuration,
  formatShortDuration,
  formatTokenCount,
  formatToneLabel,
  formatUsdCost,
  getMoodFromTrust,
  isNearBottom,
  mergeMemoryFacts,
} from "./simulationLogic.ts";
import type { TranscriptTurn } from "../types/carevoice";

describe("CareVoice simulationLogic", () => {
  it("clamps trust scores into 0..10", () => {
    assert.equal(clampTrust(-4), 0);
    assert.equal(clampTrust(4.6), 5);
    assert.equal(clampTrust(15), 10);
    assert.equal(clampTrust(Number.NaN), 4);
  });

  it("maps resident trust levels to persona-appropriate moods", () => {
    assert.deepEqual(getMoodFromTrust("margaret", 1), { level: 1, label: "Defensive" });
    assert.deepEqual(getMoodFromTrust("margaret", 4), { level: 2, label: "Hesitant" });
    assert.deepEqual(getMoodFromTrust("arthur", 4), { level: 2, label: "Guarded" });
    assert.deepEqual(getMoodFromTrust("arthur", 7), { level: 3, label: "Cautiously Open" });
    assert.deepEqual(getMoodFromTrust("margaret", 9), { level: 4, label: "Reassured" });
  });

  it("merges memoryFacts case-insensitively and preserves cap of 12", () => {
    const existing = [
      { text: "Worried about cold bathroom", type: "concern" as const },
      { text: "Values unhurried privacy", type: "comfort" as const },
    ];
    const merged = mergeMemoryFacts(
      existing,
      [
        { text: "worried about cold bathroom", type: "concern" },
        { text: "Promised warm towel first", type: "comfort" },
        { text: "   ", type: "comfort" },
      ],
      12
    );

    assert.equal(merged.length, 3);
    assert.equal(merged[2].text, "Promised warm towel first");

    const capped = mergeMemoryFacts(
      Array.from({ length: 11 }, (_, i) => ({
        text: `Fact ${i}`,
        type: "comfort" as const,
      })),
      [
        { text: "Fact 11", type: "comfort" },
        { text: "Fact 12", type: "concern" },
      ],
      12
    );
    assert.equal(capped.length, 12);
    assert.equal(capped[0].text, "Fact 1");
    assert.equal(capped[11].text, "Fact 12");
  });

  it("formats tone labels, token counts, and USD cost telemetry", () => {
    assert.equal(formatToneLabel("patient_respectful"), "Patient & Respectful");
    assert.equal(formatToneLabel("rushed_directive"), "Rushed / Directive");
    assert.equal(formatToneLabel("neutral"), "Neutral / Task-Focused");
    assert.equal(formatTokenCount(0), "0 tokens");
    assert.equal(formatTokenCount(850), "850 tokens");
    assert.equal(formatTokenCount(1460), "1.5k tokens");
    assert.equal(formatUsdCost(0), "$0.0000");
    assert.equal(formatUsdCost(0.00142), "$0.0014");
  });

  it("builds SVG curve coordinates for single and multi-point trajectories", () => {
    const single = buildTrustCurve([5]);
    assert.equal(single.coords.length, 2);
    assert.match(single.linePath, /^M 18\.0 /);
    assert.match(single.areaPath, /Z$/);

    const multi = buildTrustCurve([2, 6, 10]);
    assert.equal(multi.coords.length, 3);
    assert.equal(multi.coords[0].x, 18);
    assert.equal(multi.coords[2].x, 242);
    assert.ok(multi.coords[2].y < multi.coords[0].y);
  });

  it("filters timeline turns by turning point and memory check", () => {
    const turns: TranscriptTurn[] = [
      {
        id: "1",
        speaker: "resident",
        text: "Opening",
        timestamp: "00:00",
        seconds: 0,
        trust: 4,
        moodLevel: 2,
      },
      {
        id: "2",
        speaker: "student",
        text: "Take your time",
        timestamp: "00:10",
        seconds: 10,
        trust: 6,
        moodLevel: 3,
        isTurningPoint: true,
      },
      {
        id: "3",
        speaker: "resident",
        text: "Thank you",
        timestamp: "00:14",
        seconds: 14,
        trust: 6,
        moodLevel: 3,
        isMemoryCheck: true,
      },
    ];

    assert.equal(filterTimelineTurns(turns, "all").length, 3);
    assert.deepEqual(
      filterTimelineTurns(turns, "turning").map((t) => t.id),
      ["2"]
    );
    assert.deepEqual(
      filterTimelineTurns(turns, "memory").map((t) => t.id),
      ["3"]
    );
  });

  it("checks near-bottom scroll threshold without hijacking earlier scroll", () => {
    assert.equal(isNearBottom(0, 300, 300), true);
    assert.equal(isNearBottom(460, 300, 800, 56), true);
    assert.equal(isNearBottom(200, 300, 800, 56), false);
  });

  it("builds a grounded paused summary when exited before first turn", () => {
    const summary = buildPausedEmptyDebrief("Margaret");
    assert.equal(summary.summary_headline, "Session paused for reflection");
    assert.match(summary.summary_overview, /Margaret/);
    assert.equal(summary.memorable_moment, null);
    assert.equal(summary.pillars.communication.quote, null);
    assert.equal(summary.pillars.dignity.rating, "Strong");
  });

  it("formats clocks and readable/short durations cleanly including 0s", () => {
    assert.equal(formatClock(0), "00:00");
    assert.equal(formatClock(75), "01:15");
    assert.equal(formatReadableDuration(0), "0s");
    assert.equal(formatReadableDuration(42), "42s");
    assert.equal(formatReadableDuration(125), "2 min 5 sec");
    assert.equal(formatShortDuration(0), "0m 0s");
    assert.equal(formatShortDuration(125), "2m 5s");
  });
});
