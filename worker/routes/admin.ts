import { adminOnly } from "../auth"
import { all, body, hub, json, live, need, notify, one, q, router, run, setSetting, setting } from "../lib"
import { config } from "../config"
import { FIELD, FIELDS, checkField } from "../../shared/settings"
import { apiKey, selfTest } from "../tatum"
import { knownCoin, validAddress } from "../../shared/crypto"
import { saveImage } from "./social"

export const admin = router()
const RARITIES = ["Common", "Uncommon", "Rare", "Legendary", "Omega"]
const SETTINGS = ["rarity_price_caps", "case_prices", "banner", "payments_paused", "daily_cases", "buyer_protection", "deposit_addresses", "zites_case_price"]

// these three values are public (the shop and banner read them)
admin.get("/admin/settings", async (c) => {
  const rows = await all(c.env.DB, "SELECT key, value FROM game_settings WHERE key IN (SELECT value FROM json_each(?))", JSON.stringify(SETTINGS))
  return json(Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])))
})

admin.post("/admin/settings", adminOnly, async (c) => {
  const { key, value } = await body(c)
  need(SETTINGS.includes(key) && value !== undefined, 400, "Unknown setting")
  if (key === "case_prices") {
    need(Array.isArray(value) && value.every((p) => Number.isInteger(p.qty) && p.qty > 0 && p.price > 0), 400, "Invalid case prices")
  }
  if (key === "daily_cases") need(Number.isInteger(value) && value >= 0 && value <= 1000, 400, "Daily cases must be 0-1000")
  if (key === "buyer_protection") need(typeof value === "number" && value >= 0 && value <= 50, 400, "Buyer protection must be 0-50%")
  if (key === "zites_case_price") need(typeof value === "number" && value > 0 && value <= 1_000_000, 400, "Zites per case must be above 0")
  if (key === "deposit_addresses") {
    need(value && typeof value === "object", 400, "Invalid addresses")
    for (const [coin, address] of Object.entries<any>(value)) {
      need(["BTC", "LTC", "BCH"].includes(coin) && knownCoin(coin), 400, `Deposits don't support ${coin}`)
      need(address === "" || validAddress(coin, String(address)), 400, `That doesn't look like a valid ${coin} address`)
    }
  }
  await setSetting(c.env.DB, key, value).run()
  return json({ success: true })
})

admin.post("/admin/items", adminOnly, async (c) => {
  const b = await body(c)
  const likelihood = Number(b.likelihood)
  const price = Number(b.market_price) || 0
  need(b.name && b.image_url && RARITIES.includes(b.rarity), 400, "name, image and rarity are required")
  need(likelihood >= 0 && price >= 0, 400, "Likelihood and price cannot be negative")
  return json(await one(c.env.DB,
    "INSERT INTO items (name, image_url, rarity, likelihood, market_price, rap) VALUES (?1, ?2, ?3, ?4, ?5, ?5) RETURNING *",
    String(b.name).slice(0, 80), String(b.image_url).slice(0, 500), b.rarity, likelihood, price))
})

admin.post("/admin/upload", adminOnly, async (c) =>
  json({ url: await saveImage(c.env.DB, (await c.req.formData()).get("file")) }))

/** Give (or take, with negative numbers) balance and cases, e.g. after a manual payment */
admin.post("/admin/grant", adminOnly, async (c) => {
  const db = c.env.DB
  const { username, balance = 0, cases = 0 } = await body(c)
  const user = await one(db, "SELECT id, balance, cases_remaining FROM users WHERE username = ?", String(username ?? "").trim())
  need(user, 404, "User not found")
  const money = Math.round(Number(balance) * 100) / 100
  const n = Number(cases)
  need(Number.isFinite(money) && Number.isInteger(n) && (money || n), 400, "Enter an amount or a number of cases")
  need(user.balance + money >= 0 && user.cases_remaining + n >= 0, 400, "That would take them below zero")
  await db.batch([
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2), cases_remaining = cases_remaining + ? WHERE id = ?", money, n, user.id),
    notify(db, user.id, "announcement", "An admin updated your account", `Balance ${money >= 0 ? "+" : "-"}$${Math.abs(money).toFixed(2)}, cases ${n >= 0 ? "+" : ""}${n}.`),
  ])
  live(c, "notify", {}, user.id)
  return json({ success: true })
})

admin.get("/admin/stats", adminOnly, async (c) => json(await one(c.env.DB,
  `SELECT (SELECT COUNT(*) FROM users) AS players,
          (SELECT COALESCE(SUM(cases), 0) FROM users) AS cases_opened,
          (SELECT ROUND(COALESCE(SUM(balance), 0), 2) FROM users) AS balance_held,
          (SELECT ROUND(COALESCE(SUM(amount_usd), 0), 2) FROM deposits WHERE status = 'confirmed') AS deposited,
          (SELECT COUNT(*) FROM listings WHERE status = 'active') AS listings,
          (SELECT COUNT(*) FROM withdrawals WHERE status = 'pending') AS pending_withdrawals`)))

admin.get("/admin/users", adminOnly, async (c) => json(await all(c.env.DB,
  `SELECT id, username, balance, cases_remaining, cases, admin, banned, created_at FROM users
   WHERE instr(lower(username), lower(?1)) > 0 OR ?1 = '' ORDER BY created_at DESC LIMIT 25`, c.req.query("query") ?? "")))

/** Ban / unban, or set a new password for someone who forgot theirs */
admin.patch("/admin/users/:id", adminOnly, async (c) => {
  const db = c.env.DB
  const b = await body(c)
  const { banned, password } = b
  const user = await one(db, "SELECT id, admin, banned FROM users WHERE id = ?", c.req.param("id"))
  need(user, 404, "User not found")
  if (typeof b.admin === "boolean") {
    need(!c.var.user.via_key, 403, "Admins can only be changed from the website")
    need(user.id !== c.var.user.id, 400, "You can't change your own admin status")
    const owner = await one(db, "SELECT id FROM users WHERE admin = 1 ORDER BY created_at LIMIT 1")
    need(user.id !== owner?.id, 403, "The first admin can't be demoted")
    need(!b.admin || !user.banned, 400, "Unban them first")
    await run(db, "UPDATE users SET admin = ? WHERE id = ?", b.admin ? 1 : 0, user.id)
    return json({ success: true })
  }
  need(!user.admin || user.id === c.var.user.id, 403, "You cannot change another admin")
  if (typeof banned === "boolean") {
    need(user.id !== c.var.user.id, 400, "You cannot ban yourself")
    await db.batch([
      q(db, "UPDATE users SET banned = ?, session_token = NULL WHERE id = ?", banned ? 1 : 0, user.id),
      q(db, "UPDATE listings SET status = 'cancelled' WHERE seller_id = ? AND status = 'active'", user.id),
      ...(banned ? [
        q(db, "UPDATE zites_orders SET status = 'cancelled' WHERE user_id = ? AND status IN ('open','partial')", user.id),
        q(db, "UPDATE trades SET status = 'cancelled' WHERE status = 'pending' AND (sender_id = ?1 OR receiver_id = ?1)", user.id),
      ] : []),
    ])
    await hub(c.env).kick(user.id)
  }
  if (password !== undefined) {
    need(!c.var.user.via_key, 403, "Passwords can only be reset from the website")
    need(typeof password === "string" && password.length >= 6, 400, "Password must be at least 6 characters")
    await db.batch([
      q(db, "UPDATE users SET password = ?, session_token = NULL WHERE id = ?", await hub(c.env).hashPassword(password), user.id),
      q(db, "DELETE FROM api_keys WHERE user_id = ?", user.id),
    ])
  }
  return json({ success: true })
})

admin.get("/admin/withdrawals", adminOnly, async (c) => json(await all(c.env.DB,
  `SELECT w.*, u.username FROM withdrawals w JOIN users u ON u.id = w.user_id WHERE w.status = 'pending' ORDER BY w.created_at LIMIT 50`)))

admin.post("/admin/withdrawals/:id", adminOnly, async (c) => {
  const db = c.env.DB
  const { status } = await body(c)
  need(status === "processed" || status === "rejected", 400, "status must be processed or rejected")
  const w = await one(db, "SELECT * FROM withdrawals WHERE id = ? AND status = 'pending'", c.req.param("id"))
  need(w, 404, "Request not found")
  const done = status === "processed"
  // the trigger on withdrawals makes this run once, so a rejection can't refund twice
  await db.batch([
    q(db, "UPDATE withdrawals SET status = ? WHERE id = ?", status, w.id),
    ...(done ? [] : [q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", w.amount_usd, w.user_id)]),
    notify(db, w.user_id, "announcement", done ? "Withdrawal sent" : "Withdrawal rejected",
      done ? `Your $${w.amount_usd.toFixed(2)} withdrawal was processed.` : `Your $${w.amount_usd.toFixed(2)} withdrawal was rejected and refunded.`),
  ])
  live(c, "notify", {}, w.user_id)
  return json({ success: true })
})

/** Moves items in and out of the cases when their start or end time has passed */
export async function sweepItems(db: D1Database) {
  const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
  await db.batch([
    q(db, `UPDATE items SET limited_time = 0, available_from = NULL WHERE available_from IS NOT NULL AND available_from <= ${now}`),
    q(db, `UPDATE items SET limited_time = 1, available_until = NULL WHERE available_until IS NOT NULL AND available_until <= ${now}`),
  ])
}

admin.patch("/admin/items/:id", adminOnly, async (c) => {
  const b = await body(c)
  // a time window: both ends are optional, null clears one
  const when = (v: unknown, label: string) => {
    if (v === null || v === "") return null
    const t = Date.parse(String(v))
    need(Number.isFinite(t), 400, `${label} is not a valid date`)
    return new Date(t).toISOString()
  }
  const hasFrom = "available_from" in b, hasUntil = "available_until" in b
  if (hasFrom || hasUntil) {
    const cur = await one(c.env.DB, "SELECT available_from, available_until FROM items WHERE id = ?", c.req.param("id"))
    need(cur, 404, "Item not found")
    const from = hasFrom ? when(b.available_from, "Start") : cur.available_from
    const until = hasUntil ? when(b.available_until, "End") : cur.available_until
    need(!from || !until || until > from, 400, "The end must be after the start")
    // waiting for its start time means it is out of the cases until then
    await run(c.env.DB, "UPDATE items SET available_from = ?1, available_until = ?2, limited_time = CASE WHEN ?1 IS NOT NULL AND ?1 > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE limited_time END WHERE id = ?3",
      from, until, c.req.param("id"))
    await sweepItems(c.env.DB)
  }
  if (b.limited_time === true) await run(c.env.DB, "UPDATE items SET available_from = NULL, available_until = NULL WHERE id = ?", c.req.param("id"))
  if (b.limited_time === false) await run(c.env.DB, "UPDATE items SET available_from = NULL WHERE id = ?", c.req.param("id"))
  const num = (v: unknown) => (v === undefined || v === "" ? null : Number(v))
  const likelihood = num(b.likelihood), price = num(b.market_price)
  need((likelihood ?? 0) >= 0 && (price ?? 0) >= 0, 400, "Values cannot be negative")
  const item = await one(c.env.DB,
    `UPDATE items SET likelihood = COALESCE(?, likelihood), market_price = COALESCE(?, market_price),
     limited_time = COALESCE(?, limited_time) WHERE id = ? RETURNING *`,
    likelihood, price, typeof b.limited_time === "boolean" ? Number(b.limited_time) : null, c.req.param("id"))
  need(item, 404, "Item not found")
  return json(item)
})

/** What deleting an item would take away, shown before the admin confirms */
admin.get("/admin/items/:id/usage", adminOnly, async (c) => json(await one(c.env.DB,
  "SELECT COUNT(*) AS copies, COUNT(DISTINCT user_id) AS owners FROM inventory WHERE item_id = ?", c.req.param("id"))))

/** Permanent: the foreign keys also remove every copy, listing, sale and roll of the item */
admin.delete("/admin/items/:id", adminOnly, async (c) => {
  const db = c.env.DB, id = c.req.param("id")
  need(await one(db, "SELECT 1 FROM items WHERE id = ?", id), 404, "Item not found")
  await db.batch([
    // a pending trade must not survive with one of its items missing
    q(db, `UPDATE trades SET status = 'cancelled' WHERE status = 'pending' AND id IN
           (SELECT t.trade_id FROM trade_items t JOIN inventory i ON i.id = t.inventory_id WHERE i.item_id = ?)`, id),
    q(db, "DELETE FROM items WHERE id = ?", id),
  ])
  return json({ success: true })
})

/** Take someone's listing off the market; the item stays in their inventory */
admin.delete("/admin/listings/:id", adminOnly, async (c) => {
  const db = c.env.DB
  const listing = await one(db,
    "SELECT l.*, i.name FROM listings l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.status = 'active'", c.req.param("id"))
  need(listing, 404, "Listing not found or no longer active")
  await db.batch([
    q(db, "UPDATE listings SET status = 'cancelled' WHERE id = ?", listing.id),
    notify(db, listing.seller_id, "announcement", "Listing removed", `An admin removed your ${listing.name} listing. The item is still in your inventory.`),
  ])
  live(c, "notify", {}, listing.seller_id)
  return json({ success: true })
})

/** Is the Tatum key set, and do the receiving addresses work? Run before real money is sent. */
admin.get("/admin/payments/test", adminOnly, async (c) => {
  if (!(await apiKey(c.env))) return json({ key: "missing: paste your Tatum API key above and save it" })
  const addresses = await setting(c.env.DB, "deposit_addresses", {})
  return json({ key: "set", ...(await selfTest(c.env, addresses)) })
})

/** Take items out of a player's inventory by hand. count = how many copies, or "all". */
admin.post("/admin/users/:id/remove-items", adminOnly, async (c) => {
  const db = c.env.DB
  const { item_id, count } = await body(c)
  const n = count === "all" ? 100000 : Math.floor(Number(count ?? 1))
  need(item_id && n >= 1, 400, "Pick an item and how many to remove")
  const user = await one(db, "SELECT id FROM users WHERE id = ?", c.req.param("id"))
  need(user, 404, "User not found")
  const item = await one(db, "SELECT name FROM items WHERE id = ?", item_id)
  need(item, 404, "Item not found")
  const pick = "SELECT id FROM inventory WHERE user_id = ?1 AND item_id = ?2 ORDER BY obtained_at DESC LIMIT ?3"
  const owned = await one(db, "SELECT COUNT(*) AS n FROM (" + pick + ")", user.id, item_id, n)
  need(owned.n > 0, 404, "They don't own that item")
  await db.batch([
    // pending trades must not survive with an item missing, and listings of it go with it
    q(db, `UPDATE trades SET status = 'cancelled' WHERE status = 'pending' AND id IN
           (SELECT trade_id FROM trade_items WHERE inventory_id IN (${pick}))`, user.id, item_id, n),
    q(db, `DELETE FROM inventory WHERE id IN (${pick})`, user.id, item_id, n),
    notify(db, user.id, "announcement", "Items removed", `An admin removed ${owned.n} ${item.name} from your inventory.`),
  ])
  live(c, "notify", {}, user.id)
  return json({ success: true, removed: owned.n })
})

/** Whether a Tatum key is stored. The key itself is never sent back to a browser. */
admin.get("/admin/payments/key", adminOnly, async (c) => {
  const saved = await setting<string>(c.env.DB, "tatum_api_key", "")
  const source = c.env.TATUM_API_KEY ? "secret" : saved ? "settings" : null
  const active = c.env.TATUM_API_KEY || saved
  return json({ source, hint: active ? "••••" + active.slice(-4) : null })
})

/** Save (or, with an empty key, remove) the Tatum key. Only from the website, never with an API key. */
admin.post("/admin/payments/key", adminOnly, async (c) => {
  need(!c.var.user.via_key, 403, "The Tatum key can only be changed from the website")
  const key = String((await body(c)).key ?? "").trim()
  if (!key) {
    await run(c.env.DB, "DELETE FROM game_settings WHERE key = 'tatum_api_key'")
    return json({ success: true })
  }
  need(/^[\w.\-]{8,200}$/.test(key), 400, "That doesn't look like a Tatum API key")
  await setSetting(c.env.DB, "tatum_api_key", key).run()
  return json({ success: true })
})

/** Everything editable on the Site tab. Secrets are never sent back, only whether they are set. */
admin.get("/admin/config", adminOnly, async (c) => {
  const secrets: Record<string, { set: boolean; hint: string | null }> = {}
  for (const f of FIELDS.filter((f) => f.type === "secret")) {
    const saved = (await setting<string>(c.env.DB, f.key, "")) || (f.key === "discord_webhook_url" ? c.env.DISCORD_WEBHOOK_URL ?? "" : "")
    secrets[f.key] = { set: !!saved, hint: saved ? "••••" + saved.slice(-4) : null }
  }
  return json({ values: await config(c.env.DB), secrets })
})

admin.post("/admin/config", adminOnly, async (c) => {
  const { key, value } = await body(c)
  const field = FIELD[key]
  need(field, 400, "Unknown setting")
  if (field.type === "secret") need(!c.var.user.via_key, 403, "This can only be changed from the website")
  const checked = checkField(field, value)
  need(checked.error === undefined, 400, checked.error ?? "")
  if (field.type === "secret" && checked.value === "") await run(c.env.DB, "DELETE FROM game_settings WHERE key = ?", key)
  else await setSetting(c.env.DB, key, checked.value).run()
  return json({ success: true })
})
