import { describe, expect, it, vi } from "vitest"
import { incoming, usdRate } from "./tatum"

describe("tatum parsing", () => {
  const env = { TATUM_API_KEY: "k" } as any
  const reply = (data: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(data))))
  const ME = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"
  it("reads the price", async () => {
    reply({ id: "BTC", value: "64000.5", basePair: "USD" })
    expect(await usdRate(env, "BTC")).toBe(64000.5)
  })
  it("finds payments to our address in units or coins, skipping our own spends", async () => {
    reply([
      { hash: "a", blockNumber: 800000, time: 1700000000, inputs: [{ coin: { address: "other" } }], outputs: [{ address: ME, value: 150000 }, { address: "x", value: 5 }] },
      { hash: "b", blockNumber: null, inputs: [], outputs: [{ address: ME, value: "0.0025" }] },
      { hash: "c", blockNumber: 1, inputs: [{ coin: { address: ME } }], outputs: [{ address: ME, value: 99 }] },
    ])
    const got = await incoming(env, "BTC", ME)
    expect(got.map((t) => [t.txId, t.units, t.confirmed])).toEqual([["a", 150000, true], ["b", 250000, false]])
    expect(got[0].at).toBe(1700000000_000)
  })
  it("turns a Tatum error into a readable one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 401 })))
    await expect(usdRate(env, "LTC")).rejects.toThrow(/401/)
  })
})
