export interface AvatarCostProjection {
  provider: string;
  fiveMinuteUsd: number | null;
  basis: string;
  sourceUrl: string;
}

const PRODUCTION_PROJECTIONS: AvatarCostProjection[] = [
  {
    provider: "Anam AI",
    fiveMinuteUsd: 5 * 0.12,
    basis: "Growth-plan overage rate ($0.12/min; $299/month includes 2,000 minutes).",
    sourceUrl: "https://anam.ai/pricing",
  },
  {
    provider: "Tavus CVI",
    fiveMinuteUsd: (59 / 175) * 5,
    basis: "Builder-plan allocation average ($59/month includes 175 conversation minutes).",
    sourceUrl: "https://www.tavus.io/pricing",
  },
  {
    provider: "HeyGen Realtime (LiveAvatar FULL)",
    fiveMinuteUsd: (99 / (1100 / 2)) * 5,
    basis: "Essential-plan allocation average ($99/month; 1,100 credits at 2 credits/minute).",
    sourceUrl: "https://docs.liveavatar.com/docs/faq/credits",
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
