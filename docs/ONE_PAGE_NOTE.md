# CareVoice — founder note

CareVoice is a fictional, trainer-supervised practice prototype for respectful aged-care conversations. It is not clinical advice or a validated competency assessment. Use fictional inputs only.

## Architecture and response speed

The React/TypeScript browser app calls an Express API. A session is ephemeral: no login, database, or cross-session record. Each turn makes one schema-validated model call for Margaret's reply, tone, trust change, memory, and student-distress signal. A small fictional Australian aged-care policy is retrieved locally with BM25 before that call. API keys remain server-side. Browser speech and optional local Kokoro provide voice paths; `AvatarTransport` is only an upgrade seam, not a WebRTC integration.

The main variable in reply time is the provider request and its network round trip. Local BM25 retrieval is intended to stay under 10 ms; browser speech recognition and speech playback add client-side time not included in API latency. Kokoro can add a large first-download/model-start cost. The current live API P50/P95 and per-turn timings are recorded in [the evaluation report](../eval/WEEKLY_FOUNDER_REPORT.md); they are one quota- and network-dependent run, not a service-level guarantee.

## Hosted avatar cost comparison

Official USD plan figures checked **24 December 2026**. These are plan allocations, not quotes; actual use, minimum billing increments, taxes, concurrency, and additional voice/LLM services affect total cost.

| Provider / mode | Included-plan average | Additional usage |
| --- | ---: | ---: |
| [Anam Growth](https://anam.ai/pricing) | $299 / 2,000 min = **$0.15/min** | **$0.12/min** overage |
| [Tavus Builder CVI](https://www.tavus.io/pricing) | $59 / 175 min = **$0.34/min** | **$0.35/min** overage |
| [HeyGen LiveAvatar Essential, FULL](https://docs.liveavatar.com/docs/faq/credits) | $99 / 550 min = **$0.18/min** | **$0.19/min** overage |
| HeyGen LiveAvatar Essential, LITE | $99 / 1,100 min = **$0.09/min** | **$0.095/min** overage |

LiveAvatar LITE does not include speech recognition, an LLM, or speech synthesis; those are separate costs. Tavus bills CVI time with a 30-second minimum and 6-second increments. CareVoice currently uses local portraits, so hosted avatar spend is $0; the Inspector's five-minute comparisons are illustrative vendor-plan math and exclude model/STT costs.

## What remains unvalidated

This evaluation is a small regression suite, not clinical validation. Provider access, free quotas, latency, fallback under real outages, Hindi/Indian-English recognition quality, and privacy terms can vary or change. The scoring heuristics cannot establish naturalness or safety; educators must review transcripts and distress handling. No employer-specific internship or HR rubric was provided, so role alignment is not verified. Confirm current prices and terms with each vendor before budgeting or sharing data.
