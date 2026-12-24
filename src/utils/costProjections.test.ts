import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getFiveMinuteAvatarProjections } from "./costProjections.ts";

describe("five-minute hosted avatar cost estimates", () => {
  it("labels illustrative five-minute avatar scenarios", () => {
    assert.deepEqual(
      getFiveMinuteAvatarProjections().map(({ provider, fiveMinuteUsd }) => [provider, fiveMinuteUsd]),
      [
        ["Anam AI", 0.75],
        ["Tavus CVI", 1.70],
        ["HeyGen Realtime (LiveAvatar FULL)", 0.90],
      ]
    );
    assert.match(getFiveMinuteAvatarProjections()[1].basis, /included minutes/);
  });
});
