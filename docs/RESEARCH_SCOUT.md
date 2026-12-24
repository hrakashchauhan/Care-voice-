# CareVoice ("Speaking with Margaret") — Research Scout

**Research date:** 23 Dec 2026  
**Scope:** Read-only review of the pre-implementation first-party checkout and public primary sources. `.env` and secrets were not inspected. Repository citations use file paths and line numbers; external sources are footnoted.

## Implementation status update

The reverse-engineering notes and gap table below are a **pre-implementation baseline**, not a description of the current checkout. The approved direction has since been implemented: no authentication or database; process-local ephemeral sessions; deterministic empty start at `00:00` and trust `4/10`; Gemini/Groq/Cerebras server-only provider adapters; fictional local BM25 policy retrieval; optional Kokoro and Web Speech; and a local `AvatarTransport` seam. The generated Stitch HTML prototypes containing dummy names, sample dialogue, and remote portrait URLs were removed; the short design prompt remains.

The current source of truth is [README.md](../README.md), [SETUP.md](../SETUP.md), and [docs/ONE_PAGE_NOTE.md](./ONE_PAGE_NOTE.md). Local validation does not verify live provider quotas, clinical suitability, internship alignment, or provider data terms. No HR assignment or GEMINI Education job description was supplied.

## Baseline executive summary

At the time of the original scout, CareVoice was a React/TypeScript voice-roleplay app backed by Express, Supabase auth/storage, and Groq/NVIDIA inference. The review identified login/database coupling, a mismatched simulation notice, and sample content in non-runtime Stitch prototypes. Those prototypes and the Supabase integration were removed or superseded during implementation.

## Baseline reverse-engineering map

### Architecture and workflow

- **Stack/config:** React 19, TypeScript, Vite, Express, Zod, Supabase JS; `tsx server.ts` runs dev/start, `vite build` builds, and the package defines lint, unit, browser, and QA scripts.[^1]
- **Client flow:** `App.tsx` transitions through brief → roleplay → safety pause → debrief → full transcript review. Resident profiles and scenario metadata live in `src/data/residents.ts`; UI/domain types are in `src/types/carevoice.ts`.[^2]
- **Server routes:** `/api/healthz`; authenticated active-session and memory reads; account-data deletion; session start/finish; `/api/turn`; and `/api/feedback`. Turn and feedback payloads use Zod schemas in `server/prompts.ts`.[^3]
- **Persistence/auth:** `AuthGate` requires sign-in; server middleware verifies Supabase bearer tokens; `server/sessionStore.ts` and `supabase/migrations/202612230001_carevoice_sessions.sql` persist account-scoped practice and memory.[^4] This directly conflicts with the requested no-login/no-database target.
- **First-party file map (scoped):** root config/entry points (`package.json`, `server.ts`, `vite.config.ts`, `tsconfig.json`, `index.html`, `render.yaml`); client (`src/App.tsx`, `src/components/`, `src/data/`, `src/lib/`, `src/types/`, `src/utils/`); server (`server/`); tests colocated under server/lib/utils; QA (`scripts/`); migrations (`supabase/migrations/`); docs (`SETUP.md`, `DEMO_SCRIPT.md`, `SUBMISSION_NOTE.md`, `SCOUT_AUDIT.md`); prototypes (`design/`); images (`public/avatars/`, `src/assets/images/`). Installed `node_modules`, build output `dist`, QA screenshots, caches, and `.env` are intentionally excluded from this first-party map.[^5]

### Voice pipeline, data, and viewport

- **Capture/STT:** browser mic capture uses `getUserMedia`/`MediaRecorder`; Web Speech recognition is attempted, and the client can submit recorded audio when recognition does not provide text. Server transcription calls Groq Whisper; typed fallback bypasses transcription.[^6]
- **TTS:** resident playback uses browser `speechSynthesis` fallback; audio playback helpers support recorded clips. There is no Kokoro model integration or resident-audio generation endpoint in the reviewed code.[^7]
- **Avatars/CDNs:** resident images are local files under `public/avatars/` and `src/assets/images/`. No expiring signed avatar/CDN URL was found. Google Fonts are remote assets, not expiring resident-avatar URLs.[^8]
- **Zero-state facts:** fresh client transcript and trust history begin empty, elapsed time is zero; Margaret starts at trust 4/10, L2 Hesitant. The server stores the opening separately from transcript, but speaks/displays a static fictional opening at session start. Returning accounts can have saved resident-memory facts. Whether the static scenario opening is permitted under “zero fake seed data” needs an explicit distinction from seeded transcript data.[^9]
- **Dummy data:** hard-coded timer/name markers and multi-turn sample transcripts were confined to standalone Stitch prototypes, not the React runtime. The prototype files have since been removed; do not treat historical audit findings as live application content.[^10]
- **Notice mismatch:** runtime says “Fictional practice only • Never share real names or care details,” not the requested exact `Fictional Training Simulation • No Real Data`.[^11]
- **Viewport:** desktop studio source has `h-[100dvh]` and `overflow-hidden`; the dock is sticky/non-shrinking and an existing 1366×768 screenshot shows it visible. The mobile Transcript/Inspector drawer uses `max-h-[78dvh]`. Browser QA contains geometry checks but authenticated flow blocks completing them without QA credentials; the existing 390×844 screenshot does not establish the open-sheet state.[^12]

### Key flow

```mermaid
flowchart LR
  Brief -->|start| Studio
  Studio -->|typed text or mic/audio| TurnAPI["Express /api/turn"]
  TurnAPI -->|Groq STT when audio| Transcript
  Transcript -->|structured prompt| Provider["Groq or NVIDIA"]
  Provider -->|Zod output, trust, memory, reply| Studio
  Studio -->|finish| FeedbackAPI["Express /api/feedback"]
  FeedbackAPI -->|grounded report| Debrief
  Auth["Supabase Auth"] -. gates .-> Brief
  Store["Supabase session + memory"] <--> TurnAPI
```

This is the **current** authenticated/persisted flow, not the requested zero-database target.[^3][^4]

## Free pre-trained stack and patterns

### Voice

- **TTS recommendation:** prototype `onnx-community/Kokoro-82M-v1.0-ONNX` through `kokoro-js` with q8, then feature-detect `window.speechSynthesis` as fallback. The model artifact is about 92.4 MB in its listed 8-bit form; local inference avoids per-request TTS fees but costs initial download/cache/device compute. Test low-end mobile performance and asynchronous/device-specific voice availability.[^13]
- **Locale caveat:** Web Speech locale tags such as `en-AU`, `en-IN`, and `hi-IN` are requests, not guaranteed recognizer/voice availability. Some browser recognition uses a remote service. Kokoro’s listed voice set includes US/UK English and Hindi, not Australian- or Indian-English accents; Hindi quality needs pronunciation evaluation. Do not silently claim accent fidelity.[^14]
- **STT fallback:** keep Web Speech recognition as an optional browser path and Groq `whisper-large-v3-turbo` behind a server endpoint for audio fallback. Groq documents multilingual support and current pricing/limits; its hosted use is not automatically free or card-free, and an audio upload needs informed consent. Confirm actual free-tier quotas and provider billing requirements before depending on it.[^15]

### Agent architecture and policy RAG

- **Handoff:** Pipecat documents worker handoff over a transport-owning pipeline; LiveKit Agents documents agent transfer in `AgentSession` and room/WebRTC-oriented architecture. Both are open source (BSD-2-Clause and Apache-2.0 respectively), but managed cloud services are separate from framework license/free use. Select at most one if a real handoff/WebRTC requirement is approved.[^16]
- **Low-bloat seam:** first implement an app-owned `Persona → Facilitator` phase controller over shared transcript/rubric events. Keep an `AvatarTransport` interface responsible only for connection/media events, not prompts, case logic, or feedback. `AvatarTransport` is a proposed seam, not a framework-provided class. Defer a framework/WebRTC dependency until real-time transport is required.
- **Policy RAG:** start with in-memory BM25 over a small, versioned static corpus; preserve policy section/source metadata and cite retrieved passages. Evaluate retrieval before adding embeddings. `all-MiniLM-L6-v2` is a 384-dimensional English-focused sentence encoder with a 256-wordpiece input limit; it can run in memory without a vector database but adds model size/inference and is not a Hindi policy-retrieval guarantee.[^17]

## Baseline gap & failure-mode matrix

| Feature / JD Requirement | Current Repo Gap | Best 100% Free Pre-Trained Solution | Risk & Fallback Guardrail |
|---|---|---|---|
| HR voice prototype / persona interaction | Current demo is resident-care simulation; the actual HR assignment/JD was not supplied. | Reuse the existing roleplay UI only after mapping the real assignment; keep persona and facilitator stages separate. | Do not claim internship/JD compliance until the JD and rubric are provided. |
| Local avatar TTS | Browser `speechSynthesis` only; no Kokoro integration. | Kokoro q8 in browser, with runtime-detected Web Speech fallback. | ~92.4 MB download, device latency, voice availability/licensing; show loading/failure and allow fallback/mute. |
| Accent-aware STT | Web Speech locale support is not guaranteed; current server audio fallback is Groq. | Feature-detect browser locales and offer typed input; optional Groq Whisper only when an approved free tier is available. | Browser STT may send audio remotely; hosted provider may require account/billing. Obtain consent and preserve a no-audio/text path. |
| Persona → Facilitator / WebRTC seam | Current turn flow couples roleplay logic to server/provider; no `AvatarTransport` abstraction or WebRTC. | Small app-owned phase controller/interface; defer Pipecat or LiveKit until transport need is proven. | Framework/cloud bloat or costs; keep local/non-WebRTC behavior functional and ensure facilitator safety can interrupt. |
| Policy RAG | No demonstrated policy retrieval/citation pipeline in reviewed code. | In-memory BM25 with versioned source snippets; evaluate before optional `all-MiniLM-L6-v2`. | Retrieval misses/paraphrases and stale policy; abstain when no relevant approved passage, cite source/version, keep human review. |
| LLMOps / single-call structured turn | Structured Zod turn output and provider recovery exist, but current providers are Groq/NVIDIA, not the requested Gemini/Groq/Cerebras set. | One schema-validated JSON turn containing tone, trust delta, memory facts, two-layer student-only distress flag, and resident reply. | Quota/model/schema drift; bounded retry and free-provider 429 failover, surface failure, deterministic safety guard, no paid fallback. |
| Zero data, auth, and secrets | Auth + Supabase persistence are required; local preferences and returning-session memory exist. Current notice differs. | No login/database; true empty session, timer `00:00`, transcript empty, trust `4/10` L2 Hesitant, exact requested notice; server-only `process.env.*` secrets. | Current app cannot meet this without architectural change. Do not expose provider keys; no hosted inference credentials should block zero-state/UI use. |
| Clinical-simulator differentiation | SimCare documents voice/avatar + feedback; Shadow Health documents digital patients/conversation + reasoning feedback; Anam documents typed/spoken cases and feedback. None of the reviewed pages proves a shared RAG/LLMOps gap. | Differentiate only with validated local/privacy behavior, policy-cited feedback, or a confirmed Australian/Melbourne alignment need. | Marketing pages are not independent benchmarks; do not claim competitors lack features merely because a page omits them. |
| Viewport/accessibility QA | Required source classes exist; desktop screenshot is evidence, but mobile open-sheet geometry was not freshly verified due auth gate. | Keep 1366×768 and 390×844 Playwright geometry checks and add an unauthenticated/demo state if approved. | Current browser QA blocks at sign-in; source classes alone cannot prove no clipping across states. |

## Unresolved validation and configuration

- **Provider configuration:** `GEMINI_API_KEY`, `GROQ_API_KEY`, and `CEREBRAS_API_KEY` are optional server variables; actual configured/unset values were not checked and `.env` was not read.[^18]
- **Live model behavior:** no live response, quota, retry, failover, latency, or provider data-retention behavior is verified by the offline test suite.
- **Assignment alignment:** the HR assignment, GEMINI Education internship job description, and scoring rubric were not supplied. No employer-specific fit is asserted.
- **Avatar providers:** current vendor projections are illustrative UI math, not quotes. Confirm plan details and current pricing before any hosted-avatar decision.

## Confidence assessment

- **High confidence:** repo architecture, route/persistence/auth conflict, client audio fallback path, local avatar assets, design-only sample data, notice mismatch, and responsive source classes are grounded in the cited files.
- **Medium confidence:** real-world viewport outcome is only partly verified from an existing desktop screenshot and QA source; authenticated/browser checks did not complete, particularly for the mobile open sheet.
- **External-source caveat:** model sizes, supported voices, framework features/licenses, provider prices/quotas, and competitor positioning are documentation/product-page claims checked on 23 Dec 2026 and can change. Re-check exact artifact license, free-tier billing conditions, and availability before selecting dependencies.
- **Assumption:** “GEMINI Education (Melbourne)” is a user-provided program label; no internship job description, assignment, evaluation rubric, or internal organization repository was supplied, so no specific employer requirement is asserted.

## Footnotes

[^1]: `package.json:6–42`; `vite.config.ts:1–29`.
[^2]: `src/App.tsx:201–240, 964–1055`; `src/types/carevoice.ts:1–80`; `src/data/residents.ts:10–78`.
[^3]: `server.ts:136–218, 221–419, 433–498`; `server/prompts.ts:93–155, 184–267`.
[^4]: `src/main.tsx:1–10`; `src/components/AuthGate.tsx:43–65, 67–95, 101–160`; `server/auth.ts:21–58`; `server/sessionStore.ts:31–148`; `supabase/migrations/202612230001_carevoice_sessions.sql:3–48, 50–95, 97–230`; `SETUP.md:3–36`.
[^5]: `package.json:6–17`; `SETUP.md:1–3`; scoped first-party inventory of root, `src/`, `server/`, `scripts/`, `design/`, `public/`, and `supabase/`. Generated/dependency bulk is excluded, not audited file-by-file.
[^6]: `src/lib/audio.ts:304–359, 470–514, 536–583`; `server.ts:252–255`; `server/aiProviders.ts:306–350`.
[^7]: `src/lib/audio.ts:599–699, 852–925`; `server.ts:330–389`.
[^8]: `src/data/residents.ts:3–7, 46, 66`; `index.html:13–15`; `public/avatars/`; `src/assets/images/`.
[^9]: `src/App.tsx:39–75, 258–268`; `src/data/residents.ts:13–30, 34–50`; `server.ts:206–214, 259–263`; `server/prompts.ts:117–120`; `src/components/LiveRoleplayStudio.tsx:698–706, 1339`; `supabase/migrations/202612230001_carevoice_sessions.sql:9–26, 73–90`.
[^10]: `design/CareVoice___Live_Voice_Roleplay__Mobile_.html:202, 311`; `design/CareVoice___Full_Conversation_Review.html:199–220, 262, 345`; `server/prompts.test.ts:252–260`; `scripts/brutal-qa.ts:223–225`; `SETUP.md:64`.
[^11]: `src/components/SimulationNotice.tsx:1–5`; `src/components/LiveRoleplayStudio.tsx:1122`; requested notice text is from the task specification.
[^12]: `src/components/LiveRoleplayStudio.tsx:1028, 1134–1135, 1414–1415, 1621–1636`; `scripts/design-capture.ts:7–13`; `scripts/browser-qa.ts:44–48, 65–72`; `.qa-artifacts/after-studio-1366.png`.
[^13]: [Kokoro.js README](https://github.com/hexgrad/kokoro/blob/main/kokoro.js/README.md); [Kokoro ONNX model card](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX); [upstream model card/license](https://huggingface.co/hexgrad/Kokoro-82M).
[^14]: [Kokoro voice inventory](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md); [MDN `SpeechSynthesis.getVoices()`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis/getVoices); [MDN `voiceschanged`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis/voiceschanged); [MDN `SpeechRecognition`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).
[^15]: [Groq Speech-to-Text docs and pricing](https://console.groq.com/docs/speech-to-text); [Whisper Turbo model details](https://console.groq.com/docs/model/whisper-large-v3-turbo); [Groq rate limits](https://console.groq.com/docs/rate-limits); [OpenAI Whisper license](https://github.com/openai/whisper/blob/main/LICENSE).
[^16]: [Pipecat handoff docs](https://docs.pipecat.ai/pipecat/learn/agent-handoff); [Pipecat license](https://github.com/pipecat-ai/pipecat/blob/main/LICENSE); [LiveKit handoff docs](https://docs.livekit.io/agents/logic/agents-handoffs/); [LiveKit architecture](https://docs.livekit.io/agents/); [LiveKit Agents license](https://github.com/livekit/agents/blob/main/LICENSE); [LiveKit pricing](https://livekit.com/pricing).
[^17]: [rank_bm25](https://github.com/dorianbrown/rank_bm25); [scikit-learn TF-IDF](https://scikit-learn.org/stable/modules/generated/sklearn.feature_extraction.text.TfidfVectorizer.html); [`all-MiniLM-L6-v2` model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2).
[^18]: `server/aiProviders.ts:8–12, 80–119`; `SETUP.md:15–24`; key values and `.env` contents were not inspected.
[^19]: [SimCare AI](https://www.simcare.ai/); [SimCare avatar-use docs](https://docs.simcare.ai/docs/simulations/talking-to-the-avatar); [Elsevier Shadow Health overview](https://www.elsevier.com/products/shadow-health); [Shadow Health sales/demo](https://www.elsevier.com/products/shadow-health/contact-sales); [Anam Clinical](https://www.anamclinical.com/); [Anam pricing](https://www.anamclinical.com/pricing); [Anam privacy](https://www.anamclinical.com/privacy). Product claims and plan terms are vendor-published, not independent comparative evaluations.
