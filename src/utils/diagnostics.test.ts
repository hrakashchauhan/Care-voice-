import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendDiagnosticTrace,
  createDiagnosticNetworkState,
  recordDiagnosticError,
  updateDiagnosticFallback,
} from "./diagnostics.ts";

describe("diagnostic overlay state", () => {
  it("keeps a bounded request trace and records only sanitized errors", () => {
    let state = createDiagnosticNetworkState();
    for (let index = 0; index < 8; index += 1) {
      state = appendDiagnosticTrace(state, {
        endpoint: "/api/turn",
        status: index === 7 ? 429 : 200,
        latencyMs: 30 + index,
        fallback: "Pending",
      });
    }
    state = updateDiagnosticFallback(state, "Used");
    state = recordDiagnosticError(state, 429, "quota: gsk_secret and private transcript");

    assert.equal(state.trace.length, 6);
    assert.equal(state.httpStatus, 429);
    assert.equal(state.trace.at(-1)?.fallback, "Used");
    assert.equal(state.lastError, "Provider quota or rate limit");
    assert.equal(state.lastError?.includes("gsk_secret"), false);
    assert.equal(state.lastError?.includes("private transcript"), false);
  });
});
