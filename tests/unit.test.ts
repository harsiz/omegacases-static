import { describe, expect, it } from "vitest"
import { fairFloat, rollItem } from "../shared/fair"
import { DEFAULT_TARGET, retarget, targetToBigInt, zitesRewardAtHeight } from "../shared/mining"
import { filterChat } from "../shared/chat-filter"

describe("game maths", () => {
  it("rolls are deterministic and inside [0,1)", () => {
    const a = fairFloat("seed", "client", 0)
    expect(a).toBe(fairFloat("seed", "client", 0))
    expect(a >= 0 && a < 1).toBe(true)
  })
  it("respects likelihood weights", () => {
    const items = [{ id: "a", likelihood: 90 }, { id: "b", likelihood: 10 }]
    expect(rollItem(items, 0.5).id).toBe("a")
    expect(rollItem(items, 0.95).id).toBe("b")
  })
  it("halves the mining reward every 200 blocks", () => {
    expect([zitesRewardAtHeight(0), zitesRewardAtHeight(200), zitesRewardAtHeight(400)]).toEqual([128, 64, 32])
  })
  it("makes mining harder when blocks come too fast", () => {
    expect(targetToBigInt(retarget(DEFAULT_TARGET, 1000)) < targetToBigInt(DEFAULT_TARGET)).toBe(true)
  })
  it("leaves clean chat alone", () => {
    expect(filterChat("good game")).toBe("good game")
  })
})
