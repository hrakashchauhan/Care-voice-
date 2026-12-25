import { extractUsageMetrics, type UsageMetrics } from "../server/prompts.ts";

export type ModelSpec = {
  provider: "groq" | "cerebras";
  model: string;
  reasoningEffort?: "low";
};

export const TURN_MODELS: ModelSpec[] = [
  { provider: "groq", model: "openai/gpt-oss-20b", reasoningEffort: "low" },
  { provider: "groq", model: "openai/gpt-oss-120b", reasoningEffort: "low" },
  { provider: "groq", model: "qwen/qwen3.8-27b" },
];

export const FEEDBACK_MODELS: ModelSpec[] = [
  { provider: "groq", model: "openai/gpt-oss-120b", reasoningEffort: "low" },
];

export function getModelChain(kind: "turn" | "feedback", cerebrasConfigured: boolean): ModelSpec[] {
  const chain = [...(kind === "turn" ? TURN_MODELS : FEEDBACK_MODELS)];
  if (cerebrasConfigured) chain.push({ provider: "cerebras", model: "gpt-oss-120b" });
  return chain;
}

export function cleanModelJson(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

export async function callModel(
  spec: ModelSpec,
  prompt: { system: string; user: string; schemaName: string; schema: unknown },
  keys: { groq: string; cerebras?: string }
): Promise<{ outputText: string; provider: string; model: string; usage: UsageMetrics }> {
  const groq = spec.provider === "groq";
  const key = groq ? keys.groq : keys.cerebras;
  if (!key) throw Object.assign(new Error("Provider is not configured"), { status: 503 });
  const base = groq ? "https://api.groq.com/openai/v1" : "https://api.cerebras.ai/v1";
  const reasoning = spec.reasoningEffort ?? (groq && spec.model.startsWith("openai/gpt-oss") ? "low" : undefined);
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal: AbortSignal.timeout(25000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: spec.model,
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: prompt.schemaName, strict: true, schema: prompt.schema },
      },
      ...(groq
        ? { max_completion_tokens: 1200, ...(reasoning ? { reasoning_effort: reasoning } : {}) }
        : { max_tokens: 1200 }),
    }),
  });
  const payload = await response.json().catch(() => ({})) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  if (!response.ok) {
    throw Object.assign(new Error("Model request failed"), {
      status: response.status,
      retryAfter: response.headers.get("retry-after"),
    });
  }
  return {
    outputText: cleanModelJson(payload.choices?.[0]?.message?.content ?? ""),
    provider: spec.provider,
    model: spec.model,
    usage: extractUsageMetrics(
      {
        total_input_tokens: payload.usage?.prompt_tokens,
        total_output_tokens: payload.usage?.completion_tokens,
        total_tokens: payload.usage?.total_tokens,
      },
      null
    ),
  };
}
