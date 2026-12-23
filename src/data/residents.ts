import { ResidentProfile } from "../types/carevoice";

export const MARGARET_PORTRAITS = {
  1: "/avatars/margaret-l1.jpg",
  2: "/avatars/margaret-l2.jpg",
  3: "/avatars/margaret-l3.jpg",
  4: "/avatars/margaret-l4.jpg",
} as const;

export const RESIDENTS: Record<"margaret" | "arthur" | "lakshmi", ResidentProfile> = {
  margaret: {
    id: "margaret",
    name: "Margaret",
    gender: "female",
    age: 82,
    room: "Room 204",
    scenarioTitle: "Morning Shower",
    conditionLabel: "Mild Memory Loss",
    moodChipDefault: "Cold & Hesitant",
    cardSummary:
      "Feels cold, anxious about privacy, and easily overwhelmed when rushed.",
    briefPrompt:
      "Support Margaret through a morning shower with patience and dignity.",
    status: "active",
    avatar: MARGARET_PORTRAITS[2],
    portraitsByLevel: MARGARET_PORTRAITS,
    initialTrust: 4,
    initialMoodLevel: 2,
    initialMoodLabel: "Hesitant",
    openingLine:
      "Oh, I really don't want a shower right now, dear. It's far too cold in there.",
    seedAnchors: [],
  },
  arthur: {
    id: "arthur",
    name: "Arthur",
    gender: "male",
    age: 84,
    room: "Room 112",
    scenarioTitle: "Personal Care & Independence",
    conditionLabel: "Early Dementia",
    moodChipDefault: "Proud & Guarded",
    cardSummary:
      "Proud and fiercely independent; bristles when spoken down to and fears losing autonomy during washing.",
    briefPrompt:
      "Invite Arthur into morning personal care while protecting his independence and adult dignity.",
    status: "ready",
    avatar: "/avatars/arthur.jpg",
    initialTrust: 4,
    initialMoodLevel: 2,
    initialMoodLabel: "Guarded",
    openingLine:
      "I've washed myself for eighty years, thank you very much. I don't need someone hovering over me.",
    seedAnchors: [],
  },
  lakshmi: {
    id: "lakshmi",
    name: "Lakshmi",
    gender: "female",
    age: 79,
    room: "Room 308",
    scenarioTitle: "Cultural Modesty & Evening Care",
    conditionLabel: "Cultural Modesty",
    moodChipDefault: "Calm & Reserved",
    cardSummary:
      "Values unhurried cultural modesty, clear verbal reassurance, and gentle pacing before evening care.",
    briefPrompt:
      "Support Lakshmi through evening care with cultural humility and steady reassurance.",
    status: "coming-soon",
    avatar: "/avatars/lakshmi.jpg",
    initialTrust: 5,
    initialMoodLevel: 2,
    initialMoodLabel: "Hesitant",
    openingLine:
      "Please knock gently and let me know before you step closer.",
    seedAnchors: [],
  },
};

export const RESIDENT_LIST: ResidentProfile[] = [
  RESIDENTS.margaret,
  RESIDENTS.arthur,
  RESIDENTS.lakshmi,
];

export const MARGARET_STUDY_LEVELS = [
  {
    level: 1 as const,
    tag: "LEVEL 1",
    trustRange: "Trust 0–2",
    title: "Defensive & Overwhelmed",
    description:
      "Cooler overcast window light, shoulders drawn inward, arms folded protectively with guarded tension.",
    haloName: "Cool Terracotta-Amber",
    image: MARGARET_PORTRAITS[1],
    pillBg: "bg-defensive-container text-on-defensive-container border-defensive/25",
    dotBg: "bg-defensive",
    labelColor: "text-defensive",
    haloClass: "halo-ring-l1",
    auraClass: "defensive-ambient-glow",
  },
  {
    level: 2 as const,
    tag: "LEVEL 2 · DEFAULT",
    trustRange: "Trust 3–5",
    title: "Hesitant & Chilly",
    description:
      "Neutral morning daylight, seated cautiously with hands near collar and slight polite worry.",
    haloName: "Warm Amber-Sand",
    image: MARGARET_PORTRAITS[2],
    pillBg: "bg-warning-container text-on-warning-container border-warning/25",
    dotBg: "bg-warning",
    labelColor: "text-on-warning-container",
    haloClass: "halo-ring-l2",
    auraClass: "hesitant-ambient-glow",
  },
  {
    level: 3 as const,
    tag: "LEVEL 3",
    trustRange: "Trust 6–8",
    title: "Warming & Cautiously Open",
    description:
      "Warm sunlit rim light across silver hair, relaxed shoulders, attentive eye contact and tentative half-smile.",
    haloName: "Calm Sage-Teal",
    image: MARGARET_PORTRAITS[3],
    pillBg: "bg-primary-container text-on-primary-container border-primary/25",
    dotBg: "bg-primary",
    labelColor: "text-primary",
    haloClass: "halo-ring-l3",
    auraClass: "open-ambient-glow",
  },
  {
    level: 4 as const,
    tag: "LEVEL 4",
    trustRange: "Trust 9–10",
    title: "Reassured & Dignified",
    description:
      "Golden morning sunbeams, open relaxed posture, bright eyes, and a genuine warm grandmotherly smile.",
    haloName: "Soft Emerald-Gold",
    image: MARGARET_PORTRAITS[4],
    pillBg: "bg-success-container text-on-success-container border-success/25",
    dotBg: "bg-success",
    labelColor: "text-success",
    haloClass: "halo-ring-l4",
    auraClass: "reassured-ambient-glow",
  },
];

export {
  formatClock,
  formatReadableDuration,
  formatShortDuration,
} from "../utils/simulationLogic";
