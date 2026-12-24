export interface PolicyClause { id: string; title: string; text: string }

// Fictional training material; not Australian law or clinical guidance.
export const AGED_CARE_POLICY: readonly PolicyClause[] = [
  { id: "§1.1", title: "Ask before personal care", text: "Introduce the next step in plain language and ask permission before helping with a shower or other personal care. A resident may ask questions, choose an alternative, or decline." },
  { id: "§1.2", title: "Respect a refusal", text: "Treat a refusal as a decision, not a problem to overcome. Pause, acknowledge the choice without pressure, and offer a later check-in or another option only if the resident is comfortable." },
  { id: "§2.1", title: "Protect privacy and dignity", text: "Offer to close the door or curtains, explain who is present, and let the resident control covering and exposure. Speak to the resident as an adult and avoid discussing personal care where others can hear." },
  { id: "§2.2", title: "Prepare for comfort", text: "Ask what would make the room and water comfortable. Offer a warm towel or a warmer room before beginning; do not assume that a particular temperature or sequence suits everyone." },
  { id: "§3.1", title: "Offer meaningful alternatives", text: "When a shower is unwelcome, ask whether the resident would prefer to wait, wash at the sink, or choose another small step. Do not present an alternative as compulsory." },
  { id: "§3.2", title: "Check in and stop", text: "Explain each agreed step, check comfort as the activity proceeds, and pause immediately when asked. The resident can change their mind at any time." },
  { id: "§4.1", title: "Keep simulation memory non-identifying", text: "For this fictional exercise, retain only concise care preferences or promises needed for the current conversation. Never record student names, contact details, or real resident information." },
  { id: "§4.2", title: "Keep coaching grounded", text: "Feedback should cite only words actually present in the practice transcript and distinguish a student's actions from the resident's reactions. If a learner feels unsafe or overwhelmed, pause the exercise and contact a trainer or educator." },
];
