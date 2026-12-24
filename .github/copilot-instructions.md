# CareVoice engineering rules

These rules apply to every Copilot session, Plan agent, and subagent. Treat them as acceptance criteria, not suggestions. Inspect the relevant code and preserve unrelated work.

## Standard workflow

Use four stages for substantive work: **Scout** (read-only evidence and constraints) → **Plan** (scope, approach, risks, acceptance checks) → **Builder** (small, focused implementation) → **Auditor** (tests, security, and browser QA as relevant). Keep simple tasks proportionate, but always verify the requested behavior. Report evidence, commands, and any remaining limitation.

## Non-negotiable product constraints

- **Free stack only.** Do not require paid APIs, paid hosting, or a credit card. Never use the retired GitHub Models inference API (retired July 2026), Firebase Auth, or a paid vector database. Use optional free-tier Gemini (`gemini-3.5-flash-lite`) with free-tier Groq/Cerebras fallback; prefer Kokoro-82M v1.0 ONNX via `kokoro-js` q8, Web Speech API, and local BM25 or `all-MiniLM-L6-v2`. Free quotas and model availability can change; keep typed/local fallbacks and never silently switch to paid service.
- **Fictional data and ephemeral state.** Do not add login or databases. Do not seed transcripts, identities, or contacts. Each practice starts at `00:00`, with an empty transcript and trust `4/10` at `L2 Hesitant`; session state is process-local and disappears on restart. Do not persist raw audio, student names, or contact details. Show this exact notice: `Fictional Training Simulation • No Real Data`.
- **Server-side secrets only.** Read `GEMINI_API_KEY`, `GROQ_API_KEY`, and `CEREBRAS_API_KEY` only from server-side `process.env.*`. Never put keys in client code, Vite-exposed variables, browser storage, logs, responses, or committed files. Keep provider calls behind server endpoints.
- **One structured inference per turn.** One Zod-validated JSON response must contain tone assessment, `trust_delta`, memory facts, both layers of student-distress detection, and Margaret's reply. Do not add separate LLM calls for these fields. Bound recovery to one retry and automatic failover on HTTP 429/5xx to an available free-tier provider; avoid unbounded retries. Session start is deterministic; feedback is a separate post-session call. Keep speech transcription separate only when voice input requires it.
- **Student distress means the student.** Set `student_distress_detected === true` only for genuine student distress, panic, or overwhelm, using both the deterministic safety check and model assessment. Margaret being upset, defensive, or refusing a shower is resident behavior and must never trigger student distress. Do not infer student distress from a resident's words or emotion.
- **Viewport discipline.** Desktop View 2 must retain `h-[100dvh] overflow-hidden` and keep the Microphone Dock fully visible at `1366x768`. At `390x844`, the Transcript/Inspector bottom sheet must use `max-h-[78dvh]`. Verify both viewport sizes after relevant UI changes; prevent clipping and preserve usable scrolling.

## Implementation and review

- Follow existing TypeScript, React, Express, Zod, and Tailwind patterns. Validate request/response boundaries, surface errors, and avoid unrelated refactors.
- Never open, print, or copy `.env` or other secret-bearing files. Use only sanitized examples such as `.env.example`; do not expose values in test output.
- Run focused tests first, then relevant `npm run lint` and `npm run build`. For layout or interaction changes, run the available Playwright/browser QA at the required viewport sizes.
- The Auditor reports pass/fail against the request, cites relevant files, and calls out unverified requirements. Never claim zero mistakes or tests that were not run.
