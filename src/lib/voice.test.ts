import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { combineWavChunks, getMargaretVocalDirections, resolveVoiceProfile, splitSpeech } from "../../lib/voice.ts";

describe("server voice profiles", () => {
  it("locks resident and facilitator voices to gender", () => {
    assert.deepEqual(resolveVoiceProfile("margaret"), { voiceGender: "female", resolvedVoiceId: "diana", fallbackVoiceId: "hannah" });
    assert.deepEqual(resolveVoiceProfile("arthur"), { voiceGender: "male", resolvedVoiceId: "daniel", fallbackVoiceId: "troy" });
    assert.deepEqual(resolveVoiceProfile("margaret", true), { voiceGender: "female", resolvedVoiceId: "autumn", fallbackVoiceId: "autumn" });
    assert.deepEqual(resolveVoiceProfile("arthur", true), { voiceGender: "female", resolvedVoiceId: "autumn", fallbackVoiceId: "autumn" });
  });

  it("keeps clean spoken chunks below the provider limit", () => {
    const chunks = splitSpeech(`[sighs] ${"Please wait for me. ".repeat(18)}`);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((chunk) => chunk.length <= 185 && !chunk.includes("[sighs]")));
  });

  it("adds mature, mood-matched Orpheus directions without exceeding 185 characters", () => {
    const directions = getMargaretVocalDirections("hesitant");
    const chunks = splitSpeech("I am not quite ready for the shower, dear. Could we sit for a moment?", 185, directions);
    assert.equal(directions[0], "mature");
    assert.ok(chunks.every((chunk) => chunk.length <= 185));
    assert.ok(chunks.every((chunk) => chunk.startsWith("[mature] [hesitant] ")));
  });

  it("combines matching WAV chunks without malformed headers", () => {
    const wav = (samples: number[]) => {
      const bytes = new Uint8Array(44 + samples.length);
      const view = new DataView(bytes.buffer);
      const put = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset);
      put(0, "RIFF"); view.setUint32(4, 36 + samples.length, true); put(8, "WAVE");
      put(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
      view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); put(36, "data");
      view.setUint32(40, samples.length, true); bytes.set(samples, 44); return bytes;
    };
    const combined = combineWavChunks([wav([1, 2]), wav([3, 4])]);
    assert.ok(combined);
    assert.equal(new DataView(combined.buffer).getUint32(40, true), 4);
    assert.deepEqual([...combined.slice(44)], [1, 2, 3, 4]);
  });
});
