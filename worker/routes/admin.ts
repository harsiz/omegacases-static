import { adminOnly } from "../auth"
import { all, body, json, live, need, notify, one, q, router, setSetting } from "../lib"
import { saveImage } from "./social"

export const admin = router()
const RARITIES = ["Common", "Uncommon", "Rare", "Legendary", "Omega"]
const SETTINGS = ["rarity_price_caps", "case_prices", "banner", "payments_paused"]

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
