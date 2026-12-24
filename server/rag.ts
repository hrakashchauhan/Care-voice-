import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface PolicyClause {
  id: string;
  title: string;
  text: string;
}

export interface RetrievedPolicyClause extends PolicyClause {
  score: number;
}

const POLICY_PATH = fileURLToPath(new URL("../knowledge/aged-care-policy.md", import.meta.url));
const CLAUSE_PATTERN = /^###\s+(§[\d.]+)\s+[—-]\s+(.+)\r?\n([\s\S]*?)(?=^###\s+§|\s*$)/gm;

export function parsePolicyClauses(markdown: string): PolicyClause[] {
  const clauses: PolicyClause[] = [];
  for (const match of markdown.matchAll(CLAUSE_PATTERN)) {
    clauses.push({
      id: match[1],
      title: match[2].trim(),
      text: match[3].trim(),
    });
  }
  return clauses;
}

const POLICY_CLAUSES = parsePolicyClauses(readFileSync(POLICY_PATH, "utf8"));
if (POLICY_CLAUSES.length !== 8) {
  throw new Error(`Expected 8 fictional policy clauses; found ${POLICY_CLAUSES.length}.`);
}

function tokenize(text: string): string[] {
  return text.toLocaleLowerCase("en-AU").match(/[\p{L}\p{N}]+/gu) ?? [];
}

const DOCUMENTS = POLICY_CLAUSES.map((clause) => {
  const terms = tokenize(`${clause.title} ${clause.text}`);
  const frequencies = new Map<string, number>();
  for (const term of terms) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  return { clause, terms, frequencies };
});
const averageLength = DOCUMENTS.reduce((sum, document) => sum + document.terms.length, 0) / DOCUMENTS.length;
const documentFrequency = new Map<string, number>();
for (const document of DOCUMENTS) {
  for (const term of document.frequencies.keys()) {
    documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
  }
}

export function retrievePolicy(
  query: string,
  topK = 3
): { clauses: RetrievedPolicyClause[]; elapsedMs: number } {
  const startedAt = performance.now();
  const queryTerms = [...new Set(tokenize(query))].slice(0, 80);
  if (!queryTerms.length || !Number.isInteger(topK) || topK < 1) {
    return { clauses: [], elapsedMs: performance.now() - startedAt };
  }

  const k1 = 1.2;
  const b = 0.75;
  const ranked = DOCUMENTS.map(({ clause, terms, frequencies }) => {
    let score = 0;
    for (const term of queryTerms) {
      const frequency = frequencies.get(term) ?? 0;
      if (!frequency) continue;
      const docsWithTerm = documentFrequency.get(term) ?? 0;
      const inverseDocumentFrequency = Math.log(
        1 + (DOCUMENTS.length - docsWithTerm + 0.5) / (docsWithTerm + 0.5)
      );
      score += inverseDocumentFrequency *
        (frequency * (k1 + 1)) /
        (frequency + k1 * (1 - b + b * terms.length / averageLength));
    }
    return { ...clause, score };
  })
    .filter((clause) => clause.score > 0)
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, Math.min(topK, 8));

  return { clauses: ranked, elapsedMs: performance.now() - startedAt };
}

export const policyClauseIds = POLICY_CLAUSES.map((clause) => clause.id);
