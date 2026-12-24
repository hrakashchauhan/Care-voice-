import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  generateStructuredWithRecovery,
  generateWithModelRotation,
  MAX_DIALOGUE_ATTEMPTS,
  ProviderConfigurationError,
  ProviderFailoverError,
  ProviderRequestError,
  readProviderConfiguration,
  StructuredOutputError,
  synthesizeWithGroq,
  toStrictGroqSchema,
} from "./aiProviders.ts";

const usage = {
  inputTokens: 2,
  outputTokens: 3,
  totalTokens: 5,
  estimatedCostUsd: 0,
};
const validOutput = JSON.stringify({ answer: "ok" });
const validate = (value: unknown) =>
  value && typeof value === "object" && (value as { answer?: unknown }).answer === "ok"
    ? { success: true as const, data: value as { answer: string } }
    : { success: false as const };

describe("CareVoice provider configuration and recovery", () => {
  it("defaults to the first configured free provider and orders keyed fallbacks", () => {
    const config = readProviderConfiguration({
      GROQ_API_KEY: "fallback-key",
      CEREBRAS_API_KEY: "second-fallback",
    });
    assert.equal(config.primaryProvider, "groq");
    assert.deepEqual(config.fallbackProviders, ["cerebras"]);
    assert.equal(config.groqTurnModel, "openai/gpt-oss-120b");
    assert.equal(config.cerebrasTurnModel, "gpt-oss-120b");
  });

  it("rejects missing primary credentials", () => {
    assert.throws(
      () => readProviderConfiguration({}),
      ProviderConfigurationError
    );
    assert.throws(
      () => readProviderConfiguration({ CEREBRAS_API_KEY: "fallback-only" }),
      ProviderConfigurationError
    );
    assert.equal(
      readProviderConfiguration({
        PRIMARY_PROVIDER: "groq",
        GROQ_API_KEY: "groq-key",
      }).fallbackProviders.length,
      0
    );
  });

  it("makes nested Groq JSON schemas strict and closed", () => {
    assert.deepEqual(
      toStrictGroqSchema({
        type: "object",
        properties: {
          reply: { type: "string" },
          facts: {
            type: "array",
            items: {
              type: "object",
              properties: { text: { type: "string" } },
            },
          },
        },
      }),
      {
        type: "object",
        properties: {
          reply: { type: "string" },
          facts: {
            type: "array",
            items: {
              type: "object",
              properties: { text: { type: "string" } },
              additionalProperties: false,
              required: ["text"],
            },
          },
        },
        additionalProperties: false,
        required: ["reply", "facts"],
      }
    );
  });


  it("uses a free alternate provider after a 429", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "groq",
      fallbackProviders: ["groq", "cerebras"],
      initialPrompt: "initial",
      validate,
      callProvider: async (provider, prompt) => {
        calls.push(`${provider}:${prompt}`);
        if (provider === "groq") throw new ProviderRequestError("groq", 429, "quota");
        return {
          outputText: validOutput,
          provider,
          model: "test-model",
          usage,
        };
      },
    });
    assert.deepEqual(calls, ["groq:initial", "cerebras:initial"]);
    assert.equal(result.data.answer, "ok");
    assert.equal(result.fallbackUsed, true);
    assert.equal(calls.length, 2);
  });

  it("retries malformed primary output once with a schema correction", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "groq",
      fallbackProviders: ["groq"],
      initialPrompt: "initial",
      validate,
      callProvider: async (provider, prompt) => {
        calls.push(`${provider}:${prompt}`);
        return { outputText: calls.length === 1 ? "{}" : validOutput, provider, model: "test-model", usage };
      },
    });
    assert.equal(result.data.answer, "ok");
    assert.equal(result.fallbackUsed, false);
    assert.equal(calls.length, MAX_DIALOGUE_ATTEMPTS);
    assert.match(calls[1], /did not match the required JSON schema/);
  });

  it("fails explicitly after two malformed primary outputs", async () => {
    const calls: string[] = [];
    await assert.rejects(
      generateStructuredWithRecovery({
        primaryProvider: "groq",
        fallbackProviders: ["groq"],
        initialPrompt: "initial",
        validate,
        callProvider: async (provider, prompt) => {
          calls.push(`${provider}:${prompt}`);
          return {
            outputText: "{}",
            provider,
            model: "test-model",
            usage,
          };
        },
      }),
      StructuredOutputError
    );
    assert.deepEqual(calls, [
      "groq:initial",
      "groq:initial\n\nYour previous response did not match the required JSON schema. Return one corrected JSON object only.",
    ]);
  });

  it("does not fail over for non-quota client errors", async () => {
    const calls: string[] = [];
    await assert.rejects(
      generateStructuredWithRecovery({
        primaryProvider: "groq",
        fallbackProviders: ["groq"],
        initialPrompt: "initial",
        validate,
        callProvider: async (provider) => {
          calls.push(provider);
          throw new ProviderRequestError(provider, 401, "invalid key");
        },
      }),
      /invalid key/
    );
    assert.deepEqual(calls, ["groq"]);
  });

  it("tries the next fallback after a fallback provider also returns 429", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "groq",
      fallbackProviders: ["groq", "cerebras"],
      initialPrompt: "initial",
      validate,
      callProvider: async (provider) => {
        calls.push(provider);
        if (provider !== "cerebras") throw new ProviderRequestError(provider, 429, "quota");
        return { outputText: validOutput, provider, model: "test-model", usage };
      },
    });
    assert.deepEqual(calls, ["groq", "cerebras"]);
    assert.equal(result.provider, "cerebras");
    assert.equal(result.fallbackUsed, true);
  });

  it("reports both provider failures without exposing credentials", async () => {
    await assert.rejects(
      generateStructuredWithRecovery({
        primaryProvider: "groq",
        fallbackProviders: ["groq"],
        initialPrompt: "initial",
        validate,
        callProvider: async (provider) => {
          throw new ProviderRequestError(provider, 503, "unavailable");
        },
      }),
      ProviderFailoverError
    );
  });

  it("rotates Groq model buckets on 429 without consuming the JSON retry", async () => {
    const originalFetch = globalThis.fetch;
    const models: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      return new Response(JSON.stringify(body.model.startsWith("qwen/")
        ? { error: { message: "quota" } }
        : { choices: [{ message: { content: '```json\n{"answer":"ok"}\n```' } }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }),
      { status: body.model.startsWith("qwen/") ? 429 : 200, headers: { "Content-Type": "application/json" } });
    };
    try {
      const result = await generateWithModelRotation<{ answer: string }>({
        kind: "turn",
        config: readProviderConfiguration({ GROQ_API_KEY: "test-key" }),
        systemInstruction: "Static instruction",
        initialPrompt: "Fictional learner turn",
        schemaName: "test",
        jsonSchema: { type: "object", properties: { answer: { type: "string" } } },
        validate,
      });
      assert.deepEqual(models, ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"]);
      assert.equal(result.fallbackUsed, true);
      assert.equal(result.data.answer, "ok");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("reports Orpheus terms acceptance without exposing provider details", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: "The model requires terms acceptance. Internal request detail." } }), { status: 400 });
    try {
      const result = await synthesizeWithGroq(readProviderConfiguration({ GROQ_API_KEY: "test-key" }), "Good morning, dear.", "diana");
      assert.equal(result.audioBase64, null);
      assert.equal(result.fallbackReason, "Accept Groq Orpheus terms to enable Margaret's natural voice.");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
