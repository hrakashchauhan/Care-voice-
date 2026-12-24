import {
  extractUsageMetrics,
  RawUsageLike,
  UsageMetrics,
} from "./prompts.ts";

export type AIProvider = "gemini" | "groq" | "cerebras";

export const GROQ_DEFAULT_TURN_MODEL = "openai/gpt-oss-120b";
export const GROQ_DEFAULT_STT_MODEL = "whisper-large-v3-turbo";
export const MAX_DIALOGUE_ATTEMPTS = 2;
export const MAX_PROVIDER_CALLS_PER_GENERATION = 3;
const GROQ_API_BASE_URL = "https://api.groq.com/openai/v1";
const CEREBRAS_API_BASE_URL = "https://api.cerebras.ai/v1";
const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export interface ProviderConfiguration {
  primaryProvider: AIProvider;
  fallbackProviders: AIProvider[];
  geminiApiKey: string | null;
  groqApiKey: string | null;
  cerebrasApiKey: string | null;
  geminiTurnModel: string;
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

export function readProviderConfiguration(
  env: Record<string, string | undefined> = process.env
): ProviderConfiguration {
  const geminiApiKey = env.GEMINI_API_KEY?.trim() || null;
  const groqApiKey = env.GROQ_API_KEY?.trim() || null;
  const cerebrasApiKey = env.CEREBRAS_API_KEY?.trim() || null;
  const availableProviders = ([
    ["gemini", geminiApiKey],
    ["groq", groqApiKey],
    ["cerebras", cerebrasApiKey],
  ] as const).filter((entry): entry is readonly [AIProvider, string] => Boolean(entry[1]));
  const requestedPrimary = env.PRIMARY_PROVIDER?.trim().toLowerCase();
  if (requestedPrimary && !["gemini", "groq", "cerebras"].includes(requestedPrimary)) {
    throw new ProviderConfigurationError("PRIMARY_PROVIDER must be gemini, groq, or cerebras.");
  }
  if (requestedPrimary && !availableProviders.some(([provider]) => provider === requestedPrimary)) {
    throw new ProviderConfigurationError(`${requestedPrimary.toUpperCase()}_API_KEY is required for PRIMARY_PROVIDER=${requestedPrimary}.`);
  }
  if (availableProviders.length === 0) {
    throw new ProviderConfigurationError("Configure an optional free-tier GEMINI_API_KEY, GROQ_API_KEY, or CEREBRAS_API_KEY to enable hosted dialogue.");
  }
  const primaryProvider = (requestedPrimary || availableProviders[0][0]) as AIProvider;
  const fallbackProviders = availableProviders
    .map(([provider]) => provider)
    .filter((provider) => provider !== primaryProvider);

  return {
    primaryProvider,
    fallbackProviders,
    geminiApiKey,
    groqApiKey,
    cerebrasApiKey,
    geminiTurnModel: env.GEMINI_TURN_MODEL?.trim() || "gemini-3.5-flash-lite",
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
    (error.status === 429 || error.status >= 500)
  );
}

function parseValidatedOutput<T>(
  outputText: string,
  validate: (value: unknown) => { success: true; data: T } | { success: false }
): T | null {
  try {
    const cleaned = outputText
      .trim()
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

export function toGeminiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toGeminiSchema);
  if (!value || typeof value !== "object") return value;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(input)) {
    if (key === "type" && typeof child === "string") {
      output[key] = child.toUpperCase();
    } else {
      output[key] = toGeminiSchema(child);
    }
  }
  return output;
}

export async function callConfiguredProvider(
  provider: AIProvider,
  config: ProviderConfiguration,
  request: StructuredProviderRequest
): Promise<ProviderCallResult> {
  const key = provider === "gemini"
    ? config.geminiApiKey
    : provider === "groq"
      ? config.groqApiKey
      : config.cerebrasApiKey;
  const model = provider === "gemini"
    ? config.geminiTurnModel
    : provider === "groq"
      ? config.groqTurnModel
      : config.cerebrasTurnModel;
  if (!key) throw new ProviderConfigurationError("Missing provider credentials.");
  let response: Response;
  try {
    const isGemini = provider === "gemini";
    const base = provider === "gemini"
      ? `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`
      : `${provider === "groq" ? GROQ_API_BASE_URL : CEREBRAS_API_BASE_URL}/chat/completions`;
    const headers: Record<string, string> = isGemini
      ? { "x-goog-api-key": key, "Content-Type": "application/json" }
      : { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const body = isGemini
      ? {
          systemInstruction: { parts: [{ text: request.systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: request.userPrompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: toGeminiSchema(request.jsonSchema),
            temperature: 0.6,
          },
        }
      : {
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
            : { max_completion_tokens: 1400, reasoning_effort: "low" }),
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

  const outputText = provider === "gemini"
    ? payload?.candidates?.[0]?.content?.parts?.find((part) => typeof part.text === "string")?.text as string | undefined ?? ""
    : typeof payload?.choices?.[0]?.message?.content === "string"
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
  audio: { base64: string; mimeType: string }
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

export function providerDisplayName(provider: AIProvider): string {
  return provider === "gemini" ? "Gemini" : provider === "cerebras" ? "Cerebras" : "Groq";
}
