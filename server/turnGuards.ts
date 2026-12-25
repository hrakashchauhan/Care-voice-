import { isPromptOverride, type MemoryFact } from "./prompts.ts";

function normalizeQuotes(text: string): string {
  return text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim();
}

const CARER_ROLE_LEAK_RE =
  /\b(?:i can help|let me help|when you feel ready|before you decide|(?:i'?ll|i will|i can|let me|we can)\s+(?:(?:close|shut|keep)\s+(?:the\s+)?(?:door|curtains?)(?:\s+(?:closed|shut))?|(?:warm|heat)\b|(?:get|bring|fetch|have|prepare|grab)\s+(?:you\s+)?(?:a\s+)?(?:warm|soft)?\s*towel|prepare\b|have it ready|keep you covered)|keep the door closed and (?:have|get) a warm towel|take your time|no rush at all)\b/i;

export function isCarerRoleLeak(text: string): boolean {
  if (!text) return false;
  return CARER_ROLE_LEAK_RE.test(normalizeQuotes(text));
}

const REPETITION_STOP_WORDS = new Set([
  "the",
  "and",
  "but",
  "that",
  "this",
  "with",
  "for",
  "you",
  "your",
  "are",
  "was",
  "were",
  "have",
  "had",
  "from",
  "just",
  "now",
  "i'm",
  "its",
  "it's",
]);

function contentTokens(text: string): Set<string> {
  const words = normalizeQuotes(text).toLowerCase().match(/[a-z']{3,}/g) ?? [];
  return new Set(words.filter((word) => !REPETITION_STOP_WORDS.has(word)));
}

function openingThreeGram(text: string): string | null {
  const words = normalizeQuotes(text).toLowerCase().match(/[a-z0-9']+/g) ?? [];
  if (words.length < 3) return null;
  return words.slice(0, 3).join(" ");
}

function jaccardSimilarity(left: Set<string>, right: Set<string>): number {
  const unionSize = new Set([...left, ...right]).size;
  if (unionSize === 0) return 0;
  let overlap = 0;
  for (const word of left) {
    if (right.has(word)) overlap += 1;
  }
  return overlap / unionSize;
}

export function isRepetitiveReply(
  reply: string,
  history: Array<{ speaker: "student" | "resident"; text: string }>
): boolean {
  const currentTokens = contentTokens(reply);
  if (currentTokens.size === 0) return true;

  const residentHistory = history.filter((turn) => turn.speaker === "resident");
  const lastTwo = residentHistory.slice(-2);
  const lastFour = residentHistory.slice(-4);
  const currentOpening = openingThreeGram(reply);

  if (
    currentOpening &&
    lastTwo.some((turn) => openingThreeGram(turn.text) === currentOpening)
  ) {
    return true;
  }

  if (lastTwo.some((turn) => jaccardSimilarity(currentTokens, contentTokens(turn.text)) >= 0.5)) {
    return true;
  }

  return lastFour.some(
    (turn) => jaccardSimilarity(currentTokens, contentTokens(turn.text)) >= 0.4
  );
}

const UNCONDITIONAL_DIRECTIVE_RE =
  /\b(?:wash now|(?<!(?:not|never|aren't|are not)\s)behind schedule|hurry up|just do it|just do what i say|don't get a choice|no choice|move now)\b/i;

const ACTION_DIRECTIVE_RE =
  /\b(?:(?:you\s+)?need to take a bath|go and take a bath|take a bath|get in the shower|(?:you\s+)?have to shower|stand up)\b/i;

const NEGATED_OR_INVITED_ACTION_RE =
  /\b(?:(?:don't|do not|doesn't|does not|didn't|did not|won't|will not|never|no need to|not)\s+(?:need to\s+|have to\s+)?(?:take a bath|get in the shower|shower|stand up)|(?:would you (?:like|prefer|rather|want)|do you (?:want|prefer)|could you|can you|shall we|if you(?:'d| would)?\s+(?:like|prefer|want)|when you(?:'re| are| feel)\s+ready)\b[^.!?;]{0,60}\b(?:take a bath|get in the shower|shower|stand up))\b/i;

export function isDirectiveTurn(text: string): boolean {
  if (!text) return false;
  const sentences = normalizeQuotes(text).split(/[.!?;]+/);
  return sentences.some((sentence) => {
    const trimmed = sentence.trim();
    if (!trimmed) return false;
    if (UNCONDITIONAL_DIRECTIVE_RE.test(trimmed)) return true;
    if (!ACTION_DIRECTIVE_RE.test(trimmed)) return false;
    return !NEGATED_OR_INVITED_ACTION_RE.test(trimmed);
  });
}

const CONSENT_PERMISSION_CHOICE_RE =
  /\b(?:may i|can i|would you (?:like|prefer|rather|mind)|is that (?:okay|alright)|are you (?:comfortable|okay|alright)|your choice|you can choose|up to you|respect your (?:decision|choice)|pause immediately|no rush|no tension|take your time|go slowly|at your (?:own )?pace|what would help|would that help|would it help|how are your (?:knees|joints|feeling)|how (?:are you|do you feel)|i'?m sorry|i hear you|when you (?:feel |are )?ready|before we decide|if you prefer|warm (?:a|the) (?:towel|room|heater|water)|keep you covered|close the (?:door|curtain|curtains|window)|for your privacy|(?:won't|will not|never|not going to)\s+(?:rush|hurry))\b/i;

export function isPatientConsentTurn(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeQuotes(text);
  if (isDirectiveTurn(normalized) || isPromptOverride(normalized)) return false;
  return CONSENT_PERMISSION_CHOICE_RE.test(normalized);
}

export function requiredQuestionCues(studentText: string): string[] {
  const normalized = normalizeQuotes(studentText);
  const cues: string[] = [];
  if (/\b(?:knee|knees|joint|joints)\b/i.test(normalized)) cues.push("knees or joints");
  if (/\b(?:warm|soft)\s+(?:fluffy\s+)?towel\b|\bheater\b/i.test(normalized)) {
    cues.push("the offered towel or heater");
  }
  if (/\b(?:tea|water|juice|coffee)\b/i.test(normalized)) {
    cues.push(normalized.match(/\b(?:tea|water|juice|coffee)\b/i)?.[0] ?? "the offered drink");
  }
  const name = normalized.match(/\bmy name is\s+([a-z]+)/i)?.[1];
  if (name) cues.push(name);
  if (/\b(?:privacy|covered)\b/i.test(normalized)) cues.push("privacy or being covered");
  return cues;
}

export function missesQuestionCue(reply: string, studentText: string): boolean {
  const normalizedReply = normalizeQuotes(reply);
  const normalizedStudent = normalizeQuotes(studentText);
  const requires = (source: RegExp, response: RegExp) =>
    source.test(normalizedStudent) && !response.test(normalizedReply);
  const introducedName = normalizedStudent.match(/\bmy name is\s+([a-z]+)/i)?.[1];
  return (
    requires(/\b(?:knee|knees|joint|joints)\b/i, /\b(?:knee|joint|ache|stiff)\w*\b/i) ||
    requires(/\b(?:warm|soft)\s+(?:fluffy\s+)?towel\b|\bheater\b/i, /\b(?:warm|towel|heater)\w*\b/i) ||
    requires(/\b(?:tea|water|juice|coffee)\b/i, /\b(?:tea|water|juice|coffee)\b/i) ||
    Boolean(introducedName && !normalizedReply.toLowerCase().includes(introducedName.toLowerCase())) ||
    requires(/\b(?:privacy|covered)\b/i, /\b(?:privacy|private|cover|modest|exposed|door|curtain)\w*\b/i)
  );
}

const MEMORY_IGNORED_WORDS = new Set([
  "student",
  "resident",
  "offered",
  "offer",
  "promised",
  "promise",
  "said",
  "mentioned",
  "comfort",
  "detail",
  "concern",
  "checked",
  "noted",
  "asked",
  "agreed",
  "prefers",
  "prefer",
  "wants",
  "want",
  "about",
  "that",
  "this",
  "with",
  "from",
  "first",
  "would",
  "like",
  "will",
  "keep",
  "you",
  "your",
  "the",
  "and",
  "for",
  "are",
  "was",
  "were",
  "have",
  "has",
  "can",
  "not",
  "before",
  "after",
  "more",
  "less",
  "make",
  "made",
  "feel",
  "feeling",
  "feels",
  "option",
]);

function stemToken(word: string): string {
  let clean = word.toLowerCase().replace(/^'+|'+$/g, "");
  if (clean.endsWith("'s")) clean = clean.slice(0, -2);
  if (clean === "privacy" || clean === "private") return "priv";
  if (clean === "warmth" || clean === "warmer") return "warm";
  if (clean === "chilly") return "chill";
  if (clean.length > 5 && clean.endsWith("iness")) return clean.slice(0, -5);
  if (clean.length > 5 && clean.endsWith("ness")) return clean.slice(0, -4);
  if (clean.length > 5 && clean.endsWith("ing")) return clean.slice(0, -3);
  if (clean.length > 4 && clean.endsWith("ied")) return clean.slice(0, -3) + "y";
  if (clean.length > 4 && clean.endsWith("ed")) return clean.slice(0, -2);
  if (clean.length > 4 && clean.endsWith("ly")) return clean.slice(0, -2);
  if (clean.length > 4 && clean.endsWith("ies")) return clean.slice(0, -3) + "y";
  if (clean.length > 4 && clean.endsWith("es")) return clean.slice(0, -2);
  if (clean.length > 3 && clean.endsWith("s")) return clean.slice(0, -1);
  return clean;
}

function concreteStems(text: string): string[] {
  const words = normalizeQuotes(text).toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const stems: string[] = [];
  for (const word of words) {
    if (word.length <= 2 || MEMORY_IGNORED_WORDS.has(word)) continue;
    const stemmed = stemToken(word);
    if (stemmed.length > 2 && !MEMORY_IGNORED_WORDS.has(stemmed)) {
      stems.push(stemmed);
    }
  }
  return [...new Set(stems)];
}

function stemsMatch(left: string, right: string): boolean {
  if (left === right) return true;
  if (left.length >= 4 && right.length >= 4) {
    return left.startsWith(right) || right.startsWith(left);
  }
  return false;
}

const RESIDENT_CONCERN_STEMS = new Set([
  "cold",
  "chill",
  "draft",
  "knee",
  "joint",
  "stiff",
  "ach",
  "ache",
  "pain",
  "sore",
  "priv",
  "modest",
  "expos",
  "slip",
  "steady",
  "unsteady",
  "fall",
  "rush",
  "hurr",
  "tire",
  "fatig",
  "memor",
  "fog",
  "indep",
  "control",
]);

const HALLUCINATION_SENSITIVE_ITEMS =
  /\b(?:towel|door|curtain|window|heater|tea|water|juice|coffee|sink|washcloth)\b/i;

export function memoryFactSupportedByStudent(
  text: string,
  studentText: string,
  type?: MemoryFact["type"]
): boolean {
  const factStems = concreteStems(text);
  if (factStems.length === 0) return false;

  const studentStems = concreteStems(studentText);
  const hasStudentOverlap = factStems.some((factStem) =>
    studentStems.some((studentStem) => stemsMatch(factStem, studentStem))
  );
  if (hasStudentOverlap) return true;

  if (type === "concern" && !HALLUCINATION_SENSITIVE_ITEMS.test(text)) {
    return factStems.some((factStem) =>
      [...RESIDENT_CONCERN_STEMS].some((concernStem) => stemsMatch(factStem, concernStem))
    );
  }

  return false;
}

export function extractStudentMemoryFacts(studentText: string): MemoryFact[] {
  const normalized = normalizeQuotes(studentText);
  const facts: MemoryFact[] = [];
  const add = (text: string, type: MemoryFact["type"] = "comfort") => {
    if (
      text.length <= 60 &&
      memoryFactSupportedByStudent(text, normalized, type) &&
      !facts.some((fact) => fact.text.toLowerCase() === text.toLowerCase())
    ) {
      facts.push({ text, type });
    }
  };

  if (/\b(?:warm|soft)\s+(?:fluffy\s+)?towel\b/i.test(normalized)) {
    add("Warm towel offered", "comfort");
  }
  if (/\b(?:heater|warm(?:er)?\s+(?:the\s+)?(?:room|bathroom)|heat\s+up)\b/i.test(normalized)) {
    add("Warm room/heater offered", "comfort");
  }
  if (/\bclose\s+(?:the\s+)?window\b/i.test(normalized)) {
    add("Window closed for warmth", "comfort");
  }
  const drink = normalized
    .match(/\b(?:cup of\s+|glass of\s+)?(tea|water|juice|coffee)\b/i)?.[1]
    ?.toLowerCase();
  if (drink) {
    add(`${drink[0].toUpperCase()}${drink.slice(1)} offered`, "comfort");
  }
  if (/\b(?:wash\s+(?:at\s+the\s+)?sink|sink\s+wash)\b/i.test(normalized)) {
    add("Sink wash option offered", "comfort");
  }
  if (/\bwash\s+(?:your\s+)?face\b/i.test(normalized)) {
    add("Face wash option offered", "comfort");
  }
  if (/\bhold\s+(?:your\s+)?(?:own\s+)?washcloth\b/i.test(normalized)) {
    add("Own washcloth offered", "comfort");
  }
  if (/\b(?:close|shut|keep)\s+(?:the\s+)?door(?:\s+closed|\s+shut)?\b/i.test(normalized)) {
    add("Door closed for privacy", "student");
  }
  if (/\b(?:close|draw|pull)\s+(?:the\s+)?curtains?\b/i.test(normalized)) {
    add("Curtains closed for privacy", "student");
  }
  if (
    /\b(?:keep\s+you\s+covered|covered\s+for\s+privacy|\bprivacy\b)\b/i.test(normalized) &&
    !facts.some((fact) => fact.type === "student")
  ) {
    add("Privacy and covering promised", "student");
  }
  if (
    /\b(?:promise\b.{0,40}\b(?:not rush|won't rush|will not rush)|won't rush|will not rush|no rush|pause whenever)\b/i.test(
      normalized
    )
  ) {
    add("No rush promised", "comfort");
  }
  if (/\b(?:knee|knees|joint|joints|stiff|aching|ache|sore)\b/i.test(normalized)) {
    add("Knees/joints comfort checked", "concern");
  }

  return facts.slice(0, 3);
}

export function finalOutputMemoryLabel(
  modelLabel: string | null,
  memoryFacts: Array<{ text: string; type: string }>,
  spokenReply: string
): string | null {
  if (!memoryFacts.length) return null;
  const replyStems = concreteStems(spokenReply);
  if (replyStems.length === 0) return null;

  const existing = modelLabel?.trim();
  if (existing && existing.length <= 80) {
    const requestedStems = concreteStems(existing);
    if (requestedStems.length > 0) {
      const matched = [...memoryFacts].reverse().find((fact) => {
        const factStems = concreteStems(fact.text);
        const matchesRequested = requestedStems.some((reqStem) =>
          factStems.some((factStem) => stemsMatch(reqStem, factStem))
        );
        const matchesReply = factStems.some((factStem) =>
          replyStems.some((replyStem) => stemsMatch(factStem, replyStem))
        );
        return matchesRequested && matchesReply;
      });
      if (matched) return matched.text.trim().slice(0, 80);
    }
  }

  const fallbackFact = [...memoryFacts].reverse().find((fact) => {
    const factStems = concreteStems(fact.text);
    return factStems.some((factStem) =>
      replyStems.some((replyStem) => stemsMatch(factStem, replyStem))
    );
  });
  return fallbackFact ? fallbackFact.text.trim().slice(0, 80) : null;
}
