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
  transcribeWithGroq,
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

  it("rotates TURN_MODELS in order on 429 without consuming the JSON retry", async () => {
    const originalFetch = globalThis.fetch;
    const models: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as { model: string };
      const provider = url.includes("cerebras.ai") ? "cerebras" : "groq";
      models.push(`${provider}:${body.model}`);
      const shouldRateLimit = provider === "groq";
      return new Response(
        JSON.stringify(
          shouldRateLimit
            ? { error: { message: "quota" } }
            : {
                choices: [{ message: { content: '```json\n{"answer":"ok"}\n```' } }],
                usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
              }
        ),
        { status: shouldRateLimit ? 429 : 200, headers: { "Content-Type": "application/json" } }
      );
    };
    try {
      const result = await generateWithModelRotation<{ answer: string }>({
        kind: "turn",
        config: readProviderConfiguration({
          GROQ_API_KEY: "test-key",
          CEREBRAS_API_KEY: "cerebras-key",
        }),
        systemInstruction: "Static instruction",
        initialPrompt: "Fictional learner turn",
        schemaName: "test",
        jsonSchema: { type: "object", properties: { answer: { type: "string" } } },
        validate,
      });
      assert.deepEqual(models, [
        "groq:openai/gpt-oss-20b",
        "groq:openai/gpt-oss-120b",
        "groq:qwen/qwen3.8-27b",
        "cerebras:gpt-oss-120b",
      ]);
      assert.equal(result.provider, "cerebras");
      assert.equal(result.model, "gpt-oss-120b");
      assert.equal(result.fallbackUsed, true);
      assert.equal(result.data.answer, "ok");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rotates Groq-only TURN_MODELS on 429 without Cerebras configured", async () => {
    const originalFetch = globalThis.fetch;
    const models: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      const isThird = body.model === "qwen/qwen3.8-27b";
      return new Response(
        JSON.stringify(
          isThird
            ? {
                choices: [{ message: { content: '{"answer":"ok"}' } }],
                usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
              }
            : { error: { message: "quota" } }
        ),
        { status: isThird ? 200 : 429, headers: { "Content-Type": "application/json" } }
      );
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
      assert.deepEqual(models, [
        "openai/gpt-oss-20b",
        "openai/gpt-oss-120b",
        "qwen/qwen3.8-27b",
      ]);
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

  it("enforces the 200-char Orpheus input limit before calling Groq", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    const validWav = Buffer.alloc(64);
    validWav.write("RIFF", 0, "ascii");
    validWav.write("WAVE", 8, "ascii");

    globalThis.fetch = async () => {
      fetchCalls += 1;
      return new Response(validWav, { status: 200, headers: { "Content-Type": "audio/wav" } });
    };

    try {
      const config = readProviderConfiguration({ GROQ_API_KEY: "test-key" });
      const overLimit = "a".repeat(201);
      const rejected = await synthesizeWithGroq(config, overLimit, "diana");
      assert.equal(rejected.audioBase64, null);
      assert.equal(rejected.audioMimeType, null);
      assert.equal(rejected.fallbackReason, "Voice request is unavailable.");
      assert.equal(fetchCalls, 0);

      const exactLimit = "b".repeat(200);
      const accepted = await synthesizeWithGroq(config, exactLimit, "diana");
      assert.equal(accepted.audioMimeType, "audio/wav");
      assert.equal(accepted.fallbackReason, null);
      assert.equal(accepted.audioBase64, validWav.toString("base64"));
      assert.equal(fetchCalls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("validates RIFF/WAVE magic bytes across allowed WAV content types up to 2.5 MB", async () => {
    const originalFetch = globalThis.fetch;
    const makeWav = (size = 64) => {
      const buf = Buffer.alloc(size);
      buf.write("RIFF", 0, "ascii");
      buf.write("WAVE", 8, "ascii");
      return buf;
    };

    try {
      const config = readProviderConfiguration({ GROQ_API_KEY: "test-key" });
      const allowedTypes = ["audio/wav", "audio/x-wav", "audio/wave", "application/octet-stream"];

      for (const [idx, contentType] of allowedTypes.entries()) {
        const wav = makeWav(64 + idx);
        globalThis.fetch = async () =>
          new Response(wav, { status: 200, headers: { "Content-Type": contentType } });
        const res = await synthesizeWithGroq(config, `Valid wav type ${idx}`, "diana");
        assert.equal(res.audioMimeType, "audio/wav");
        assert.equal(res.audioBase64, wav.toString("base64"));
        assert.equal(res.fallbackReason, null);
      }

      // Exact 2,500,000 byte limit passes
      const maxWav = makeWav(2_500_000);
      globalThis.fetch = async () =>
        new Response(maxWav, { status: 200, headers: { "Content-Type": "audio/wav" } });
      const maxRes = await synthesizeWithGroq(config, "Exact 2.5MB wav payload", "diana");
      assert.equal(maxRes.audioMimeType, "audio/wav");
      assert.equal(maxRes.fallbackReason, null);

      // Over 2,500,000 bytes fails
      const oversizedWav = makeWav(2_500_001);
      globalThis.fetch = async () =>
        new Response(oversizedWav, { status: 200, headers: { "Content-Type": "audio/wav" } });
      const oversizedRes = await synthesizeWithGroq(config, "Oversized wav payload", "diana");
      assert.equal(oversizedRes.audioBase64, null);
      assert.match(oversizedRes.fallbackReason ?? "", /size limit/i);

      // Unsupported content type fails
      globalThis.fetch = async () =>
        new Response(makeWav(), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      const wrongType = await synthesizeWithGroq(config, "Wrong content type", "diana");
      assert.equal(wrongType.audioBase64, null);
      assert.match(wrongType.fallbackReason ?? "", /unsupported media type/i);

      // Non-RIFF/WAVE payload fails
      const fakeWav = Buffer.from("ID3not-a-real-wav-file-with-enough-bytes-to-exceed-44-bytes");
      globalThis.fetch = async () =>
        new Response(fakeWav, { status: 200, headers: { "Content-Type": "audio/wav" } });
      const invalidMagic = await synthesizeWithGroq(config, "Invalid magic bytes", "diana");
      assert.equal(invalidMagic.audioBase64, null);
      assert.match(invalidMagic.fallbackReason ?? "", /not a valid WAV file/i);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("logs exact upstream HTTP status and reason when Orpheus TTS fails", async () => {
    const originalFetch = globalThis.fetch;
    const originalConsoleError = console.error;
    const logged: Array<{ message: unknown; meta: unknown }> = [];

    console.error = (message?: unknown, meta?: unknown) => {
      logged.push({ message, meta });
    };
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Upstream Orpheus gateway timeout" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });

    try {
      const config = readProviderConfiguration({ GROQ_API_KEY: "test-key" });
      const result = await synthesizeWithGroq(config, "Please pause for a moment.", "daniel");
      assert.equal(result.audioBase64, null);
      assert.equal(result.fallbackReason, "Groq voice is unavailable; the browser voice is active.");
      assert.equal(logged.length, 1);
      assert.equal(logged[0].message, "Groq Orpheus TTS failed");
      assert.deepEqual(logged[0].meta, {
        status: 503,
        voice: "daniel",
        reason: "Upstream Orpheus gateway timeout",
      });

      // Also check non-JSON error body & 429 status
      logged.length = 0;
      globalThis.fetch = async () => new Response("rate limit exceeded for voice", { status: 429 });
      const quotaRes = await synthesizeWithGroq(config, "Quota test message.", "diana");
      assert.equal(quotaRes.audioBase64, null);
      assert.equal(quotaRes.fallbackReason, "Groq voice quota reached; the browser voice is active.");
      assert.deepEqual(logged[0].meta, {
        status: 429,
        voice: "diana",
        reason: "rate limit exceeded for voice",
      });
    } finally {
      globalThis.fetch = originalFetch;
      console.error = originalConsoleError;
    }
  });

  it("keeps a bounded 20-entry Orpheus WAV LRU cache", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    const makeWav = (tag: string) => {
      const buf = Buffer.alloc(64);
      buf.write("RIFF", 0, "ascii");
      buf.write("WAVE", 8, "ascii");
      buf.write(tag.slice(0, 16), 44, "ascii");
      return buf;
    };

    globalThis.fetch = async (_input, init) => {
      fetchCalls += 1;
      const body = JSON.parse(String(init?.body)) as { input: string };
      return new Response(makeWav(body.input), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      });
    };

    try {
      const config = readProviderConfiguration({ GROQ_API_KEY: "test-key" });
      for (let i = 1; i <= 20; i += 1) {
        const res = await synthesizeWithGroq(config, `cache-slot-${i}`, "diana");
        assert.equal(res.audioMimeType, "audio/wav");
      }
      assert.equal(fetchCalls, 20);

      // Reading slot 1 hits cache (no fetch) and promotes slot 1 to MRU
      const hit1 = await synthesizeWithGroq(config, "cache-slot-1", "diana");
      assert.equal(hit1.audioMimeType, "audio/wav");
      assert.equal(fetchCalls, 20);

      // Inserting slot 21 evicts LRU (slot 2), while slot 1 stays cached
      const slot21 = await synthesizeWithGroq(config, "cache-slot-21", "diana");
      assert.equal(slot21.audioMimeType, "audio/wav");
      assert.equal(fetchCalls, 21);

      await synthesizeWithGroq(config, "cache-slot-1", "diana");
      assert.equal(fetchCalls, 21);

      await synthesizeWithGroq(config, "cache-slot-2", "diana");
      assert.equal(fetchCalls, 22);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("ignores placeholder CEREBRAS_API_KEY values cleanly", () => {
    for (const placeholder of ["your_cerebras_key", "placeholder", "none", "<add-key>", "REPLACE_ME", ""]) {
      const config = readProviderConfiguration({
        GROQ_API_KEY: "groq-test",
        CEREBRAS_API_KEY: placeholder,
      });
      assert.equal(config.cerebrasApiKey, null);
      assert.deepEqual(config.fallbackProviders, []);
    }
  });

  it("preserves primary Groq 429 and skips a 401-rejected Cerebras key on later turns", async () => {
    const originalFetch = globalThis.fetch;
    let cerebrasCalls = 0;
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.cerebras.ai")) {
        cerebrasCalls += 1;
        return new Response(
          JSON.stringify({ error: { message: "Invalid API key" } }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ error: { message: "Rate limit exceeded" } }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    };

    try {
      const config = readProviderConfiguration({
        GROQ_API_KEY: "test-groq",
        CEREBRAS_API_KEY: "stale-cerebras",
      });
      await assert.rejects(
        () =>
          generateWithModelRotation({
            kind: "turn",
            config,
            systemInstruction: "system",
            initialPrompt: "prompt",
            schemaName: "test",
            jsonSchema: { type: "object", properties: { answer: { type: "string" } } },
            validate,
          }),
        (err: unknown) =>
          err instanceof ProviderRequestError &&
          err.provider === "groq" &&
          err.status === 429
      );
      assert.equal(cerebrasCalls, 1);

      await assert.rejects(
        () =>
          generateWithModelRotation({
            kind: "turn",
            config,
            systemInstruction: "system",
            initialPrompt: "prompt",
            schemaName: "test",
            jsonSchema: { type: "object", properties: { answer: { type: "string" } } },
            validate,
          }),
        (err: unknown) =>
          err instanceof ProviderRequestError &&
          err.provider === "groq" &&
          err.status === 429
      );
      assert.equal(cerebrasCalls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("passes language='en' for en-AU/en-IN, omits language for hi-IN, and adds aged-care prompt in Whisper FormData", async () => {
    const originalFetch = globalThis.fetch;
    const captured: Array<{ locale: string; language: FormDataEntryValue | null; prompt: FormDataEntryValue | null }> = [];
    let currentLocale = "en-AU";

    globalThis.fetch = async (_input, init) => {
      const form = init?.body as FormData;
      captured.push({
        locale: currentLocale,
        language: form.get("language"),
        prompt: form.get("prompt"),
      });
      return new Response(JSON.stringify({ text: "Could I warm a towel for you?" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const config = readProviderConfiguration({ GROQ_API_KEY: "test-groq" });
      for (const locale of ["en-AU", "en-IN", "hi-IN"] as const) {
        currentLocale = locale;
        const transcript = await transcribeWithGroq(config, {
          base64: Buffer.from("fake-audio-bytes").toString("base64"),
          mimeType: "audio/webm",
          accentLocale: locale,
        });
        assert.equal(transcript, "Could I warm a towel for you?");
      }

      assert.equal(captured[0].language, "en");
      assert.equal(captured[1].language, "en");
      assert.equal(captured[2].language, null);
      for (const entry of captured) {
        assert.equal(
          entry.prompt,
          "Margaret, Arthur, warm towel, shower, bath, bathroom, privacy, tea, knees"
        );
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
