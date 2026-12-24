export type ResidentVoiceId = "margaret" | "arthur";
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

export function splitSpeech(text: string, max = 185, directions: string[] = []): string[] {
  const clean = text.replace(/\[[^\]]*\]|\([^)]*\)|<think>[\s\S]*?<\/think>/gi, " ").replace(/\s+/g, " ").trim();
  const tags = directions.map((direction) => direction.trim().toLowerCase()).filter((direction) => /^[a-z ]{2,24}$/.test(direction));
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

export function combineWavChunks(chunks: Uint8Array[]): Uint8Array | null {
  if (chunks.length === 0) return null;
  // Groq's Orpheus WAV has already passed RIFF/WAVE validation in the provider
  // adapter. Preserve its original header when there is nothing to concatenate.
  if (chunks.length === 1) {
    const wav = chunks[0];
    return wav.length >= 44 && String.fromCharCode(...wav.slice(0, 4)) === "RIFF" && String.fromCharCode(...wav.slice(8, 12)) === "WAVE" && wav.length <= 2_500_000 ? wav : null;
  }
  const readChunk = (wav: Uint8Array) => {
    if (wav.length < 44 || String.fromCharCode(...wav.slice(0, 4)) !== "RIFF" || String.fromCharCode(...wav.slice(8, 12)) !== "WAVE") return null;
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    let fmt: Uint8Array | null = null;
    let data: Uint8Array | null = null;
    const declaredEnd = Math.min(wav.length, view.getUint32(4, true) + 8);
    for (let offset = 12; offset + 8 <= declaredEnd;) {
      const id = String.fromCharCode(...wav.slice(offset, offset + 4));
      const size = view.getUint32(offset + 4, true);
      if (offset + 8 + size > declaredEnd) return null;
      if (id === "fmt ") fmt = wav.slice(offset, offset + 8 + size);
      if (id === "data") data = wav.slice(offset + 8, offset + 8 + size);
      offset += 8 + size + (size % 2);
    }
    return fmt && data ? { fmt, data } : null;
  };
  const parsed = chunks.map(readChunk);
  if (parsed.some((item) => item === null)) return null;
  const first = parsed[0]!;
  if (parsed.some((item) => item!.fmt.length !== first.fmt.length || item!.fmt.some((byte, i) => byte !== first.fmt[i]))) return null;
  const dataLength = parsed.reduce((sum, item) => sum + item!.data.length, 0);
  const out = new Uint8Array(12 + first.fmt.length + 8 + dataLength);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, out.length - 8, true);
  out.set(new TextEncoder().encode("WAVE"), 8);
  out.set(first.fmt, 12);
  const dataOffset = 12 + first.fmt.length;
  out.set(new TextEncoder().encode("data"), dataOffset);
  view.setUint32(dataOffset + 4, dataLength, true);
  let cursor = dataOffset + 8;
  for (const item of parsed) { out.set(item!.data, cursor); cursor += item!.data.length; }
  return out;
}
