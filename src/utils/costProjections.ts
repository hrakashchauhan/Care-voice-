export interface AvatarCostProjection {
  provider: string;
  fiveMinuteUsd: number | null;
  basis: string;
  sourceUrl: string;
}

const PRODUCTION_PROJECTIONS: AvatarCostProjection[] = [
  {
    provider: "Anam AI",
    fiveMinuteUsd: 0.75,
    basis: "$299 / 2,000 included minutes × 5; excludes STT, LLM, and TTS.",
    sourceUrl: "https://anam.ai/pricing",
  },
  {
    provider: "Tavus CVI",
    fiveMinuteUsd: 1.70,
    basis: "$59 / 175 included minutes × 5; overage is about $1.75.",
    sourceUrl: "https://www.tavus.io/pricing",
  },
  {
    provider: "HeyGen Realtime (LiveAvatar FULL)",
    fiveMinuteUsd: 0.90,
    basis: "$99 / 550 included FULL-mode minutes × 5.",
    sourceUrl: "https://help.heygen.com/en/articles/10035615-how-to-get-started-with-liveavatar",
  },
];

export function getFiveMinuteAvatarProjections(): AvatarCostProjection[] {
  return PRODUCTION_PROJECTIONS.map((projection) => ({
    ...projection,
    fiveMinuteUsd: projection.fiveMinuteUsd === null
      ? null
      : Number(projection.fiveMinuteUsd.toFixed(2)),
  }));
}
