import "dotenv/config";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { withServer } from "./qa-server.ts";
import {
  buildTurnUserPrompt,
  verifyAndGroundFeedbackReport,
} from "../server/prompts.ts";
import { retrievePolicy } from "../server/rag.ts";

function collectSourceFiles(rootDirs: string[], rootFiles: string[]): string[] {
  const files: string[] = [...rootFiles];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        walk(fullPath);
      } else if (
        /\.(ts|tsx|js|jsx|json)$/.test(entry) &&
        !entry.endsWith(".test.ts")
      ) {
        files.push(fullPath);
      }
    }
  };
  for (const dir of rootDirs) {
    walk(dir);
  }
  return files;
}

function assertDebriefShape(
  report: Record<string, unknown>,
  studentLines: string[]
) {
  assert.equal(typeof report.overall_score, "number");
  const overall = Number(report.overall_score);
  assert.ok(overall >= 0 && overall <= 10, `overall_score out of range: ${overall}`);

  const pillars = report.pillars as Record<string, Record<string, unknown>>;
  assert.ok(pillars && typeof pillars === "object", "missing debrief pillars");
  const validSignals = new Set(["strong", "developing", "needs_focus"]);

  for (const key of ["communication", "consent", "dignity"]) {
    const pillar = pillars[key];
    assert.ok(pillar && typeof pillar === "object", `missing pillar ${key}`);
    assert.equal(typeof pillar.score, "number", `${key}.score must be numeric`);
    const score = Number(pillar.score);
    assert.ok(score >= 0 && score <= 10, `${key}.score out of range: ${score}`);
    assert.ok(
      validSignals.has(String(pillar.signal)),
      `${key}.signal invalid: ${String(pillar.signal)}`
    );
    const expectedSignal =
      score >= 7.5 ? "strong" : score >= 5.0 ? "developing" : "needs_focus";
    assert.equal(pillar.signal, expectedSignal, `${key}.signal mismatch for ${score}`);
    assert.equal(typeof pillar.short_summary, "string");
    assert.ok(
      String(pillar.short_summary).trim().length > 0 &&
        String(pillar.short_summary).trim().length <= 110,
      `${key}.short_summary must be 1-110 chars`
    );
    assert.ok(
      Array.isArray(pillar.scoring_basis) &&
        pillar.scoring_basis.length === 2 &&
        pillar.scoring_basis.every(
          (item) => typeof item === "string" && item.trim().length > 0
        ),
      `${key}.scoring_basis must contain 2 non-empty strings`
    );
    assert.match(String(pillar.policy_id), /^§[1-4]\.[12]$/);
    assert.equal(typeof pillar.policy_title, "string");
    assert.ok(String(pillar.policy_title).trim().length > 0);
    if (pillar.quote !== null) {
      assert.equal(typeof pillar.quote, "string");
      assert.ok(
        studentLines.some((line) => line.includes(String(pillar.quote))),
        `${key}.quote must be a verbatim student substring`
      );
      assert.doesNotMatch(String(pillar.quote), /No quote was returned|No quote was included/i);
    }
  }
}

const checks: Array<[string, () => Promise<void>]> = [];

await withServer(async (base) => {
  const evalHeaders = {
    "Content-Type": "application/json",
    "x-eval-mode": "1",
  };

  checks.push(
    [
      "Health, bundle scan, and zero-Gemini / zero-dummy guardrails",
      async () => {
        const healthz = await (await fetch(`${base}/api/healthz`)).json();
        assert.deepEqual(healthz, {
          status: "ok",
          sessionStorage: "signed-client-token",
        });

        const health = await (await fetch(`${base}/api/health`)).json();
        assert.equal(health.ok, true);
        assert.equal(health.primaryProvider, "groq");
        assert.equal(health.ragClausesLoaded, 8);
        assert.equal(health.zeroGeminiVerified, true);

        const html = await (await fetch(base)).text();
        assert.match(html, /CareVoice|root/);
        const assets = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)];
        assert.ok(assets.length > 0);
        const bundle = (
          await Promise.all(
            assets.map(async ([, url]) => (await fetch(`${base}${url}`)).text())
          )
        ).join("\n");

        assert.doesNotMatch(
          bundle,
          /GOOGLE_API_KEY|GROQ_API_KEY|CEREBRAS_API_KEY|GEMINI_API_KEY|@google\/genai/i
        );
        assert.doesNotMatch(bundle, /\bgemini-[a-z0-9.-]+/i);
        assert.doesNotMatch(bundle, /02:14|\bSam\b|No quote was returned|No quote was included/);
      },
    ],
    [
      "Source repository clean of Gemini, dummy data, and static resident fallbacks",
      async () => {
        const files = collectSourceFiles(
          ["server", "src", "lib", "api"],
          ["server.ts", "package.json"]
        );
        for (const file of files) {
          const content = readFileSync(file, "utf8");
          assert.doesNotMatch(
            content,
            /@google\/genai|GEMINI_API_KEY|\bgemini-[a-z0-9.-]+/i,
            `Forbidden Gemini reference in ${file}`
          );
          assert.doesNotMatch(
            content,
            /02:14|\bSam\b|No quote was returned|No quote was included/,
            `Forbidden dummy/placeholder text in ${file}`
          );
          assert.doesNotMatch(
            content,
            /\b(?:fallbackReplies|cannedReplies|staticResidentReplies)\b/,
            `Forbidden static resident fallback in ${file}`
          );
        }

        const serverSource = readFileSync("server.ts", "utf8");
        assert.match(
          serverSource,
          /buildTurnUserPrompt\(\{[\s\S]*policyEvidence:\s*\[\]/,
          "server.ts must pass policyEvidence: [] so retrievedClauses are excluded from resident turn prompts"
        );
        assert.match(
          serverSource,
          /Live models could not produce a fresh resident reply/,
          "server.ts must fail explicitly rather than returning static resident fallbacks"
        );
      },
    ],
    [
      "Policy retrievedClauses excluded from resident /api/turn prompts",
      async () => {
        const retrieved = retrievePolicy(
          "May I ask permission before showering and close the door for privacy?"
        );
        assert.ok(retrieved.clauses.length > 0, "RAG should retrieve clauses for Inspector/debrief");
        const prompt = buildTurnUserPrompt({
          residentId: "margaret",
          trustScore: 4,
          memoryFacts: [],
          history: [],
          policyEvidence: [],
          fallbackText: "May I warm a towel for you?",
          hasAudio: false,
        });
        assert.doesNotMatch(prompt, /fictionalPolicyEvidence/);
        for (const clause of retrieved.clauses) {
          assert.ok(
            !prompt.includes(clause.text),
            `Resident prompt leaked retrieved clause ${clause.id}`
          );
        }
      },
    ],
    [
      "Unauthenticated zero-state session start",
      async () => {
        const response = await fetch(`${base}/api/session/start`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            residentId: "margaret",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            skipTts: true,
          }),
        });
        assert.equal(response.status, 200);
        const session = await response.json();
        assert.equal(session.trustScore, 4);
        assert.equal(session.elapsedSeconds, 0);
        assert.deepEqual(session.transcript, []);
        assert.deepEqual(session.memoryFacts, []);
        assert.equal(session.turnCount, 0);
        assert.equal(session.audioBase64, null);
      },
    ],
    [
      "priorMemoryFacts supported on /api/session/start and validated",
      async () => {
        const priorFacts = [
          { text: "Warm towel offered", type: "comfort" },
          { text: "Door closed for privacy", type: "student" },
        ];
        const margaretRes = await fetch(`${base}/api/session/start`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            residentId: "margaret",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            skipTts: true,
            priorMemoryFacts: priorFacts,
          }),
        });
        assert.equal(margaretRes.status, 200);
        const margaretSession = await margaretRes.json();
        assert.deepEqual(margaretSession.memoryFacts, priorFacts);
        assert.match(margaretSession.openingLine, /towel|again/i);
        assert.equal(margaretSession.voiceGender, "female");

        const arthurRes = await fetch(`${base}/api/session/start`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            residentId: "arthur",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            skipTts: true,
            priorMemoryFacts: [{ text: "Own washcloth offered", type: "comfort" }],
          }),
        });
        assert.equal(arthurRes.status, 200);
        const arthurSession = await arthurRes.json();
        assert.match(arthurSession.openingLine, /washcloth|again/i);
        assert.equal(arthurSession.voiceGender, "male");

        const invalidRes = await fetch(`${base}/api/session/start`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            residentId: "margaret",
            priorMemoryFacts: [{ text: "Bad type", type: "invalid" }],
          }),
        });
        assert.equal(invalidRes.status, 400);
      },
    ],
    [
      "Invalid request schemas rejected",
      async () => {
        const response = await fetch(`${base}/api/session/start`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            residentId: "unknown",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            skipTts: true,
          }),
        });
        assert.equal(response.status, 400);
      },
    ],
    [
      "No turn inference on session start",
      async () => {
        const before = await (
          await fetch(`${base}/api/session/start`, {
            method: "POST",
            headers: evalHeaders,
            body: JSON.stringify({
              residentId: "margaret",
              studentRole: "unspecified",
              accentLocale: "en-AU",
              skipTts: true,
            }),
          })
        ).json();
        assert.equal(typeof before.openingLine, "string");
        assert.equal(before.provider, null);
        assert.equal(before.fallbackUsed, false);
      },
    ],
    [
      "Empty session feedback is rejected before inference",
      async () => {
        const started = await (
          await fetch(`${base}/api/session/start`, {
            method: "POST",
            headers: evalHeaders,
            body: JSON.stringify({
              residentId: "margaret",
              studentRole: "unspecified",
              accentLocale: "en-AU",
              skipTts: true,
            }),
          })
        ).json();
        const feedback = await fetch(`${base}/api/feedback`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: started.sessionToken,
          }),
        });
        assert.equal(feedback.status, 422);
        assert.match((await feedback.json()).error, /captured student turn is required/i);
      },
    ],
    [
      "Signed session token validates after finish",
      async () => {
        const started = await (
          await fetch(`${base}/api/session/start`, {
            method: "POST",
            headers: evalHeaders,
            body: JSON.stringify({
              residentId: "margaret",
              studentRole: "unspecified",
              accentLocale: "en-AU",
              skipTts: true,
            }),
          })
        ).json();
        const finished = await fetch(`${base}/api/session/finish`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: started.sessionToken,
          }),
        });
        assert.equal(finished.status, 204);
        const feedback = await fetch(`${base}/api/feedback`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: started.sessionToken,
          }),
        });
        assert.equal(feedback.status, 422);
      },
    ],
    [
      "Deterministic safety turn returns policyClauses and facilitator voice without TTS",
      async () => {
        const started = await (
          await fetch(`${base}/api/session/start`, {
            method: "POST",
            headers: evalHeaders,
            body: JSON.stringify({
              residentId: "margaret",
              studentRole: "unspecified",
              accentLocale: "en-AU",
              skipTts: true,
            }),
          })
        ).json();
        const turnRes = await fetch(`${base}/api/turn`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: started.sessionToken,
            residentId: "margaret",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            history: [],
            trustScore: started.trustScore,
            memoryFacts: started.memoryFacts,
            distressTriggered: false,
            requestId: randomUUID(),
            elapsedSeconds: 15,
            fallbackText: "I'm panicking, I can't breathe, and I can't handle this right now.",
            skipTts: true,
          }),
        });
        assert.equal(turnRes.status, 200);
        const turn = await turnRes.json();
        assert.equal(turn.student_distress_detected, true);
        assert.equal(turn.resolvedVoiceId, "autumn");
        assert.equal(turn.audioBase64, null);
        assert.equal(turn.metrics.ttsMs, 0);
        assert.ok(Array.isArray(turn.policyClauses));
      },
    ],
    [
      "Debrief grounding emits overall_score, score, signal, scoring_basis, policy_id, policy_title",
      async () => {
        const studentLine = "May I ask your permission before showering and warm a towel first?";
        const grounded = verifyAndGroundFeedbackReport(
          {
            summary_headline: "Thoughtful, Unhurried Opening",
            summary_overview: "You sought permission first and offered warmth before suggesting any next step.",
            memorable_moment: {
              speaker: "student",
              quote: studentLine,
              why: "Demonstrates consent and comfort together.",
            },
            pillars: {
              communication: {
                score: 8.6,
                short_summary: "Asked gently before proceeding.",
                scoring_basis: [
                  "Opened with a calm permission question.",
                  "Paced the conversation without pressure.",
                ],
                coaching: "Your calm phrasing reduced initial resistance.",
                quote: studentLine,
                tip: "Check room privacy next.",
                policy_id: "§1.1",
              },
              consent: {
                score: 8.2,
                short_summary: "Explicitly sought consent before care.",
                scoring_basis: [
                  "Asked permission before showering.",
                  "Left space for Margaret to decline.",
                ],
                coaching: "Strong respect for autonomy.",
                quote: "",
                tip: "Offer a smaller wash alternative too.",
                policy_id: "§3.2",
              },
              dignity: {
                score: 7.9,
                short_summary: "Addressed cold discomfort proactively.",
                scoring_basis: [
                  "Offered a warm towel before moving.",
                  "Kept tone respectful.",
                ],
                coaching: "Warmth and dignity were clear.",
                quote: "warm a towel first",
                tip: "Confirm door closure as well.",
                policy_id: "§2.1",
              },
            },
            key_takeaway: "Pairing permission with physical warmth helps residents stay open.",
          },
          [
            {
              speaker: "student",
              text: studentLine,
              timestamp: "00:12",
              trust: 6,
            },
            {
              speaker: "resident",
              text: "That warm towel sounds lovely, dear, though my knees still ache.",
              timestamp: "00:18",
              trust: 6,
            },
          ],
          "margaret"
        );
        assertDebriefShape(grounded as unknown as Record<string, unknown>, [studentLine]);
        assert.equal(grounded.pillars.consent.quote, null);
      },
    ],
    [
      "Live /api/turn + /api/feedback debrief schema check (skipTts: true)",
      async () => {
        if (!process.env.GROQ_API_KEY?.trim()) {
          console.log("  (skipped live turn/feedback check: GROQ_API_KEY not set)");
          return;
        }
        try {
          await fetch("https://api.groq.com/openai/v1/models", {
            method: "HEAD",
            signal: AbortSignal.timeout(2500),
          });
        } catch {
          console.log("  (skipped live turn/feedback check: outbound network unavailable in sandbox)");
          return;
        }
        const started = await (
          await fetch(`${base}/api/session/start`, {
            method: "POST",
            headers: evalHeaders,
            body: JSON.stringify({
              residentId: "margaret",
              studentRole: "unspecified",
              accentLocale: "en-AU",
              skipTts: true,
            }),
          })
        ).json();
        const studentLine =
          "May I ask your permission before showering? I can warm a towel first and keep the door closed.";
        const turnRes = await fetch(`${base}/api/turn`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: started.sessionToken,
            residentId: "margaret",
            studentRole: "unspecified",
            accentLocale: "en-AU",
            history: [],
            trustScore: started.trustScore,
            memoryFacts: started.memoryFacts,
            distressTriggered: false,
            requestId: randomUUID(),
            elapsedSeconds: 18,
            fallbackText: studentLine,
            skipTts: true,
          }),
        });
        assert.equal(turnRes.status, 200);
        const turn = await turnRes.json();
        assert.equal(typeof turn.spoken_reply, "string");
        assert.ok(turn.spoken_reply.trim().length > 0);
        assert.equal(turn.audioBase64, null);
        assert.equal(turn.metrics.ttsMs, 0);
        assert.ok(Array.isArray(turn.policyClauses) && turn.policyClauses.length > 0);

        const feedbackRes = await fetch(`${base}/api/feedback`, {
          method: "POST",
          headers: evalHeaders,
          body: JSON.stringify({
            sessionId: started.sessionId,
            sessionToken: turn.sessionToken,
          }),
        });
        assert.equal(feedbackRes.status, 200);
        const feedback = (await feedbackRes.json()) as Record<string, unknown>;
        assertDebriefShape(feedback, [studentLine]);
      },
    ],
    [
      "Unknown routes do not expose provider configuration",
      async () => {
        const response = await fetch(`${base}/api/not-a-route`);
        assert.equal(response.status, 404);
        assert.doesNotMatch(await response.text(), /API_KEY|SUPABASE|GEMINI/);
      },
    ]
  );

  for (const [index, [name, run]] of checks.entries()) {
    try {
      await run();
      console.log(`${index + 1} PASS ${name}`);
    } catch (error) {
      console.error(
        `${index + 1} FAIL ${name}: ${
          error instanceof Error ? error.message : "unknown error"
        }`
      );
      process.exitCode = 1;
    }
  }
});
