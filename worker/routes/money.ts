// Deposits (NOWPayments), withdrawals and OmegaCases Plus
import { createHmac, timingSafeEqual } from "node:crypto"
import { auth } from "../auth"
import { body, discord, json, money as amountOf, need, one, q, router, run, setting, safeUser, type User } from "../lib"

const API = "https://api.nowpayments.io/v1"
const PAID = ["finished", "confirmed"]
const DEAD = ["failed", "refunded", "expired", "partially_paid"]
const PLUS_PRICE = 2.99
const PLUS_BONUS_CASES = 250

export const payments = router()

async function paused(db: D1Database, kind: "deposits" | "withdrawals") {
  const p = await setting<any>(db, "payments_paused", false)
  return p === true || p?.[kind] === true
}

/** Credit a pending deposit exactly once (the trigger on deposits aborts a second attempt) */
async function credit(db: D1Database, deposit: any) {
  await db.batch([
    q(db, "UPDATE deposits SET status = 'confirmed' WHERE id = ?", deposit.id),
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", deposit.amount_usd, deposit.user_id),
  ])
}

payments.post("/payments/deposit", auth, async (c) => {
  const db = c.env.DB
  need(c.env.NOWPAYMENTS_API_KEY, 503, "Crypto deposits are not set up on this site")
  need(!(await paused(db, "deposits")), 503, "Deposits are temporarily paused. Please check back soon.")
  const b = await body(c)
  const amount = amountOf(b.amount)
  const currency = String(b.currency ?? "").toLowerCase()
  need(/^[a-z0-9]{2,12}$/.test(currency), 400, "Invalid currency")
  const orderId = `oc_${c.var.user.id}_${Date.now()}`
  const res = await fetch(`${API}/payment`, {
    method: "POST",
    headers: { "x-api-key": c.env.NOWPAYMENTS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      price_amount: amount,
      price_currency: "usd",
      pay_currency: currency,
      order_id: orderId,
      order_description: `OmegaCases deposit for ${c.var.user.username}`,
      ipn_callback_url: `${new URL(c.req.url).origin}/api/payments/webhook`,
    }),
  })
  const data: any = await res.json()
  need(res.ok, 502, data.message || "Payment creation failed")
  await run(db, "INSERT INTO deposits (user_id, payment_id, order_id, amount_usd, crypto) VALUES (?, ?, ?, ?, ?)",
    c.var.user.id, String(data.payment_id), orderId, amount, currency)
  discord(c, "New deposit created", [["User", c.var.user.username], ["Amount", `$${amount}`], ["Currency", currency]])
  return json({ payment_id: data.payment_id, pay_address: data.pay_address, pay_amount: data.pay_amount, pay_currency: data.pay_currency })
})

payments.get("/payments/status/:paymentId", auth, async (c) => {
  need(c.env.NOWPAYMENTS_API_KEY, 503, "Crypto deposits are not set up on this site")
  const id = c.req.param("paymentId")
  const deposit = await one(c.env.DB, "SELECT * FROM deposits WHERE payment_id = ? AND user_id = ?", id, c.var.user.id)
  need(deposit, 404, "Deposit not found")
  if (deposit.status === "confirmed") return json({ status: "confirmed", terminal: true, already_confirmed: true })
  const res = await fetch(`${API}/payment/${encodeURIComponent(id)}`, { headers: { "x-api-key": c.env.NOWPAYMENTS_API_KEY } })
  need(res.ok, 502, "Failed to fetch payment status")
  const status: string = ((await res.json()) as any).payment_status ?? "waiting"
  if (!PAID.includes(status)) return json({ status, terminal: DEAD.includes(status) })
  await credit(c.env.DB, deposit)
  const user = await one(c.env.DB, "SELECT balance FROM users WHERE id = ?", deposit.user_id)
  return json({ status: "confirmed", terminal: true, credited: deposit.amount_usd, new_balance: user.balance })
})

const sortKeys = (v: any): any =>
  Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v

payments.post("/payments/webhook", async (c) => {
  const secret = c.env.NOWPAYMENTS_IPN_SECRET
  need(secret, 503, "Webhook secret not configured")
  const ipn = await body(c)
  const expected = Buffer.from(createHmac("sha512", secret).update(JSON.stringify(sortKeys(ipn))).digest("hex"))
  const received = Buffer.from(c.req.header("x-nowpayments-sig") ?? "")
  // unsigned or badly signed callbacks are rejected: anyone can POST here
  need(received.length === expected.length && timingSafeEqual(received, expected), 401, "Bad signature")
  const deposit = await one(c.env.DB, "SELECT * FROM deposits WHERE payment_id = ?", String(ipn.payment_id))
  if (deposit && deposit.status !== "confirmed") {
    if (PAID.includes(ipn.payment_status)) {
      await credit(c.env.DB, deposit)
      discord(c, "Deposit confirmed", [["User ID", deposit.user_id], ["Credited", `$${deposit.amount_usd.toFixed(2)}`]])
    } else if (ipn.payment_status === "partially_paid") {
      discord(c, "Partial payment: not credited, check it by hand", [["User ID", deposit.user_id], ["Payment", String(ipn.payment_id)]])
    }
  }
  return json({ ok: true })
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
  const crypto = String(b.crypto ?? "").slice(0, 12)
  const wallet = String(b.wallet_address ?? "").trim().slice(0, 200)
  need(crypto && wallet, 400, "Missing fields")
  need(amount >= 3, 400, "Minimum withdrawal is $3.00")
  const fee = Math.round(amount * 5) / 100
  await withdraw(c.env.DB, c.var.user, amount, fee, crypto, wallet)
  discord(c, "New withdrawal request", [["User", c.var.user.username], ["Crypto", crypto], ["Net payout", `$${(amount - fee).toFixed(2)}`], ["Wallet", wallet]])
  return json({ success: true, fee, net: amount - fee })
})

const validEmail = (e: unknown) => {
  const email = String(e ?? "").trim().slice(0, 200)
  need(/^\S+@\S+\.\S+$/.test(email), 400, "Invalid email address")
  return email
}

payments.post("/payments/withdraw-giftcard", auth, async (c) => {
  const b = await body(c)
  need([10, 20].includes(Number(b.amount)), 400, "Invalid gift card amount. Choose $10 or $20.")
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
  const minimum: Record<string, number> = { paypal: 10, xbox: 25, playstation: 25 }
  need(Object.hasOwn(minimum, b.method), 400, "Invalid method")
  need(amount >= minimum[b.method], 400, `Minimum is $${minimum[b.method]}.00`)
  const email = validEmail(b.email)
  await withdraw(c.env.DB, c.var.user, amount, 0, b.method, email)
  discord(c, "New Plus withdrawal request", [["User", c.var.user.username], ["Method", b.method], ["Amount", `$${amount}`], ["Email", email]])
  return json({ ok: true })
})

payments.post("/plus/buy", auth, async (c) => {
  need(!c.var.user.plus, 400, "You already have OmegaCases Plus")
  const user = await one<User>(c.env.DB,
    "UPDATE users SET plus = 1, balance = ROUND(balance - ?1, 2), cases_remaining = cases_remaining + ?2 WHERE id = ?3 AND plus = 0 AND balance >= ?1 RETURNING *",
    PLUS_PRICE, PLUS_BONUS_CASES, c.var.user.id)
  need(user, 400, "Insufficient balance. You need $2.99.")
  return json({ user: safeUser(user) })
})
