// Developer apps and the OAuth-style API third parties use to act for a player
import { randomHex } from "../../shared/fair"
import { auth } from "../auth"
import { all, body, json, live, money, need, notify, one, q, router, run, type C } from "../lib"
import { openCase } from "./games"
import { buyListing } from "./market"

export const developer = router()

const withScopes = <T extends { scopes: string }>(row: T) => ({ ...row, scopes: JSON.parse(row.scopes) as string[] })

developer.get("/developer/apps", auth, async (c) =>
  json((await all(c.env.DB, "SELECT * FROM oauth_apps WHERE user_id = ? ORDER BY created_at DESC", c.var.user.id)).map(withScopes)))

developer.post("/developer/apps", auth, async (c) => {
  const { name, scopes } = await body(c)
  need(typeof name === "string" && name.trim(), 400, "name required")
  const app = await one(c.env.DB, "INSERT INTO oauth_apps (user_id, name, client_id, client_secret, scopes) VALUES (?, ?, ?, ?, ?) RETURNING *",
    c.var.user.id, name.trim().slice(0, 60), randomHex(12), randomHex(24), JSON.stringify(Array.isArray(scopes) ? scopes : []))
  return json(withScopes(app))
})

developer.delete("/developer/apps/:id", auth, async (c) => {
  await run(c.env.DB, "DELETE FROM oauth_apps WHERE id = ? AND user_id = ?", c.req.param("id"), c.var.user.id)
  return json({ ok: true })
})

developer.get("/oauth/app", async (c) => {
  const app = await one(c.env.DB,
    "SELECT a.name, a.scopes, u.username AS owner FROM oauth_apps a JOIN users u ON u.id = a.user_id WHERE a.client_id = ?", c.req.query("client_id") ?? "")
  need(app, 404, "App not found")
  return json(withScopes(app))
})

developer.post("/oauth/authorize", auth, async (c) => {
  const { client_id, redirect_uri, scope, state, accept } = await body(c)
  let url: URL
  try { url = new URL(redirect_uri) } catch { return json({ error: "Invalid redirect_uri" }, 400) }
  need(url.protocol === "https:" || url.protocol === "http:", 400, "redirect_uri must be http(s)")
  if (state) url.searchParams.set("state", state)
  if (!accept) {
    url.searchParams.set("error", "access_denied")
    return json({ redirect_url: url.toString() })
  }
  const app = await one(c.env.DB, "SELECT id, scopes FROM oauth_apps WHERE client_id = ?", client_id)
  need(app, 404, "App not found")
  const me = c.var.user
  const registered: string[] = JSON.parse(app.scopes)
  const requested = [...new Set(String(scope ?? "").split(",").map((s) => s.trim()).filter(Boolean))]
  need(requested.every((s) => registered.includes(s)), 400, "This app is not registered for some of those permissions")
  const token = randomHex(32)
  await run(c.env.DB, "INSERT INTO oauth_tokens (app_id, user_id, token, scopes) VALUES (?, ?, ?, ?)", app.id, me.id, token, JSON.stringify(requested))
  url.searchParams.set("token", token)
  if (requested.includes("read_id")) url.searchParams.set("user_id", me.id)
  if (requested.includes("read_username")) url.searchParams.set("username", me.username)
  if (requested.includes("read_balance")) url.searchParams.set("balance", String(me.balance))
  return json({ redirect_url: url.toString() })
})

/** Resolve a third-party token and require a scope */
async function grant(c: C, token: unknown, scope?: string) {
  need(typeof token === "string" && token, 400, "token required")
  const row = await one(c.env.DB,
    "SELECT t.user_id, t.scopes, a.name AS app_name, a.user_id AS owner_id FROM oauth_tokens t JOIN oauth_apps a ON a.id = t.app_id JOIN users u ON u.id = t.user_id WHERE t.token = ? AND u.banned = 0", token)
  need(row, 401, "Invalid or revoked token")
  const tok = withScopes(row)
  if (scope) need(tok.scopes.includes(scope), 403, `Token does not have ${scope} scope`)
  c.executionCtx.waitUntil(run(c.env.DB, "UPDATE oauth_tokens SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE token = ?", token))
  return tok
}

developer.get("/oauth/me", async (c) => {
  const tok = await grant(c, c.req.query("token"))
  const user = await one(c.env.DB, "SELECT id, username, balance FROM users WHERE id = ?", tok.user_id)
  const out: Record<string, unknown> = {}
  if (tok.scopes.includes("read_id")) out.user_id = user.id
  if (tok.scopes.includes("read_username")) out.username = user.username
  if (tok.scopes.includes("read_balance")) out.balance = user.balance
  return json(out)
})

developer.post("/oauth/cases/open", async (c) => {
  const { token, client_seed } = await body(c)
  const tok = await grant(c, token, "write_cases")
  return json(await openCase(c, tok.user_id, client_seed))
})

developer.post("/oauth/listings/buy", async (c) => {
  const { token, listing_id } = await body(c)
  const tok = await grant(c, token, "buy_listing")
  return json({ ok: true, ...(await buyListing(c, tok.user_id, listing_id)) })
})

developer.post("/oauth/notify", async (c) => {
  const b = await body(c)
  need(b.title && b.body, 400, "token, title, and body required")
  const tok = await grant(c, b.token, "notify")
  await notify(c.env.DB, tok.user_id, "announcement", `${tok.app_name}: ${String(b.title).slice(0, 80)}`, String(b.body).slice(0, 500)).run()
  live(c, "notify", {}, tok.user_id)
  return json({ ok: true })
})

developer.post("/oauth/spend", async (c) => {
  const db = c.env.DB
  const { token, amount } = await body(c)
  const tok = await grant(c, token, "spend_balance")
  const spend = money(amount)
  const user = await one(db, "SELECT balance FROM users WHERE id = ?", tok.user_id)
  need(user.balance >= spend, 402, "Insufficient balance")
  const label = `$${spend.toFixed(2)}`
  await db.batch([
    q(db, "UPDATE users SET balance = ROUND(balance - ?, 2) WHERE id = ?", spend, tok.user_id),
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", spend, tok.owner_id),
    notify(db, tok.user_id, "oauth_spend", `${tok.app_name} spent ${label}`, `${tok.app_name} has spent ${label} from your balance.`),
    ...(tok.owner_id === tok.user_id ? [] : [
      notify(db, tok.owner_id, "oauth_spend", `Received ${label} via ${tok.app_name}`, `A user redeemed ${label} through ${tok.app_name}.`),
    ]),
  ])
  live(c, "notify", {}, tok.user_id)
  return json({ ok: true, spent: spend, new_balance: Math.round((user.balance - spend) * 100) / 100 })
})
