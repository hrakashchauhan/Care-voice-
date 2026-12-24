# CareVoice — one-page founder note

CareVoice is a fictional, trainer-supervised rehearsal for consent, dignity, and calm communication with an aged-care resident. It is not clinical advice or an accredited competency assessment.

## Design choices

No login or database. The browser captures speech with Web Speech where available, records audio for Groq Whisper fallback, and offers **Type instead**. A short fictional policy is scored locally before each structured reply. The server checks whether distress belongs to the learner before pausing the simulation; it verifies debrief quotes against captured lines. Local portraits and a gender-locked browser voice keep the first load small. An avatar transport interface leaves room for a future video renderer.

```text
Mic + STT + measured cadence/interruption
  -> one structured LLM turn + local policy RAG + learner-distress guard
  -> gender-locked Orpheus speech / browser fallback + on-screen caption
  -> [future WebRTC lip-sync avatar seam]
```

## Speed, cost, and limits

The [smoke report](../eval/WEEKLY_FOUNDER_REPORT.md) records real API P50/P95 round trips; browser recognition and playback are outside that clock. The prototype uses free inference quota and provides Orpheus server TTS with a gender-locked browser fallback. The $0 prototype estimate assumes eligible free-tier quota and no paid avatar renderer. Free quotas can stop a public demo; they are not a production budget.

A paid Groq voice stack for a five-minute, eight-turn session using 12,000 input and 3,000 output tokens, 2.5 minutes of Whisper audio, and 1,000–1,500 Orpheus characters is estimated at **$0.03–$0.05**: GPT-OSS-120B $0.33/$0.71 per million input/output tokens, Whisper Turbo $0.04/hour, and Orpheus English $22/million characters. GPT-OSS-20B is $0.17/$0.36 per million tokens. These are [Groq model](https://console.groq.com/docs/models) and [Orpheus](https://console.groq.com/docs/text-to-speech/orpheus) published rates, checked 24 December 2026.

For a future five-minute live avatar, [Anam Growth](https://anam.ai/pricing) includes 2,000 minutes for $299/month, or **$0.75 per session** at full allowance use; its Enterprise rate starts near $0.04/minute. Adding about 2.5 minutes of [Deepgram Nova-3](https://deepgram.com/pricing) STT and 1.5 minutes of [Cartesia Sonic 3.6](https://www.cartesia.ai/learn/cartesia-sonic) speech raises modular usage to roughly **$0.82–$0.85 per session**, before engineering and plan minimums. [Tavus Builder](https://www.tavus.io/pricing) is about **$1.70** per five minutes from its $59/175-minute allowance, or **$1.75** at $0.35/minute overage. [HeyGen LiveAvatar Essential FULL](https://help.heygen.com/en/articles/10035615-how-to-get-started-with-liveavatar) is about **$0.90** per five minutes from $99/550 included minutes. The suggested $15 HeyGen figure is not supported by its current published plan. Pilot a modular Anam/Deepgram/Cartesia path for control over turn-taking and data handling; compare it with FULL-mode vendors in a measured trial.

Browser STT may miss Indian or Australian accents and does not measure prosody reliably. This is turn-based: interruption stops playback, but it is not full-duplex barge-in. Provider logging and free-tier limits need review before any public launch. Tests use only fictional lines; a public form cannot guarantee that users will never enter real data. Australian mobile WebRTC lip-sync latency, formal Consent/Dignity rubric accreditation, and real learner outcomes have not been field-tested.

## First 30 days

Pilot the modular avatar path, expand `eval_suite.py --mode full` toward 100 fictional or properly consented client questions weekly, seek zero-data-retention endpoints, and test Australian, Indian-English, and Hindi cohorts with educators.
