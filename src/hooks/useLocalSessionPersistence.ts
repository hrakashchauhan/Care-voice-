import { useCallback, useState } from "react";
import {
  ACTIVE_SESSION_STORAGE_KEY,
  ActiveResidentId,
  LOCAL_HISTORY_STORAGE_KEY,
  LocalSession,
  MemoryFact,
  SavedDebriefRun,
} from "../types/carevoice";

const ACTIVE_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SAVED_RUNS = 5;

function isValidResidentId(value: unknown): value is ActiveResidentId {
  return value === "margaret" || value === "arthur";
}

function readActiveSession(): LocalSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalSession> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.sessionToken !== "string" ||
      !parsed.sessionToken ||
      typeof parsed.sessionId !== "string" ||
      !parsed.sessionId ||
      !isValidResidentId(parsed.residentId) ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAt >= ACTIVE_SESSION_TTL_MS) {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      return null;
    }
    return parsed as LocalSession;
  } catch {
    return null;
  }
}

function normalizeSavedRun(raw: unknown): SavedDebriefRun | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !isValidResidentId(item.residentId)) {
    return null;
  }
  const feedbackObj =
    item.feedback && typeof item.feedback === "object"
      ? (item.feedback as Record<string, unknown>)
      : null;

  const feedbackHeadline =
    typeof feedbackObj?.summary_headline === "string"
      ? feedbackObj.summary_headline.trim()
      : "";
  const rawHeadline =
    typeof item.summary_headline === "string"
      ? item.summary_headline.trim()
      : typeof item.summaryHeadline === "string"
      ? item.summaryHeadline.trim()
      : "";
  const summaryHeadline =
    feedbackHeadline || rawHeadline || "Practice conversation";

  const feedbackTakeaway =
    typeof feedbackObj?.key_takeaway === "string"
      ? feedbackObj.key_takeaway.trim()
      : "";
  const rawTakeaway =
    typeof item.key_takeaway === "string"
      ? item.key_takeaway.trim()
      : typeof item.keyTakeaway === "string"
      ? item.keyTakeaway.trim()
      : "";
  const keyTakeaway = feedbackTakeaway || rawTakeaway;

  return {
    id: item.id,
    completedAt:
      typeof item.completedAt === "string"
        ? item.completedAt
        : new Date().toISOString(),
    residentId: item.residentId,
    finalTrust: typeof item.finalTrust === "number" ? item.finalTrust : 4,
    moodLabel: typeof item.moodLabel === "string" ? item.moodLabel : "Hesitant",
    memoryFacts: Array.isArray(item.memoryFacts)
      ? (item.memoryFacts as MemoryFact[])
      : [],
    summaryHeadline,
    keyTakeaway,
    transcript: Array.isArray(item.transcript)
      ? (item.transcript as SavedDebriefRun["transcript"])
      : [],
    feedback: item.feedback as SavedDebriefRun["feedback"],
  };
}

function readPastRuns(): SavedDebriefRun[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeSavedRun)
      .filter((run): run is SavedDebriefRun => run !== null)
      .slice(0, MAX_SAVED_RUNS);
  } catch {
    return [];
  }
}

export function useLocalSessionPersistence(): {
  unfinishedSession: LocalSession | null;
  pastRuns: SavedDebriefRun[];
  visitMemory: "fresh" | "continue";
  setVisitMemory: (mode: "fresh" | "continue") => void;
  saveActiveSession: (snapshot: LocalSession) => void;
  clearActiveSession: () => void;
  saveCompletedRun: (run: SavedDebriefRun) => void;
  clearAllLocalData: () => void;
  getPriorMemoryFacts: (residentId: ActiveResidentId) => MemoryFact[];
  getRunsForResident: (residentId: ActiveResidentId) => SavedDebriefRun[];
} {
  const [unfinishedSession, setUnfinishedSession] =
    useState<LocalSession | null>(() => readActiveSession());
  const [pastRuns, setPastRuns] = useState<SavedDebriefRun[]>(() =>
    readPastRuns()
  );
  const [visitMemory, setVisitMemory] = useState<"fresh" | "continue">("fresh");

  const saveActiveSession = useCallback((snapshot: LocalSession) => {
    const nextSnapshot: LocalSession = {
      ...snapshot,
      savedAt: snapshot.savedAt || Date.now(),
    };
    setUnfinishedSession(nextSnapshot);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify(nextSnapshot)
      );
    } catch {
      // Browser storage may be unavailable in private browsing modes.
    }
  }, []);

  const clearActiveSession = useCallback(() => {
    setUnfinishedSession(null);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    } catch {
      // Browser storage may be unavailable.
    }
  }, []);

  const saveCompletedRun = useCallback((run: SavedDebriefRun) => {
    const feedback = run.feedback as
      | (SavedDebriefRun["feedback"] & {
          summary_headline?: string;
          key_takeaway?: string;
        })
      | undefined;

    const normalizedRun: SavedDebriefRun = {
      ...run,
      summaryHeadline:
        feedback?.summary_headline?.trim() ||
        run.summaryHeadline?.trim() ||
        "Practice conversation",
      keyTakeaway:
        feedback?.key_takeaway?.trim() || run.keyTakeaway?.trim() || "",
    };

    setUnfinishedSession(null);
    setPastRuns((current) => {
      const next = [
        normalizedRun,
        ...current.filter((item) => item.id !== normalizedRun.id),
      ].slice(0, MAX_SAVED_RUNS);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          window.localStorage.setItem(
            LOCAL_HISTORY_STORAGE_KEY,
            JSON.stringify(next)
          );
        } catch {
          // Browser storage may be unavailable.
        }
      }
      return next;
    });
  }, []);

  const clearAllLocalData = useCallback(() => {
    setUnfinishedSession(null);
    setPastRuns([]);
    setVisitMemory("fresh");
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_HISTORY_STORAGE_KEY);
    } catch {
      // Browser storage may be unavailable.
    }
  }, []);

  const getRunsForResident = useCallback(
    (residentId: ActiveResidentId): SavedDebriefRun[] =>
      pastRuns.filter((run) => run.residentId === residentId),
    [pastRuns]
  );

  const getPriorMemoryFacts = useCallback(
    (residentId: ActiveResidentId): MemoryFact[] => {
      const residentRuns = pastRuns.filter(
        (run) => run.residentId === residentId
      );
      const latestWithFacts = residentRuns.find(
        (run) => Array.isArray(run.memoryFacts) && run.memoryFacts.length > 0
      );
      return latestWithFacts ? latestWithFacts.memoryFacts.slice(-3) : [];
    },
    [pastRuns]
  );

  return {
    unfinishedSession,
    pastRuns,
    visitMemory,
    setVisitMemory,
    saveActiveSession,
    clearActiveSession,
    saveCompletedRun,
    clearAllLocalData,
    getPriorMemoryFacts,
    getRunsForResident,
  };
}
