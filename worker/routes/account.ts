// Daily free case, password, personal API keys and connected apps
import { randomHex, sha256Hex } from "../../shared/fair"
import { auth } from "../auth"
import { all, body, hub, json, need, one, q, router, run, setting } from "../lib"

export const account = router()
const DAY = 864e5

account.get("/daily", auth, async (c) => {
  const cases = await setting(c.env.DB, "daily_cases", 1)
  const next = c.var.user.last_daily ? Date.parse(c.var.user.last_daily) + DAY : 0
  return json({ cases, ready: cases > 0 && Date.now() >= next, next_at: next ? new Date(next).toISOString() : null })
})

account.post("/daily", auth, async (c) => {
  const cases = await setting(c.env.DB, "daily_cases", 1)
  need(cases > 0, 400, "Daily cases are turned off")
  // the WHERE clause makes double claims impossible
  const row = await one(c.env.DB,
    "UPDATE users SET cases_remaining = cases_remaining + ?, last_daily = ? WHERE id = ? AND (last_daily IS NULL OR last_daily <= ?) RETURNING cases_remaining",
    cases, new Date().toISOString(), c.var.user.id, new Date(Date.now() - DAY).toISOString())
  need(row, 429, "Already claimed, come back tomorrow")
  return json({ cases, cases_remaining: row.cases_remaining })
})

account.post("/auth/password", auth, async (c) => {
  const { current, password } = await body(c)
  need(typeof current === "string" && (await hub(c.env).checkPassword(current, c.var.user.password)), 403, "Current password is wrong")
  need(typeof password === "string" && password.length >= 6 && password.length <= 200, 400, "Password must be at least 6 characters")
  const token = randomHex(48)
  const db = c.env.DB
  // a new password signs out every other session and revokes API keys
  await db.batch([
    q(db, "UPDATE users SET password = ?, session_token = ? WHERE id = ?", await hub(c.env).hashPassword(password), sha256Hex(token), c.var.user.id),
    q(db, "DELETE FROM api_keys WHERE user_id = ?", c.var.user.id),
  ])
  return json({ session_token: token })
})

account.get("/keys", auth, async (c) =>
  json(await all(c.env.DB, "SELECT id, name, prefix, can_write, last_used_at, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC", c.var.user.id)))

account.post("/keys", auth, async (c) => {
  const { name, can_write } = await body(c)
  const count = await one(c.env.DB, "SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ?", c.var.user.id)
  need(count.n < 5, 400, "You can have up to 5 keys")
  const key = `oc_${randomHex(24)}`
  await run(c.env.DB, "INSERT INTO api_keys (user_id, name, key_hash, prefix, can_write) VALUES (?, ?, ?, ?, ?)",
    c.var.user.id, String(name || "My key").slice(0, 40), sha256Hex(key), key.slice(0, 9), can_write ? 1 : 0)
  return json({ key })
})

account.delete("/keys/:id", auth, async (c) => {
  await run(c.env.DB, "DELETE FROM api_keys WHERE id = ? AND user_id = ?", c.req.param("id"), c.var.user.id)
  return json({ ok: true })
})

account.get("/connections", auth, async (c) => {
  const rows = await all(c.env.DB,
    "SELECT t.id, t.scopes, t.created_at, t.last_used_at, a.name FROM oauth_tokens t JOIN oauth_apps a ON a.id = t.app_id WHERE t.user_id = ? ORDER BY t.created_at DESC", c.var.user.id)
  return json(rows.map((r) => ({ ...r, scopes: JSON.parse(r.scopes) })))
})

account.delete("/connections/:id", auth, async (c) => {
  await run(c.env.DB, "DELETE FROM oauth_tokens WHERE id = ? AND user_id = ?", c.req.param("id"), c.var.user.id)
  return json({ ok: true })
})
