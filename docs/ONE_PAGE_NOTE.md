# CareVoice — One-Page Founder Note

CareVoice is a fictional, trainer-supervised rehearsal for consent, dignity, and calm communication with an aged-care resident. It is not clinical advice or an accredited competency assessment.

## Design choices

Zero login and zero database. Session state travels in a bounded, HMAC-signed `sessionToken` across stateless serverless calls, while local browser storage keeps mid-session recovery and recent debriefs private on the device. Before each resident reply, local BM25 policy retrieval ranks fictional clauses strictly for the Inspector and Debrief—never inside Margaret's or Arthur's prompt—preventing carer role-reversal leaks. Each live turn enforces an anti-role-leak and anti-repetition guard, tracks grounded in-session memory (`Memory (N)`), checks whether distress belongs to the learner before triggering a calm sage-mist safety pause, and ends with a `0–10` rubric-grounded debrief linking verbatim quotes to clickable Policy & Scoring Basis drawers. An `AvatarTransport` interface leaves a clean seam for a future WebRTC video renderer.

```text
Mic (Groq Whisper / Web Speech / Type) + cadence/interruption signals
  -> Policy RAG (Inspector & Debrief only, isolated from resident prompt)
  -> Groq LLM rotation (gpt-oss-20b turns, gpt-oss-120b debrief) + guards
  -> Orpheus WAV (LRU cache + Web Audio boost) / gender-locked browser voice
```

## Honest limitations and unvalidated field tests

Groq free-tier quotas (`10 RPM / 100 RPD` chat and `3,600 TPD` Orpheus TTS) throttle sustained public demos; production requires paid tiers. Turn-taking is turn-based with an optional hands-free `Auto-Listen` VAD (`1.6s` silence submit), not full-duplex barge-in. Static 2D portraits keep initial load fast and predictable, trading away the facial presence and WebRTC lip-sync latency of live video avatars. Australian, Indian-English, and elderly speech recognition accuracy, formal clinical SME rubric validation, real learner outcomes, and provider data-retention terms have not yet been field-tested. Because there is no login gate, a public form cannot guarantee users will never enter real details.

## Concrete cost per session

- **Prototype:** **$0.00** per session on Groq free-tier quota with static portraits and browser voice fallback (excludes paid avatar renderer).
- **Paid modular Groq voice session (5 min, ~8 turns):** **~$0.03–$0.05** (12k input / 3k output tokens, 2.5 min Whisper, 1k–1.5k Orpheus chars). Published rates: GPT-OSS-120B `$0.33/$0.71` per 1M tokens, GPT-OSS-20B `$0.17/$0.36`, Whisper Turbo `$0.04/hr`, and Orpheus English `$22/1M` chars.
- **5-minute hosted live video avatar comparison** (illustrative, excludes STT/LLM/TTS; matches the app's System Architecture & Cost modal):
  - **Anam AI:** **$0.75** (`$299 / 2,000 included minutes × 5`; excludes STT, LLM, and TTS).
  - **HeyGen Realtime (LiveAvatar FULL):** **$0.90** (`$99 / 550 included FULL-mode minutes × 5`).
  - **Tavus CVI:** **$1.70** (`$59 / 175 included minutes × 5`; overage is about `$1.75`).

## 30-day production next steps

1. Upgrade to Developer-tier Groq with configured Cerebras failover to eliminate free-tier 429 limits and add zero-data-retention review.
2. Run clinical educator SME review to calibrate the `0–10` Consent, Communication, and Dignity rubrics and safety-pause wording.
3. Field-test STT and dialogue quality with Australian, Indian-English, and Hindi learner cohorts.
4. Pilot a modular live video avatar path (Anam AI + Deepgram + Cartesia) against FULL-mode vendors, measuring Australian mobile WebRTC latency.

---

*Akash Kumar · 25 Dec 2026*
