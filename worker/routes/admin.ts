import { adminOnly } from "../auth"
import { all, body, hub, json, live, need, notify, one, q, router, setSetting } from "../lib"
import { saveImage } from "./social"

export const admin = router()
const RARITIES = ["Common", "Uncommon", "Rare", "Legendary", "Omega"]
const SETTINGS = ["rarity_price_caps", "case_prices", "banner", "payments_paused", "daily_cases", "buyer_protection"]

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
  const { banned, password } = await body(c)
  const user = await one(db, "SELECT id, admin FROM users WHERE id = ?", c.req.param("id"))
  need(user, 404, "User not found")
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

admin.patch("/admin/items/:id", adminOnly, async (c) => {
  const b = await body(c)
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
