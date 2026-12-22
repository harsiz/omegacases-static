// Deposits (Tatum), withdrawals and OmegaCases Plus
import { knownCoin, validAddress } from "../../shared/crypto"
import { auth } from "../auth"
import { all, body, discord, hub, json, money as amountOf, need, one, q, router, run, setting, safeUser, type Env, type User } from "../lib"
import { config } from "../config"
import { COINS, UNIT, apiKey, incoming, isCoin, usdRate, type Coin } from "../tatum"

/** How long a deposit keeps being matched, and how long its locked price is shown as valid */
const MATCH_MS = 3 * 3600_000
const VALID_MINUTES = 60

export const payments = router()

async function paused(db: D1Database, kind: "deposits" | "withdrawals") {
  const p = await setting<any>(db, "payments_paused", false)
  return p === true || p?.[kind] === true
}

const receiving = (db: D1Database) => setting<Partial<Record<Coin, string>>>(db, "deposit_addresses", {})

payments.get("/payments/config", async (c) => {
  const addresses = await receiving(c.env.DB)
  const coins = (await apiKey(c.env)) ? Object.keys(COINS).filter((k) => addresses[k as Coin]) : []
  return json({ enabled: coins.length > 0, coins })
})

const uriFor = (coin: Coin, address: string, amount: string) =>
  coin === "BCH" ? address : `${COINS[coin]}:${address}?amount=${amount}`

payments.post("/payments/deposit", auth, async (c) => {
  const db = c.env.DB
  need(await apiKey(c.env), 503, "Crypto deposits are not set up on this site")
  need(!(await paused(db, "deposits")), 503, "Deposits are temporarily paused. Please check back soon.")
  const b = await body(c)
  const amount = amountOf(b.amount)
  const cfg = await config(db)
  need(amount >= cfg.deposit_min, 400, `Minimum deposit is $${cfg.deposit_min.toFixed(2)}`)
  const coin = String(b.currency ?? "").toUpperCase()
  need(isCoin(coin), 400, "Unsupported currency")
  const address = (await receiving(db))[coin]
  need(address, 503, `${coin} deposits are not set up on this site`)
  const waiting = await one(db, "SELECT COUNT(*) AS n FROM deposits WHERE user_id = ? AND status = 'pending' AND created_at > ?",
    c.var.user.id, new Date(Date.now() - MATCH_MS).toISOString())
  need(waiting.n < 3, 429, "You already have deposits waiting. Finish or wait for them first.")

  // the price is locked now; the exact amount (a few units more if needed) is what identifies this deposit
  let units = Math.ceil((amount / (await usdRate(c.env, coin))) * UNIT)
  const taken = new Set((await all(db, "SELECT pay_amount FROM deposits WHERE crypto = ? AND status = 'pending'", coin)).map((r) => r.pay_amount))
  while (taken.has((units / UNIT).toFixed(8))) units++
  const payAmount = (units / UNIT).toFixed(8)
  const id = crypto.randomUUID()
  await run(db,
    "INSERT INTO deposits (id, user_id, payment_id, order_id, amount_usd, crypto, pay_address, pay_amount) VALUES (?1, ?2, ?1, ?1, ?3, ?4, ?5, ?6)",
    id, c.var.user.id, amount, coin, address, payAmount)
  discord(c, "New deposit started", [["User", c.var.user.username], ["Amount", `$${amount}`], ["Coin", coin]])
  return json({
    payment_id: id, pay_address: address, pay_amount: payAmount, pay_currency: coin,
    uri: uriFor(coin, address, payAmount), valid_minutes: VALID_MINUTES,
  })
})

/** Credit a deposit exactly once (the trigger on deposits aborts a second attempt) */
async function credit(env: Env, deposit: any, txId: string) {
  await env.DB.batch([
    q(env.DB, "UPDATE deposits SET status = 'confirmed', tx_id = ? WHERE id = ?", txId, deposit.id),
    q(env.DB, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", deposit.amount_usd, deposit.user_id),
  ])
}

export type DepositState = "waiting" | "confirming" | "confirmed" | "expired"

/** Look for payments matching these pending deposits (one Tatum call per address) and credit the confirmed ones */
export async function matchDeposits(env: Env, deposits: any[], ctx: { waitUntil(p: Promise<unknown>): void }) {
  const states = new Map<string, DepositState>()
  const byAddress = new Map<string, any[]>()
  for (const d of deposits) {
    if (Date.now() - Date.parse(d.created_at) > MATCH_MS) {
      await run(env.DB, "UPDATE deposits SET status = 'failed' WHERE id = ? AND status = 'pending'", d.id)
      states.set(d.id, "expired")
    } else {
      const key = `${d.crypto}|${d.pay_address}`
      byAddress.set(key, [...(byAddress.get(key) ?? []), d])
    }
  }
  for (const [key, group] of byAddress) {
    const [coin, address] = key.split("|") as [Coin, string]
    const seen = await incoming(env, coin, address)
    for (const d of group) {
      const expected = Math.round(Number(d.pay_amount) * UNIT)
      const created = Date.parse(d.created_at)
      const hit = seen.find((t) => t.units === expected && (t.at === null || t.at >= created - 5 * 60_000))
      if (!hit) { states.set(d.id, "waiting"); continue }
      if (!hit.confirmed) { states.set(d.id, "confirming"); continue }
      if (await one(env.DB, "SELECT 1 FROM deposits WHERE tx_id = ?", hit.txId)) { states.set(d.id, "waiting"); continue }
      await credit(env, d, hit.txId)
      states.set(d.id, "confirmed")
      discord({ env, executionCtx: ctx }, "Deposit confirmed", [["User ID", d.user_id], ["Credited", `$${d.amount_usd.toFixed(2)}`], ["Coin", coin], ["Tx", hit.txId]])
    }
  }
  return states
}

/** Cron: finish deposits whose owners closed the page */
export async function sweepDeposits(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
  if (!(await apiKey(env))) return
  const pending = await all(env.DB, "SELECT * FROM deposits WHERE status = 'pending' AND pay_amount IS NOT NULL ORDER BY created_at LIMIT 30")
  if (pending.length) await matchDeposits(env, pending, ctx)
}

payments.get("/payments/status/:paymentId", auth, async (c) => {
  const deposit = await one(c.env.DB, "SELECT * FROM deposits WHERE id = ? AND user_id = ?", c.req.param("paymentId"), c.var.user.id)
  need(deposit, 404, "Deposit not found")
  if (deposit.status === "confirmed") return json({ status: "confirmed", terminal: true, already_confirmed: true })
  if (deposit.status === "failed") return json({ status: "expired", terminal: true })
  // at most one look at the blockchain every few seconds per deposit
  if (!(await hub(c.env).allow(`deposit|${deposit.id}`, 1, 8_000))) return json({ status: "waiting", terminal: false })
  const state = (await matchDeposits(c.env, [deposit], c.executionCtx)).get(deposit.id) ?? "waiting"
  return json({ status: state, terminal: state === "confirmed" || state === "expired" })
})

/** Take money off the balance and log the request, atomically */
async function withdraw(db: D1Database, user: User, amount: number, fee: number, method: string, destination: string) {
  need(!(await paused(db, "withdrawals")), 503, "Withdrawals are temporarily paused.")
  need(user.balance >= amount, 402, "Insufficient balance")
  await db.batch([
    q(db, "UPDATE users SET balance = ROUND(balance - ?, 2) WHERE id = ?", amount, user.id),
    q(db, "INSERT INTO withdrawals (user_id, amount_usd, fee_usd, net_usd, crypto, wallet_address) VALUES (?, ?, ?, ?, ?, ?)",
      user.id, amount, fee, amount - fee, method, destination),
  ])
}

payments.post("/payments/withdraw", auth, async (c) => {
  const b = await body(c)
  const amount = amountOf(b.amount)
  const crypto = String(b.crypto ?? "").toUpperCase()
  const wallet = String(b.wallet_address ?? "").trim()
  need(knownCoin(crypto), 400, "Pick a cryptocurrency from the list")
  need(wallet, 400, "Wallet address is required")
  need(validAddress(crypto, wallet), 400, `That doesn't look like a valid ${crypto} address. Check it and try again.`)
  const cfg = await config(c.env.DB)
  need(cfg.withdraw_crypto, 403, "Crypto withdrawals are turned off")
  need(amount >= cfg.withdrawal_min, 400, `Minimum withdrawal is $${cfg.withdrawal_min.toFixed(2)}`)
  const fee = Math.round(amount * cfg.withdrawal_fee_pct) / 100
  await withdraw(c.env.DB, c.var.user, amount, fee, crypto, wallet)
  discord(c, "New withdrawal request", [["User", c.var.user.username], ["Crypto", crypto], ["Net payout", `$${(amount - fee).toFixed(2)}`], ["Wallet", wallet]])
  return json({ success: true, fee, net: amount - fee })
})

payments.get("/payments/withdrawals", auth, async (c) => json(await all(c.env.DB,
  "SELECT id, amount_usd, fee_usd, net_usd, crypto, wallet_address, status, created_at FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", c.var.user.id)))

/** Cancel a request that hasn't been paid yet; the money comes straight back */
payments.post("/payments/withdrawals/:id/cancel", auth, async (c) => {
  const db = c.env.DB
  const w = await one(db, "SELECT * FROM withdrawals WHERE id = ? AND user_id = ? AND status = 'pending'", c.req.param("id"), c.var.user.id)
  need(w, 404, "That request is no longer pending")
  // the trigger on withdrawals makes this run once, even if an admin pays it at the same moment
  await db.batch([
    q(db, "UPDATE withdrawals SET status = 'rejected' WHERE id = ?", w.id),
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", w.amount_usd, w.user_id),
  ])
  return json({ success: true })
})

const validEmail = (e: unknown) => {
  const email = String(e ?? "").trim().slice(0, 200)
  need(/^\S+@\S+\.\S+$/.test(email), 400, "Invalid email address")
  return email
}

payments.post("/payments/withdraw-giftcard", auth, async (c) => {
  const b = await body(c)
  const cfg = await config(c.env.DB)
  need(cfg.withdraw_giftcard, 403, "Gift cards are turned off")
  need(cfg.giftcard_amounts.includes(Number(b.amount)), 400, `Choose one of: $${cfg.giftcard_amounts.join(", $")}`)
  need(["apple", "googleplay"].includes(b.gc_type), 400, "Invalid gift card type")
  const email = validEmail(b.email)
  await withdraw(c.env.DB, c.var.user, Number(b.amount), 0, `giftcard_${b.gc_type}`, email)
  discord(c, "New gift card request", [["User", c.var.user.username], ["Card", b.gc_type], ["Amount", `$${b.amount}`], ["Email", email]])
  return json({ success: true })
})

payments.post("/payments/withdraw-plus", auth, async (c) => {
  const b = await body(c)
  need(c.var.user.plus, 403, "OmegaCases Plus required")
  const amount = amountOf(b.amount)
  const cfg = await config(c.env.DB)
  need(["paypal", "xbox", "playstation"].includes(b.method), 400, "Invalid method")
  need(cfg[`withdraw_${b.method}`], 403, "That method is turned off")
  if (b.method === "paypal") need(amount >= cfg.paypal_min, 400, `Minimum is $${cfg.paypal_min.toFixed(2)}`)
  else need(cfg.console_amounts.includes(amount), 400, `Choose one of: $${cfg.console_amounts.join(", $")}`)
  const email = validEmail(b.email)
  await withdraw(c.env.DB, c.var.user, amount, 0, b.method, email)
  discord(c, "New Plus withdrawal request", [["User", c.var.user.username], ["Method", b.method], ["Amount", `$${amount}`], ["Email", email]])
  return json({ ok: true })
})

payments.post("/plus/buy", auth, async (c) => {
  need(!c.var.user.plus, 400, "You already have OmegaCases Plus")
  const cfg = await config(c.env.DB)
  const user = await one<User>(c.env.DB,
    "UPDATE users SET plus = 1, balance = ROUND(balance - ?1, 2), cases_remaining = cases_remaining + ?2 WHERE id = ?3 AND plus = 0 AND balance >= ?1 RETURNING *",
    cfg.plus_price, cfg.plus_bonus_cases, c.var.user.id)
  need(user, 400, `Insufficient balance. You need $${cfg.plus_price.toFixed(2)}.`)
  return json({ user: safeUser(user) })
})
