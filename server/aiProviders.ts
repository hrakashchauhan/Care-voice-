import {
  extractUsageMetrics,
  RawUsageLike,
  UsageMetrics,
} from "./prompts.ts";
import { getModelChain, type ModelSpec } from "../lib/llm.ts";

export type AIProvider = "groq" | "cerebras";

export const GROQ_DEFAULT_TURN_MODEL = "openai/gpt-oss-120b";
export const GROQ_DEFAULT_STT_MODEL = "whisper-large-v3-turbo";
export const MAX_DIALOGUE_ATTEMPTS = 2;
export const MAX_PROVIDER_CALLS_PER_GENERATION = 3;
const GROQ_API_BASE_URL = "https://api.groq.com/openai/v1";
const CEREBRAS_API_BASE_URL = "https://api.cerebras.ai/v1";

export interface ProviderConfiguration {
  primaryProvider: AIProvider;
  fallbackProviders: AIProvider[];
  groqApiKey: string | null;
  cerebrasApiKey: string | null;
  groqTurnModel: string;
  cerebrasTurnModel: string;
  groqSttModel: string;
}

export interface ProviderCallResult {
  outputText: string;
  provider: AIProvider;
  model: string;
  usage: UsageMetrics;
}

export interface StructuredProviderRequest {
  systemInstruction: string;
  userPrompt: string;
  schemaName: string;
  jsonSchema: unknown;
}

export class ProviderConfigurationError extends Error {
  readonly status = 500;

  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigurationError";
  }
}

export class ProviderRequestError extends Error {
  constructor(
    readonly provider: AIProvider,
    readonly status: number,
    message: string
  ) {
    super(`${providerDisplayName(provider)} request failed (${status}): ${message}`);
    this.name = "ProviderRequestError";
  }
}

export class ProviderFailoverError extends Error {
  readonly status: number;

  constructor(primaryError: unknown, fallbackError: unknown) {
    const primaryMessage = messageForError(primaryError);
    const fallbackMessage = messageForError(fallbackError);
    super(`Primary provider failed: ${primaryMessage}. Failover failed: ${fallbackMessage}`);
    this.name = "ProviderFailoverError";
    this.status = statusForError(fallbackError);
  }
}

export class StructuredOutputError extends Error {
  readonly status = 502;

  constructor() {
    super("The provider returned output that did not match the required response schema.");
    this.name = "StructuredOutputError";
  }
}

const PLACEHOLDER_API_KEY_RE =
  /^(?:your[_-]?|replace[_-]?|placeholder|changeme|todo|none|null|example|paste[_-]?|<[^>]+>)/i;

const rejectedCerebrasKeys = new Set<string>();

function normalizeOptionalApiKey(value: string | undefined): string | null {
  const trimmed = value?.trim() || "";
  if (!trimmed || PLACEHOLDER_API_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

export function readProviderConfiguration(
  env: Record<string, string | undefined> = process.env
): ProviderConfiguration {
  const groqApiKey = env.GROQ_API_KEY?.trim() || null;
  const cerebrasApiKey = normalizeOptionalApiKey(env.CEREBRAS_API_KEY);
  if (!groqApiKey) {
    throw new ProviderConfigurationError("Configure a free-tier GROQ_API_KEY to enable hosted dialogue.");
  }
  const primaryProvider: AIProvider = "groq";
  const fallbackProviders: AIProvider[] = cerebrasApiKey ? ["cerebras"] : [];

  return {
    primaryProvider,
    fallbackProviders,
    groqApiKey,
    cerebrasApiKey,
    groqTurnModel: env.GROQ_TURN_MODEL?.trim() || GROQ_DEFAULT_TURN_MODEL,
    cerebrasTurnModel: env.CEREBRAS_TURN_MODEL?.trim() || "gpt-oss-120b",
    groqSttModel: env.GROQ_STT_MODEL?.trim() || GROQ_DEFAULT_STT_MODEL,
  };
}

function statusForError(error: unknown): number {
  const candidate = error as { status?: unknown };
  const status = Number(candidate?.status);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502;
}

function messageForError(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown provider error";
}

function isFailoverStatus(error: unknown): boolean {
  return (
    error instanceof ProviderRequestError &&
    error.status >= 400 && error.status <= 599
  );
}

function parseValidatedOutput<T>(
  outputText: string,
  validate: (value: unknown) => { success: true; data: T } | { success: false }
): T | null {
  try {
    const cleaned = outputText
      .trim()
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const result = validate(JSON.parse(cleaned));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export async function generateStructuredWithRecovery<T>(params: {
  primaryProvider: AIProvider;
  fallbackProviders: AIProvider[];
  initialPrompt: string;
  validate: (value: unknown) => { success: true; data: T } | { success: false };
  callProvider: (provider: AIProvider, prompt: string) => Promise<ProviderCallResult>;
}): Promise<ProviderCallResult & { data: T; fallbackUsed: boolean }> {
  let calls = 0;
  let primaryError: unknown;
  let fallbackError: unknown;
  let malformedFallbackOutput = false;
  const providers = [
    params.primaryProvider,
    ...params.fallbackProviders.filter((provider) => provider !== params.primaryProvider),
  ];

  for (const [providerIndex, provider] of providers.entries()) {
    const attempts = providerIndex === 0 ? MAX_DIALOGUE_ATTEMPTS : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (calls >= MAX_PROVIDER_CALLS_PER_GENERATION) break;
      calls += 1;
      let result: ProviderCallResult;
      try {
        const retryPrompt = attempt === 0
          ? params.initialPrompt
          : `${params.initialPrompt}\n\nYour previous response did not match the required JSON schema. Return one corrected JSON object only.`;
        result = await params.callProvider(provider, retryPrompt);
      } catch (error) {
        if (!isFailoverStatus(error)) throw error;
        if (providerIndex === 0) primaryError = error;
        else fallbackError = error;
        break;
      }

      const data = parseValidatedOutput(result.outputText, params.validate);
      if (data !== null) {
        return { ...result, data, fallbackUsed: providerIndex > 0 };
      }
      if (providerIndex > 0 || attempt + 1 === attempts) {
        if (providerIndex === 0) throw new StructuredOutputError();
        malformedFallbackOutput = true;
        break;
      }
    }
  }

  if (malformedFallbackOutput) throw new StructuredOutputError();
  if (primaryError !== undefined) {
    throw new ProviderFailoverError(primaryError, fallbackError ?? primaryError);
  }
  throw new StructuredOutputError();
}

export async function generateWithModelRotation<T>(params: {
  kind: "turn" | "feedback";
  config: ProviderConfiguration;
  systemInstruction: string;
  initialPrompt: string;
  schemaName: string;
  jsonSchema: unknown;
  validate: (value: unknown) => { success: true; data: T } | { success: false };
  skipModels?: string[];
}): Promise<ProviderCallResult & { data: T; fallbackUsed: boolean; attemptedModels: string[] }> {
  const cerebrasEnabled = Boolean(
    params.config.cerebrasApiKey && !rejectedCerebrasKeys.has(params.config.cerebrasApiKey)
  );
  const chain: ModelSpec[] = getModelChain(params.kind, cerebrasEnabled)
    .filter((spec) => !params.skipModels?.includes(spec.model));
  if (chain.length === 0) {
    throw new ProviderRequestError("groq", 503, "All candidate models were already attempted.");
  }
  const attemptedModels: string[] = [];
  let lastError: unknown;
  let primaryRateLimitError: ProviderRequestError | null = null;
  let strictRetryUsed = false;
  for (const [index, spec] of chain.entries()) {
    attemptedModels.push(spec.model);
    const attempts = strictRetryUsed ? 1 : 2;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const prompt = attempt === 0 ? params.initialPrompt
        : `${params.initialPrompt}\n\nYour previous response was invalid. Return one strict JSON object matching the schema, with no other text.`;
      let result: ProviderCallResult;
      try {
        result = await callConfiguredProvider(spec.provider, params.config, {
          systemInstruction: params.systemInstruction,
          userPrompt: prompt,
          schemaName: params.schemaName,
          jsonSchema: params.jsonSchema,
        }, spec.model);
      } catch (error) {
        if (!isFailoverStatus(error)) throw error;
        console.warn("Model rotation failover", {
          provider: spec.provider,
          model: spec.model,
          status: error instanceof ProviderRequestError ? error.status : null,
        });
        if (spec.provider === "groq" && error instanceof ProviderRequestError && error.status === 429) {
          primaryRateLimitError = error;
        }
        if (
          spec.provider === "cerebras" &&
          error instanceof ProviderRequestError &&
          (error.status === 401 || error.status === 403) &&
          params.config.cerebrasApiKey
        ) {
          rejectedCerebrasKeys.add(params.config.cerebrasApiKey);
        }
        if (
          !(
            spec.provider !== "groq" &&
            error instanceof ProviderRequestError &&
            (error.status === 401 || error.status === 403) &&
            primaryRateLimitError !== null
          )
        ) {
          lastError = error;
        }
        break;
      }
      const data = parseValidatedOutput(result.outputText, params.validate);
      if (data !== null) {
        return {
          ...result,
          data,
          fallbackUsed: index > 0 || Boolean(params.skipModels?.length),
          attemptedModels,
        };
      }
      if (attempt === 0 && !strictRetryUsed) {
        strictRetryUsed = true;
        continue;
      }
      lastError = new StructuredOutputError();
      break;
    }
  }
  if (
    primaryRateLimitError !== null &&
    lastError instanceof ProviderRequestError &&
    lastError.provider !== "groq" &&
    (lastError.status === 401 || lastError.status === 403)
  ) {
    throw primaryRateLimitError;
  }
  if (lastError instanceof Error) throw lastError;
  throw new StructuredOutputError();
}

function providerErrorFromResponse(
  provider: AIProvider,
  status: number,
  payload: unknown
): ProviderRequestError {
  const body = payload as { error?: { message?: unknown }; message?: unknown } | null;
  const message =
    (typeof body?.error?.message === "string" && body.error.message) ||
    (typeof body?.message === "string" && body.message) ||
    "No error details were provided.";
  return new ProviderRequestError(provider, status, message);
}

export function toStrictGroqSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toStrictGroqSchema);
  if (!value || typeof value !== "object") return value;

  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(input)) {
    output[key] = toStrictGroqSchema(child);
  }
  if (output.type === "object") {
    output.additionalProperties = false;
    if (output.properties && typeof output.properties === "object") {
      output.required = Object.keys(output.properties as Record<string, unknown>);
    }
  }
  return output;
}

export async function callConfiguredProvider(
  provider: AIProvider,
  config: ProviderConfiguration,
  request: StructuredProviderRequest,
  modelOverride?: string
): Promise<ProviderCallResult> {
  const key = provider === "groq" ? config.groqApiKey : config.cerebrasApiKey;
  const model = modelOverride ?? (provider === "groq" ? config.groqTurnModel : config.cerebrasTurnModel);
  if (!key) throw new ProviderConfigurationError("Missing provider credentials.");
  let response: Response;
  try {
    const base = `${provider === "groq" ? GROQ_API_BASE_URL : CEREBRAS_API_BASE_URL}/chat/completions`;
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const body = {
          model,
          messages: [
            { role: "system", content: request.systemInstruction },
            { role: "user", content: request.userPrompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: request.schemaName,
              strict: true,
              schema: toStrictGroqSchema(request.jsonSchema),
            },
          },
          ...(provider === "cerebras"
            ? { max_tokens: 1400 }
            : model.startsWith("openai/gpt-oss")
              ? { max_completion_tokens: 1400, reasoning_effort: "low" }
              : { max_completion_tokens: 1400 }),
          temperature: 0.6,
      };
    response = await fetch(base, {
      method: "POST",
      signal: AbortSignal.timeout(25000),
      headers,
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new ProviderRequestError(
      provider,
      502,
      error instanceof Error ? error.message : `${providerDisplayName(provider)} network request failed.`
    );
  }

  const payload = (await response.json().catch(() => null)) as
    | {
        choices?: Array<{ message?: { content?: unknown } }>;
        candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
        error?: { message?: string };
      }
    | null;
  if (!response.ok) throw providerErrorFromResponse(provider, response.status, payload);

  const outputText = typeof payload?.choices?.[0]?.message?.content === "string"
      ? payload.choices[0].message.content
      : "";
  const usage = payload?.usage;
  return {
    outputText,
    provider,
    model,
    usage: extractUsageMetrics(
      {
        total_input_tokens: usage?.prompt_tokens ?? payload?.usageMetadata?.promptTokenCount,
        total_output_tokens: usage?.completion_tokens ?? payload?.usageMetadata?.candidatesTokenCount,
        total_tokens: usage?.total_tokens ?? payload?.usageMetadata?.totalTokenCount,
      },
      null
    ),
  };
}

export async function transcribeWithGroq(
  config: ProviderConfiguration,
  audio: { base64: string; mimeType: string; accentLocale?: "en-AU" | "en-IN" | "hi-IN" }
): Promise<string> {
  if (!config.groqApiKey) {
    throw new ProviderConfigurationError("GROQ_API_KEY is required for Groq transcription.");
  }

  const base64 = audio.base64.includes(",")
    ? audio.base64.slice(audio.base64.indexOf(",") + 1)
    : audio.base64;
  const extension = audio.mimeType.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/gi, "") || "webm";
  const form = new FormData();
  form.append(
    "file",
    new Blob([Buffer.from(base64, "base64")], { type: audio.mimeType }),
    `recording.${extension}`
  );
  form.append("model", config.groqSttModel);
  form.append("response_format", "json");
  if (audio.accentLocale === "en-AU" || audio.accentLocale === "en-IN") {
    form.append("language", "en");
  }
  form.append("prompt", "Margaret, Arthur, warm towel, shower, bath, bathroom, privacy, tea, knees");

  let response: Response;
  try {
    response = await fetch(`${GROQ_API_BASE_URL}/audio/transcriptions`, {
      method: "POST",
      signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${config.groqApiKey}` },
      body: form,
    });
  } catch (error) {
    throw new ProviderRequestError(
      "groq",
      502,
      error instanceof Error ? error.message : "The Groq transcription request failed."
    );
  }

  const payload = (await response.json().catch(() => null)) as
    | { text?: unknown; error?: { message?: string } }
    | null;
  if (!response.ok) throw providerErrorFromResponse("groq", response.status, payload);
  if (typeof payload?.text !== "string") {
    throw new ProviderRequestError("groq", 502, "Groq did not return a transcription.");
  }
  return payload.text.trim();
}

const MAX_WAV_CACHE_ENTRIES = 20;
const ALLOWED_WAV_CONTENT_TYPES = new Set([
  "",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "application/octet-stream",
]);
const wavCache = new Map<string, { audioBase64: string; audioMimeType: "audio/wav" }>();

function readWavCache(key: string): { audioBase64: string; audioMimeType: "audio/wav" } | null {
  const cached = wavCache.get(key);
  if (!cached) return null;
  wavCache.delete(key);
  wavCache.set(key, cached);
  return cached;
}

function writeWavCache(key: string, entry: { audioBase64: string; audioMimeType: "audio/wav" }): void {
  if (wavCache.has(key)) wavCache.delete(key);
  while (wavCache.size >= MAX_WAV_CACHE_ENTRIES) {
    const oldest = wavCache.keys().next().value;
    if (oldest === undefined) break;
    wavCache.delete(oldest);
  }
  wavCache.set(key, entry);
}

export async function synthesizeWithGroq(
  config: ProviderConfiguration,
  text: string,
  voice: string
): Promise<{ audioBase64: string | null; audioMimeType: string | null; fallbackReason: string | null }> {
  if (!config.groqApiKey || !text.trim() || text.length > 200) {
    return { audioBase64: null, audioMimeType: null, fallbackReason: "Voice request is unavailable." };
  }
  const cacheKey = `${voice}:${text}`;
  const cached = readWavCache(cacheKey);
  if (cached) {
    return { ...cached, fallbackReason: null };
  }
  try {
    const response = await fetch(`${GROQ_API_BASE_URL}/audio/speech`, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${config.groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "canopylabs/orpheus-v1-english", input: text, voice, response_format: "wav" }),
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      let providerMessage = "";
      try {
        providerMessage = String((JSON.parse(errorText) as { error?: { message?: string } }).error?.message ?? "");
      } catch {
        providerMessage = "";
      }
      const reason = providerMessage || errorText.slice(0, 300) || "No upstream error details.";
      console.error("Groq Orpheus TTS failed", { status: response.status, voice, reason });
      const fallbackReason = /requires terms acceptance/i.test(providerMessage)
        ? "Accept Groq Orpheus terms to enable Margaret's natural voice."
        : response.status === 429
          ? "Groq voice quota reached; the browser voice is active."
          : "Groq voice is unavailable; the browser voice is active.";
      return { audioBase64: null, audioMimeType: null, fallbackReason };
    }
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_WAV_CONTENT_TYPES.has(contentType)) {
      console.error("Groq Orpheus TTS returned unsupported content-type", {
        status: response.status,
        voice,
        contentType,
      });
      return { audioBase64: null, audioMimeType: null, fallbackReason: "Generated voice audio had an unsupported media type." };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
      console.error("Groq Orpheus TTS returned non-WAV payload", {
        status: response.status,
        voice,
        byteLength: bytes.length,
        contentType,
        header: bytes.subarray(0, 12).toString("ascii"),
      });
      return { audioBase64: null, audioMimeType: null, fallbackReason: "Generated voice audio was not a valid WAV file." };
    }
    if (bytes.length > 2_500_000) {
      console.error("Groq Orpheus TTS exceeded max WAV byte limit", {
        status: response.status,
        voice,
        byteLength: bytes.length,
      });
      return { audioBase64: null, audioMimeType: null, fallbackReason: "Generated voice audio exceeded the safe size limit." };
    }
    const entry = { audioBase64: bytes.toString("base64"), audioMimeType: "audio/wav" as const };
    writeWavCache(cacheKey, entry);
    return { ...entry, fallbackReason: null };
  } catch (error) {
    console.error("Groq Orpheus TTS request error", {
      voice,
      reason: error instanceof Error ? error.message : String(error),
    });
    return { audioBase64: null, audioMimeType: null, fallbackReason: "Groq voice is unavailable; the browser voice is active." };
  }
}

export function providerDisplayName(provider: AIProvider): string {
  return provider === "cerebras" ? "Cerebras" : "Groq";
}
