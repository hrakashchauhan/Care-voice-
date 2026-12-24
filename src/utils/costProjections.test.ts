import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getFiveMinuteAvatarProjections } from "./costProjections.ts";

describe("five-minute hosted avatar cost estimates", () => {
  it("uses vendor-published allowances or overage rates and names the estimate basis", () => {
    assert.deepEqual(
      getFiveMinuteAvatarProjections().map(({ provider, fiveMinuteUsd }) => [provider, fiveMinuteUsd]),
      [
        ["Anam AI", 0.6],
        ["Tavus CVI", 1.69],
        ["HeyGen Realtime (LiveAvatar FULL)", 0.9],
      ]
    );
    assert.match(getFiveMinuteAvatarProjections()[1].basis, /allocation average/);
  });
});
