import { describe, expect, it } from "vitest"
import { fairFloat, rollItem } from "../shared/fair"
import { DEFAULT_TARGET, retarget, targetToBigInt, zitesRewardAtHeight } from "../shared/mining"
import { filterChat } from "../shared/chat-filter"
import { protectionFee, withProtection } from "../shared/fees"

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

describe("buyer protection", () => {
  it("adds the percentage, rounded up to the next cent", () => {
    expect([protectionFee(10, 5), protectionFee(0.39, 5), protectionFee(0.01, 5), protectionFee(3, 0)]).toEqual([0.5, 0.02, 0.01, 0])
    expect(withProtection(0.2, 5)).toBe(0.21)
  })
})
