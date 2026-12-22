// Tatum (tatum.io): USD prices and incoming transactions for the site's receiving addresses.
// Everything that depends on Tatum's response format lives in this file.
import { Fail, setting, type Env } from "./lib"

const API = "https://api.tatum.io"
/** Coins we can watch. Tatum's path names; amounts are whole units of 1e-8 */
export const COINS = { BTC: "bitcoin", LTC: "litecoin", BCH: "bcash" } as const
export type Coin = keyof typeof COINS
export const isCoin = (c: unknown): c is Coin => typeof c === "string" && Object.hasOwn(COINS, c)
export const UNIT = 1e8

/** The key from a Cloudflare secret if there is one, otherwise the one the admin saved in Settings */
export async function apiKey(env: Env): Promise<string | null> {
  if (env.TATUM_API_KEY) return env.TATUM_API_KEY
  return (await setting<string>(env.DB, "tatum_api_key", "")) || null
}

async function get(env: Env, path: string): Promise<any> {
  const key = await apiKey(env)
  if (!key) throw new Fail(503, "Crypto deposits are not set up on this site")
  const res = await fetch(API + path, { headers: { "x-api-key": key } })
  const text = await res.text()
  if (!res.ok) throw new Fail(502, `Tatum answered ${res.status}: ${text.slice(0, 160)}`)
  try { return JSON.parse(text) } catch { throw new Fail(502, "Tatum sent something unreadable") }
}

export async function usdRate(env: Env, coin: Coin): Promise<number> {
  const data = await get(env, `/v3/tatum/rate/${coin}?basePair=USD`)
  const rate = Number(data?.value)
  if (!Number.isFinite(rate) || rate <= 0) throw new Fail(502, "Tatum sent no price")
  return rate
}

export type Incoming = { txId: string; units: number; confirmed: boolean; at: number | null }

/** Amounts arrive as whole units (integers) or as decimal coins; both become integer units */
const toUnits = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Number.isInteger(n) && !String(v).includes(".") ? n : Math.round(n * UNIT)
}

/** Payments to `address`, newest first. Transactions that also spend from it are our own moves and are skipped. */
export async function incoming(env: Env, coin: Coin, address: string): Promise<Incoming[]> {
  const data = await get(env, `/v3/${COINS[coin]}/transaction/address/${encodeURIComponent(address)}?pageSize=50`)
  const txs: any[] = Array.isArray(data) ? data : Array.isArray(data?.result) ? data.result : []
  const out: Incoming[] = []
  for (const tx of txs) {
    const txId = String(tx.hash ?? tx.txId ?? "")
    if (!txId) continue
    const spends = (tx.inputs ?? []).some((i: any) => i?.coin?.address === address || i?.address === address)
    if (spends) continue
    const units = (tx.outputs ?? []).filter((o: any) => o?.address === address).reduce((sum: number, o: any) => sum + toUnits(o.value), 0)
    if (!units) continue
    const time = Number(tx.time ?? tx.timestamp)
    out.push({
      txId,
      units,
      confirmed: typeof tx.blockNumber === "number" && tx.blockNumber > 0,
      at: Number.isFinite(time) && time > 0 ? (time > 1e12 ? time : time * 1000) : null,
    })
  }
  return out
}

/** What the admin "Test connection" button runs */
export async function selfTest(env: Env, addresses: Partial<Record<Coin, string>>) {
  const report: Record<string, string> = {}
  for (const coin of Object.keys(COINS) as Coin[]) {
    const address = addresses[coin]
    if (!address) { report[coin] = "no address set"; continue }
    try {
      const rate = await usdRate(env, coin)
      const txs = await incoming(env, coin, address)
      report[coin] = `OK: 1 ${coin} = $${rate.toFixed(2)}, ${txs.length} incoming payments seen`
    } catch (e) {
      report[coin] = `FAILED: ${(e as Error).message}`
    }
  }
  return report
}
