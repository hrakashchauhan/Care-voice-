import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  combineWavChunks,
  getMargaretVocalDirections,
  MAX_WAV_BYTES,
  normalizeWavBytes,
  resolveVoiceProfile,
  splitSpeech,
} from "../../lib/voice.ts";

function buildTestWav(options: {
  samples: number[];
  fmtExtraBytes?: number[];
  riffSizeOverride?: number;
  dataSizeOverride?: number;
  preChunks?: Array<{ id: string; body: number[]; sizeOverride?: number }>;
}): Uint8Array {
  const fmtSize = 16 + (options.fmtExtraBytes?.length ?? 0);
  const preTotal = (options.preChunks ?? []).reduce(
    (sum, chunk) => sum + 8 + chunk.body.length + (chunk.body.length % 2),
    0
  );
  const totalLen = 12 + preTotal + 8 + fmtSize + 8 + options.samples.length;
  const bytes = new Uint8Array(totalLen);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();

  bytes.set(encoder.encode("RIFF"), 0);
  view.setUint32(4, options.riffSizeOverride ?? totalLen - 8, true);
  bytes.set(encoder.encode("WAVE"), 8);

  let offset = 12;
  for (const extra of options.preChunks ?? []) {
    bytes.set(encoder.encode(extra.id.slice(0, 4)), offset);
    view.setUint32(offset + 4, extra.sizeOverride ?? extra.body.length, true);
    bytes.set(extra.body, offset + 8);
    offset += 8 + extra.body.length + (extra.body.length % 2);
  }

  bytes.set(encoder.encode("fmt "), offset);
  view.setUint32(offset + 4, fmtSize, true);
  view.setUint16(offset + 8, 1, true);
  view.setUint16(offset + 10, 1, true);
  view.setUint32(offset + 12, 8000, true);
  view.setUint32(offset + 16, 16000, true);
  view.setUint16(offset + 20, 2, true);
  view.setUint16(offset + 22, 16, true);
  if (options.fmtExtraBytes?.length) {
    bytes.set(options.fmtExtraBytes, offset + 24);
  }
  offset += 8 + fmtSize;

  bytes.set(encoder.encode("data"), offset);
  view.setUint32(offset + 4, options.dataSizeOverride ?? options.samples.length, true);
  bytes.set(options.samples, offset + 8);
  return bytes;
}

describe("server voice profiles", () => {
  it("locks resident and facilitator voices to gender", () => {
    assert.deepEqual(resolveVoiceProfile("margaret"), { voiceGender: "female", resolvedVoiceId: "diana", fallbackVoiceId: "hannah" });
    assert.deepEqual(resolveVoiceProfile("arthur"), { voiceGender: "male", resolvedVoiceId: "daniel", fallbackVoiceId: "troy" });
    assert.deepEqual(resolveVoiceProfile("margaret", true), { voiceGender: "female", resolvedVoiceId: "autumn", fallbackVoiceId: "autumn" });
    assert.deepEqual(resolveVoiceProfile("arthur", true), { voiceGender: "female", resolvedVoiceId: "autumn", fallbackVoiceId: "autumn" });
  });

  it("keeps clean spoken chunks below the default 200-char provider limit", () => {
    const chunks = splitSpeech(`[sighs] ${"Please wait for me. ".repeat(18)}`);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((chunk) => chunk.length <= 200 && !chunk.includes("[sighs]")));
  });

  it("adds mature, mood-matched Orpheus directions without exceeding 185 characters", () => {
    const directions = getMargaretVocalDirections("hesitant");
    const chunks = splitSpeech("I am not quite ready for the shower, dear. Could we sit for a moment?", 185, directions);
    assert.equal(directions[0], "mature");
    assert.ok(chunks.every((chunk) => chunk.length <= 185));
    assert.ok(chunks.every((chunk) => chunk.startsWith("[mature] [hesitant] ")));
  });

  it("trims to 1 concise direction tag (<= 12 chars) when reply > 179 chars so <= 185-char replies stay 1 Orpheus call", () => {
    const reply185 = "A".repeat(185);
    const chunks = splitSpeech(reply185, undefined, ["mature", "hesitant"]);
    assert.equal(chunks.length, 1);
    assert.ok(chunks[0].startsWith("[mature] "));
    assert.ok(chunks[0].length <= 200);

    const droppedLongTag = splitSpeech(reply185, undefined, ["overly long tag"]);
    assert.equal(droppedLongTag.length, 1);
    assert.equal(droppedLongTag[0], reply185);
  });

  it("combines matching WAV chunks without malformed headers", () => {
    const combined = combineWavChunks([
      buildTestWav({ samples: [1, 2] }),
      buildTestWav({ samples: [3, 4] }),
    ]);
    assert.ok(combined);
    assert.equal(new DataView(combined.buffer).getUint32(40, true), 4);
    assert.deepEqual([...combined.slice(44)], [1, 2, 3, 4]);
  });

  it("normalizes 0xFFFFFFFF streaming Orpheus WAV headers on single and multi-chunk merges", () => {
    const streamingSingle = buildTestWav({
      samples: [10, 20, 30, 40],
      riffSizeOverride: 0xffffffff,
      dataSizeOverride: 0xffffffff,
    });
    const normalizedSingle = normalizeWavBytes(streamingSingle);
    assert.ok(normalizedSingle);
    assert.equal(normalizedSingle.length, 48);
    const singleView = new DataView(normalizedSingle.buffer);
    assert.equal(singleView.getUint32(4, true), 40);
    assert.equal(singleView.getUint32(40, true), 4);
    assert.deepEqual([...normalizedSingle.slice(44)], [10, 20, 30, 40]);

    const viaCombine = combineWavChunks([streamingSingle]);
    assert.deepEqual(viaCombine, normalizedSingle);

    const streamingSecond = buildTestWav({
      samples: [50, 60],
      riffSizeOverride: 999_999,
      dataSizeOverride: 0xffffffff,
    });
    const merged = combineWavChunks([streamingSingle, streamingSecond]);
    assert.ok(merged);
    const mergedView = new DataView(merged.buffer);
    assert.equal(mergedView.getUint32(4, true), 42);
    assert.equal(mergedView.getUint32(40, true), 6);
    assert.deepEqual([...merged.slice(44)], [10, 20, 30, 40, 50, 60]);
  });

  it("skips LIST/JUNK/fact/INFO subchunks and preserves >16-byte fmt chunks", () => {
    const extraFmt = [2, 0, 0x11, 0x22]; // 20-byte fmt chunk (16 + 4)
    const wavWithMetadata = buildTestWav({
      samples: [7, 8, 9, 10],
      fmtExtraBytes: extraFmt,
      riffSizeOverride: 0xffffffff,
      dataSizeOverride: 0xffffffff,
      preChunks: [
        { id: "JUNK", body: [0, 0, 0, 0] },
        { id: "LIST", body: [73, 78, 70, 79, 0, 0] }, // INFO payload
        { id: "fact", body: [4, 0, 0, 0] },
      ],
    });
    const normalized = normalizeWavBytes(wavWithMetadata);
    assert.ok(normalized);
    // Expected layout: 12 (RIFF+WAVE) + 28 (8+20 fmt) + 8 (data hdr) + 4 (samples) = 52
    assert.equal(normalized.length, 52);
    const view = new DataView(normalized.buffer);
    assert.equal(view.getUint32(4, true), 44);
    assert.equal(String.fromCharCode(...normalized.slice(12, 16)), "fmt ");
    assert.equal(view.getUint32(16, true), 20);
    assert.deepEqual([...normalized.slice(36, 40)], extraFmt);
    assert.equal(String.fromCharCode(...normalized.slice(40, 44)), "data");
    assert.equal(view.getUint32(44, true), 4);
    assert.deepEqual([...normalized.slice(48)], [7, 8, 9, 10]);

    // Multi-chunk merge with 40-byte extensible fmt chunk
    const extFmt = Array.from({ length: 24 }, (_, idx) => idx + 1); // 16 + 24 = 40 bytes
    const ext1 = buildTestWav({ samples: [1, 2], fmtExtraBytes: extFmt });
    const ext2 = buildTestWav({ samples: [3, 4], fmtExtraBytes: extFmt });
    const extMerged = combineWavChunks([ext1, ext2]);
    assert.ok(extMerged);
    // 12 + 48 + 8 + 4 = 72
    assert.equal(extMerged.length, 72);
    assert.equal(new DataView(extMerged.buffer).getUint32(16, true), 40);
    assert.equal(new DataView(extMerged.buffer).getUint32(64, true), 4);
    assert.deepEqual([...extMerged.slice(68)], [1, 2, 3, 4]);
  });

  it("never clamps oversized non-data subchunks and enforces the 2.5 MB limit", () => {
    const corruptList = buildTestWav({
      samples: [1, 2],
      preChunks: [{ id: "LIST", body: [1, 2, 3, 4], sizeOverride: 0xffffffff }],
    });
    assert.equal(normalizeWavBytes(corruptList), null);
    assert.equal(combineWavChunks([corruptList]), null);

    const oversizedJunk = buildTestWav({
      samples: [1, 2],
      preChunks: [{ id: "JUNK", body: [1, 2], sizeOverride: 50_000 }],
    });
    assert.equal(normalizeWavBytes(oversizedJunk), null);

    const halfMax = buildTestWav({ samples: new Array(1_300_000).fill(1) });
    assert.ok(normalizeWavBytes(halfMax));
    assert.equal(combineWavChunks([halfMax, halfMax]), null);

    const overMax = new Uint8Array(MAX_WAV_BYTES + 1);
    overMax.set(new TextEncoder().encode("RIFF"), 0);
    overMax.set(new TextEncoder().encode("WAVE"), 8);
    assert.equal(normalizeWavBytes(overMax), null);
  });
});
