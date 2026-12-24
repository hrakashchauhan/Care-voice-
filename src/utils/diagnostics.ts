import { DiagnosticEndpoint, DiagnosticNetworkState } from "../types/carevoice";

export function createDiagnosticNetworkState(): DiagnosticNetworkState {
  return {
    httpStatus: null,
    latencyMs: null,
    endpoint: null,
    fallback: "Unknown",
    lastError: null,
    trace: [],
  };
}

export function safeDiagnosticError(
  status: number | null,
  message = ""
): string {
  const text = message.toLowerCase();
  if (status === null) return "Network request failed";
  if (status === 429 || /quota|rate.limit/.test(text)) return "Provider quota or rate limit";
  if (/not configured|primary_provider|api_key/.test(text)) return "Provider configuration error";
  if (status === 401 || status === 403) return "Provider credentials rejected";
  if (/no clear speech|transcri/.test(text)) return "Speech transcription failed";
  if (/schema|strict json|format/.test(text)) return "Provider response format error";
  if (status === 400) return "Request validation failed";
  if (status === 422) return "Request could not be processed";
  if (status >= 200 && status < 300) return "Unexpected response or client processing failure";
  if (status >= 500) return "Server or provider failure";
  return `HTTP ${status}: request failed`;
}

export function appendDiagnosticTrace(
  state: DiagnosticNetworkState,
  entry: DiagnosticNetworkState["trace"][number]
): DiagnosticNetworkState {
  return {
    ...state,
    httpStatus: entry.status,
    latencyMs: entry.latencyMs,
    endpoint: entry.endpoint,
    fallback: entry.fallback,
    trace: [...state.trace, entry].slice(-6),
  };
}

export function updateDiagnosticFallback(
  state: DiagnosticNetworkState,
  fallback: "Used" | "Not used"
): DiagnosticNetworkState {
  const trace = [...state.trace];
  const lastEntry = trace.at(-1);
  if (lastEntry) trace[trace.length - 1] = { ...lastEntry, fallback };
  return { ...state, fallback, trace };
}

export function recordDiagnosticError(
  state: DiagnosticNetworkState,
  status: number | null,
  message?: string
): DiagnosticNetworkState {
  return { ...state, lastError: safeDiagnosticError(status, message) };
}

