import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  generateStructuredWithRecovery,
  MAX_DIALOGUE_ATTEMPTS,
  ProviderConfigurationError,
  ProviderFailoverError,
  ProviderRequestError,
  readProviderConfiguration,
  StructuredOutputError,
  toGeminiSchema,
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
      GEMINI_API_KEY: "server-key",
      GROQ_API_KEY: "fallback-key",
      CEREBRAS_API_KEY: "second-fallback",
    });
    assert.equal(config.primaryProvider, "gemini");
    assert.deepEqual(config.fallbackProviders, ["groq", "cerebras"]);
    assert.equal(config.geminiTurnModel, "gemini-3.5-flash-lite");
    assert.equal(config.groqTurnModel, "openai/gpt-oss-120b");
    assert.equal(config.cerebrasTurnModel, "gpt-oss-120b");
  });

  it("rejects missing primary credentials and unsupported provider names", () => {
    assert.throws(
      () => readProviderConfiguration({}),
      ProviderConfigurationError
    );
    assert.throws(
      () => readProviderConfiguration({ PRIMARY_PROVIDER: "other" }),
      /PRIMARY_PROVIDER must be gemini, groq, or cerebras/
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

  it("converts JSON schema types to Gemini's uppercase names", () => {
    assert.deepEqual(toGeminiSchema({
      type: "object",
      properties: {
        facts: { type: "array", items: { type: "object", properties: { text: { type: "string" } } } },
      },
    }), {
      type: "OBJECT",
      properties: {
        facts: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: { text: { type: "STRING" } },
          },
        },
      },
    });
  });

  it("uses a free alternate provider after a 429", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "gemini",
      fallbackProviders: ["groq", "cerebras"],
      initialPrompt: "initial",
      validate,
      callProvider: async (provider, prompt) => {
        calls.push(`${provider}:${prompt}`);
        if (provider === "gemini") throw new ProviderRequestError("gemini", 429, "quota");
        return {
          outputText: validOutput,
          provider,
          model: "test-model",
          usage,
        };
      },
    });
    assert.deepEqual(calls, ["gemini:initial", "groq:initial"]);
    assert.equal(result.data.answer, "ok");
    assert.equal(result.fallbackUsed, true);
    assert.equal(calls.length, 2);
  });

  it("retries malformed primary output once with a schema correction", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "gemini",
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
        primaryProvider: "gemini",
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
      "gemini:initial",
      "gemini:initial\n\nYour previous response did not match the required JSON schema. Return one corrected JSON object only.",
    ]);
  });

  it("does not fail over for non-quota client errors", async () => {
    const calls: string[] = [];
    await assert.rejects(
      generateStructuredWithRecovery({
        primaryProvider: "gemini",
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
    assert.deepEqual(calls, ["gemini"]);
  });

  it("tries the next fallback after a fallback provider also returns 429", async () => {
    const calls: string[] = [];
    const result = await generateStructuredWithRecovery<{ answer: string }>({
      primaryProvider: "gemini",
      fallbackProviders: ["groq", "cerebras"],
      initialPrompt: "initial",
      validate,
      callProvider: async (provider) => {
        calls.push(provider);
        if (provider !== "cerebras") throw new ProviderRequestError(provider, 429, "quota");
        return { outputText: validOutput, provider, model: "test-model", usage };
      },
    });
    assert.deepEqual(calls, ["gemini", "groq", "cerebras"]);
    assert.equal(result.provider, "cerebras");
    assert.equal(result.fallbackUsed, true);
  });

  it("reports both provider failures without exposing credentials", async () => {
    await assert.rejects(
      generateStructuredWithRecovery({
        primaryProvider: "gemini",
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
});
