import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { policyClauseIds, retrievePolicy } from "./rag.ts";

describe("fictional policy BM25 retrieval", () => {
  it("loads all versioned clauses without a database", () => {
    assert.deepEqual(policyClauseIds, [
      "§1.1", "§1.2", "§2.1", "§2.2", "§3.1", "§3.2", "§4.1", "§4.2",
    ]);
  });

  it("ranks relevant consent, dignity, and stop-care clauses", () => {
    assert.equal(retrievePolicy("ask permission before showering").clauses[0]?.id, "§1.1");
    assert.equal(retrievePolicy("privacy close curtains keep covered").clauses[0]?.id, "§2.1");
    assert.equal(retrievePolicy("resident says stop pause immediately").clauses[0]?.id, "§3.2");
  });

  it("returns no invented source for an unrelated or empty query", () => {
    assert.deepEqual(retrievePolicy("").clauses, []);
    assert.deepEqual(retrievePolicy("astronomy telescope nebula").clauses, []);
  });

  it("retrieves from the warmed static corpus within the local latency budget", () => {
    for (let index = 0; index < 50; index += 1) retrievePolicy("privacy consent shower dignity");
    const timings = Array.from({ length: 300 }, () =>
      retrievePolicy("privacy consent shower dignity").elapsedMs
    ).sort((left, right) => left - right);
    const p95 = timings[Math.floor(timings.length * 0.95)];
    assert.ok(p95 < 10, `BM25 p95 was ${p95.toFixed(3)}ms`);
  });
});
