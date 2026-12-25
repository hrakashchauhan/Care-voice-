export type ResidentVoiceId = "margaret" | "arthur";

export const MAX_WAV_BYTES = 2_500_000;
const RIFF_MAX_SIZE = 0xffffffff;

export function resolveVoiceProfile(residentId: ResidentVoiceId, facilitator = false) {
  if (facilitator) return { voiceGender: "female" as const, resolvedVoiceId: "autumn" as const, fallbackVoiceId: "autumn" as const };
  return residentId === "margaret"
    ? { voiceGender: "female" as const, resolvedVoiceId: "diana" as const, fallbackVoiceId: "hannah" as const }
    : { voiceGender: "male" as const, resolvedVoiceId: "daniel" as const, fallbackVoiceId: "troy" as const };
}

export function getMargaretVocalDirections(mood: string): string[] {
  const emotionalDirection = mood === "defensive" ? "wary"
    : mood === "hesitant" ? "hesitant"
      : mood === "reassured" ? "tender"
        : "warm";
  return ["mature", emotionalDirection];
}

export function splitSpeech(text: string, max = 200, directions: string[] = []): string[] {
  const clean = text.replace(/\[[^\]]*\]|\([^)]*\)|<think>[\s\S]*?<\/think>/gi, " ").replace(/\s+/g, " ").trim();
  let tags = directions
    .map((direction) => direction.trim().toLowerCase())
    .filter((direction) => /^[a-z ]{2,24}$/.test(direction));
  if (clean.length > 179) {
    const concise = tags.filter((direction) => direction.length <= 12);
    tags = concise.length > 0 ? [concise[0]] : [];
  }
  const prefix = tags.map((direction) => `[${direction}]`).join(" ");
  const spokenLimit = Math.max(40, max - (prefix ? prefix.length + 1 : 0));
  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > spokenLimit) {
    const boundary = Math.max(remaining.lastIndexOf(". ", spokenLimit), remaining.lastIndexOf("? ", spokenLimit), remaining.lastIndexOf("! ", spokenLimit), remaining.lastIndexOf(" ", spokenLimit));
    const at = boundary > 0 ? boundary + 1 : spokenLimit;
    chunks.push(remaining.slice(0, at).trim());
    remaining = remaining.slice(at).trim();
  }
  if (remaining) chunks.push(remaining);
  return prefix ? chunks.map((chunk) => `${prefix} ${chunk}`) : chunks;
}

interface ParsedWav {
  fmt: Uint8Array;
  data: Uint8Array;
}

function parseWav(wav: Uint8Array): ParsedWav | null {
  if (!wav || wav.length < 44 || wav.length > MAX_WAV_BYTES) return null;
  if (
    String.fromCharCode(wav[0], wav[1], wav[2], wav[3]) !== "RIFF" ||
    String.fromCharCode(wav[8], wav[9], wav[10], wav[11]) !== "WAVE"
  ) {
    return null;
  }

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const riffDeclaredSize = view.getUint32(4, true);
  const declaredEnd =
    riffDeclaredSize === RIFF_MAX_SIZE || riffDeclaredSize + 8 > wav.length
      ? wav.length
      : riffDeclaredSize + 8;

  if (declaredEnd < 44) return null;

  let fmt: Uint8Array | null = null;
  const dataParts: Uint8Array[] = [];

  for (let offset = 12; offset + 8 <= declaredEnd; ) {
    const id = String.fromCharCode(
      wav[offset],
      wav[offset + 1],
      wav[offset + 2],
      wav[offset + 3]
    );
    const rawSize = view.getUint32(offset + 4, true);

    if (id === "data") {
      const dataSize =
        rawSize === RIFF_MAX_SIZE || offset + 8 + rawSize > declaredEnd
          ? declaredEnd - (offset + 8)
          : rawSize;
      dataParts.push(wav.slice(offset + 8, offset + 8 + dataSize));
      offset += 8 + dataSize + (dataSize % 2);
      continue;
    }

    if (rawSize === RIFF_MAX_SIZE || offset + 8 + rawSize > declaredEnd) {
      return null;
    }

    if (id === "fmt ") {
      if (rawSize < 16) return null;
      fmt = wav.slice(offset, offset + 8 + rawSize);
    }
    offset += 8 + rawSize + (rawSize % 2);
  }

  if (!fmt || dataParts.length === 0) return null;
  if (dataParts.length === 1) return { fmt, data: dataParts[0] };

  const totalDataLength = dataParts.reduce((sum, part) => sum + part.length, 0);
  const data = new Uint8Array(totalDataLength);
  let cursor = 0;
  for (const part of dataParts) {
    data.set(part, cursor);
    cursor += part.length;
  }
  return { fmt, data };
}

function assembleWav(fmt: Uint8Array, dataLength: number, dataChunks: Uint8Array[]): Uint8Array | null {
  const totalLength = 12 + fmt.length + 8 + dataLength;
  if (totalLength > MAX_WAV_BYTES) return null;
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);
  const encoder = new TextEncoder();
  out.set(encoder.encode("RIFF"), 0);
  view.setUint32(4, out.length - 8, true);
  out.set(encoder.encode("WAVE"), 8);
  out.set(fmt, 12);
  const dataOffset = 12 + fmt.length;
  out.set(encoder.encode("data"), dataOffset);
  view.setUint32(dataOffset + 4, dataLength, true);
  let cursor = dataOffset + 8;
  for (const chunk of dataChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

export function normalizeWavBytes(wav: Uint8Array): Uint8Array | null {
  const parsed = parseWav(wav);
  if (!parsed) return null;
  return assembleWav(parsed.fmt, parsed.data.length, [parsed.data]);
}

export function combineWavChunks(chunks: Uint8Array[]): Uint8Array | null {
  if (chunks.length === 0) return null;
  if (chunks.length === 1) return normalizeWavBytes(chunks[0]);

  const parsed = chunks.map(parseWav);
  if (parsed.some((item) => item === null)) return null;
  const first = parsed[0]!;
  if (parsed.some((item) => item!.fmt.length !== first.fmt.length || item!.fmt.some((byte, i) => byte !== first.fmt[i]))) {
    return null;
  }
  const dataLength = parsed.reduce((sum, item) => sum + item!.data.length, 0);
  return assembleWav(first.fmt, dataLength, parsed.map((item) => item!.data));
}
