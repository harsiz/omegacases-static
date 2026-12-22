import { describe, expect, it } from "vitest"
import { fairFloat, rollItem } from "../shared/fair"
import { DEFAULT_TARGET, retarget, targetToBigInt, zitesRewardAtHeight } from "../shared/mining"
import { filterChat, makeFilter } from "../shared/chat-filter"
import { FIELDS, checkField, DEFAULTS, brandParts } from "../shared/settings"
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

describe("site settings", () => {
  const field = (key: string) => FIELDS.find((f) => f.key === key)!
  it("has a default that passes its own check for every field", () => {
    for (const f of FIELDS.filter((f) => f.type !== "secret")) {
      expect(checkField(f, DEFAULTS[f.key]).error, f.key).toBeUndefined()
    }
  })
  it("rejects bad numbers, colours, links and lists", () => {
    expect(checkField(field("withdrawal_fee_pct"), 99).error).toBeTruthy()
    expect(checkField(field("deposit_min"), "abc").error).toBeTruthy()
    expect(checkField(field("accent_color"), "red").error).toBeTruthy()
    expect(checkField(field("accent_color"), "#AABBCC").value).toBe("#aabbcc")
    expect(checkField(field("logo_url"), "javascript:alert(1)").error).toBeTruthy()
    expect(checkField(field("giftcard_amounts"), []).error).toBeTruthy()
    expect(checkField(field("giftcard_amounts"), ["20", "10", "10"]).value).toEqual([10, 20])
    expect(checkField(field("discord_webhook_url"), "http://x").error).toBeTruthy()
  })
  it("filters with any word list and splits the brand name", () => {
    expect(makeFilter(["bad word"])("a Bad Word here")).toBe("a ######## here")
    expect(makeFilter([])("anything")).toBe("anything")
    expect(brandParts("OmegaCases")).toEqual(["Omega", "Cases"])
    expect(brandParts("Shop")).toEqual(["Shop", ""])
  })
})
