# CareVoice — Speaking with Margaret

**Live HTTPS URL:** [https://care-voice-nine.vercel.app/](https://care-voice-nine.vercel.app/)
**GitHub Repository:** [https://github.com/hrakashchauhan/Care-voice-](https://github.com/hrakashchauhan/Care-voice-)
**Training data:** Fictional Training Simulation • No Real Data

CareVoice is a zero-login aged-care communication practice prototype. Students can speak or type with Margaret, an 82-year-old fictional resident with mild memory loss who is reluctant to shower. The simulation adapts to communication, consent, and dignity, pauses calmly for genuine student distress, and ends with a `0–10` rubric-grounded debrief backed by clickable policy clauses and verbatim transcript quotes.

## Architecture

```text
Mic + MediaRecorder (Whisper) / Web Speech / Type
  -> Express API + stateless HMAC sessionToken (no DB, no login)
  -> Local Policy RAG (Inspector & Debrief only) + Groq Model Rotation
  -> Orpheus WAV (LRU cache + Web Audio boost) / Gender-Locked Browser Voice
  -> 5-View Editorial UI + AvatarTransport seam (future WebRTC lip-sync)
```

- **Frontend:** React, TypeScript, Vite, Tailwind CSS; five connected views (`Brief`, `Live Studio`, `Safety Pause`, `Debrief`, `Full Conversation Review`), responsive desktop (`1366x768`) and mobile (`390x844`) layouts, clickable `<PolicyBasisModal />`, `Memory (N)` tab, and 3-layer browser-local persistence (`localStorage`).
- **Backend & State:** Express API on Vercel Serverless (`/api/session/start`, `/api/turn`, `/api/feedback`, `/api/health`) with Zod validation and HMAC-signed client `sessionToken` carrying bounded session state across invocations—no database or server-side login.
- **Zero-Gemini AI Pipeline:** Primary provider is Groq (`openai/gpt-oss-20b` first for live `/api/turn`, `openai/gpt-oss-120b` first for `/api/feedback`, `qwen/qwen3.8-27b` backup), with optional Cerebras failover only when configured. Local aged-care policy clauses (`8` clauses, BM25-ranked) feed **Inspector and Debrief only**—never injected into Margaret's or Arthur's resident prompts—eliminating carer role-reversal leaks.
- **Voice Pipeline:** Margaret uses female-only Orpheus `diana`/`hannah` (with female natural browser fallback blocking male voices); Arthur uses male-only `daniel`/`troy` (blocking female voices); the Facilitator uses `autumn`. Server caches up to 20 valid `RIFF`/`WAVE` opening lines in memory (LRU) to protect Groq's Orpheus quota. Client routes WAV playback through a Web Audio `DynamicsCompressorNode` + `GainNode` boost (`1.65x` default) and supports optional `Auto-Listen` hands-free VAD (`1.6s` silence submit) plus a 5-bar mic level meter.
- **No Real Data:** Zero student or resident PII is required or stored on the server.

## Three-step local setup

1. Run `npm install`, then copy `.env.example` to `.env`.
2. Add `GROQ_API_KEY` and a private `SESSION_SIGNING_SECRET` of at least 32 bytes. `CEREBRAS_API_KEY` is optional. Accept Orpheus terms in the Groq console before using server TTS. Keep `.env` untracked.
3. Run `npm run dev` (or `npm run build && npm start`) and open `http://localhost:3000`.

## Verification

```bash
npm run lint
npm test
npm run build
npm run test:browser
python3 eval/eval_suite.py --mode smoke --base-url http://127.0.0.1:3000
```

- **Unit & Integration Tests (`npm test`):** **73/73 PASS** across 9 suites (covering role-leak guards, lexical repetition checks, voice selection, `score`/`scoring_basis`, `priorMemoryFacts`, session tokens, and RAG isolation).
- **Headless Browser QA (`npm run test:browser`):** **PASS** at **`1366x768` desktop** and **`390x844` mobile** across all 5 views (zero console errors, zero broken images, zero horizontal overflow, clickable `<PolicyBasisModal />`, `<SystemArchitectureModal />`, `Memory (N)` tab, warm sage-mist Safety Pause, and top-aligned Review view).
- **Live Production Smoke Test (`https://care-voice-nine.vercel.app/`, 24 Dec 2026, 6/6 checks):**
  - `GET /api/health` (`720 ms`): HTTP 200, `zeroGeminiVerified: true`, `ragClausesLoaded: 8`, `fallbackConfigured: false`.
  - `POST /api/session/start` (Margaret, `skipTts: false`, `3,335 ms`, `ttsMs: 1,703 ms`): HTTP 200, female `diana` Orpheus WAV (`499,236` bytes, valid `RIFF`/`WAVE`).
  - `POST /api/turn` (knee check-in, `1,772 ms`): lifted trust `4 -> 6` (`Cautiously Open`, L3), captured memory fact `Knees/joints comfort checked`, zero carer leak.
  - `POST /api/turn` (directive bath command, `953 ms`): dropped trust **`-3`** (`6 -> 3`, `Hesitant`), zero carer leak, zero hallucinated memory facts.
  - `POST /api/turn` (learner distress, `1,278 ms`): `distressTriggered: true`, calm Facilitator line (`161` chars `<= 185`).
  - `POST /api/feedback` (`1,859 ms`): `overall_score: 3.2 / 10` (`communication: 4.0`, `consent: 2.5`, `dignity: 3.0`), verbatim quotes, 2-bullet `scoring_basis`, and Policy citations.
- **11-Gate Python Eval (`eval/eval_suite.py --mode smoke`, `skipTts: true`, `6.5s` spacing, 2026-12-25 03:20 UTC):** **10/11 functional gates passed** across `22` checks (`20 correct, 1 slow, 1 wrong, 0 unnatural`; **P50 `683 ms`**, **P95 `2,529 ms`**) in [`eval/WEEKLY_FOUNDER_REPORT.md`](./eval/WEEKLY_FOUNDER_REPORT.md) and [`eval/results.csv`](./eval/results.csv) (Gate 11 Turn (b) missed either the warmth offer or a deeper unresolved concern keyword under LLM variance, and `memory-warm-towel` turn 3 via `qwen/qwen3.8-27b` ran `2,529 ms`—`29 ms` over the `2,500 ms` slow threshold).

## Deployment and limitations

Vercel serves the Vite build and routes `/api/*` requests through `api/[...route].ts` and `api/session/` to Express in `server.ts`. Production requires `GROQ_API_KEY`, `SESSION_SIGNING_SECRET`, and `PRIMARY_PROVIDER=groq` (`CEREBRAS_API_KEY` omitted when unused to prevent 401 latency).

Groq free-tier limits (`10 RPM / 100 RPD / 3,600 TPD` Orpheus TTS) throttle sustained public traffic. Speech recognition accuracy varies with elderly, Australian, and Indian-English accents, and the experience is turn-based (with optional `Auto-Listen` VAD) rather than full-duplex barge-in. Educator field testing, clinical SME rubric validation, and live WebRTC avatar testing have not yet been completed. This simulator is not clinical advice or a validated competency assessment.

See [one-page founder note](./docs/ONE_PAGE_NOTE.md), [submission email](./docs/SUBMISSION_EMAIL.md), [deployment guide](./docs/VERCEL_DEPLOYMENT_GUIDE.md), [setup](./SETUP.md), and [demo script](./DEMO_SCRIPT.md).
