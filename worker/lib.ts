import { Hono, type Context } from "hono"
import type { Hub } from "./hub"

export type Env = {
  DB: D1Database
  HUB: DurableObjectNamespace<Hub>
  ASSETS: Fetcher
  // all optional, set in the Cloudflare dashboard
  TATUM_API_KEY?: string
  DISCORD_WEBHOOK_URL?: string
}

export type User = {
  id: string; username: string; password: string; profile_picture: string | null
  balance: number; zites_balance: number; admin: number; plus: number
  cases: number; cases_remaining: number; session_token: string | null; created_at: string
  banned: number; last_daily: string | null
  /** set when the request used an API key */
  via_key?: boolean; can_write?: boolean
}

export type AppEnv = { Bindings: Env; Variables: { user: User } }
export type C = Context<AppEnv>
export const router = () => new Hono<AppEnv>()

/** Error with an HTTP status; the app error handler turns it into { error } */
export class Fail extends Error {
  constructor(public status: 400 | 401 | 402 | 403 | 404 | 409 | 413 | 429 | 500 | 502 | 503, message: string) {
    super(message)
  }
}
export function need(cond: unknown, status: Fail["status"], message: string): asserts cond {
  if (!cond) throw new Fail(status, message)
}

// SQLite stores booleans as 0/1, the UI expects real booleans
const BOOLS = new Set(["admin", "plus", "limited_time", "exclusive", "read", "banned", "can_write"])
export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  const body = JSON.stringify(data, (k, v) => (BOOLS.has(k) && typeof v === "number" ? !!v : v))
  return new Response(body, { status, headers: { "Content-Type": "application/json", ...headers } })
}

export async function body<T = Record<string, any>>(c: C): Promise<T> {
  try {
    const b = await c.req.json()
    need(b && typeof b === "object", 400, "Invalid JSON")
    return b as T
  } catch {
    throw new Fail(400, "Invalid JSON")
  }
}

export const q = (db: D1Database, sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args)
export const all = async <T = any>(db: D1Database, sql: string, ...args: unknown[]) =>
  (await q(db, sql, ...args).all<T>()).results
export const one = <T = any>(db: D1Database, sql: string, ...args: unknown[]) => q(db, sql, ...args).first<T>()
/** An item drops when it is switched on, or its start time has passed, and its end time has not */
export const IN_CASES = "(limited_time = 0 OR available_from <= strftime('%Y-%m-%dT%H:%M:%fZ','now')) AND (available_until IS NULL OR available_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))"

export const run = (db: D1Database, sql: string, ...args: unknown[]) => q(db, sql, ...args).run()

/** Replaces PostgREST style embeds: rows[i][as] = row of `table` whose id is rows[i][fk] */
export async function attach(db: D1Database, rows: any[], as: string, fk: string, table: string, cols: string) {
  const ids = [...new Set(rows.map((r) => r[fk]).filter(Boolean))]
  const found = ids.length
    ? await all(db, `SELECT ${cols} FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))
    : []
  const map = new Map(found.map((f: any) => [f.id, f]))
  for (const r of rows) r[as] = map.get(r[fk]) ?? null
  return rows
}

export const PUBLIC_USER = "id, username, profile_picture, plus"

export function safeUser(u: User) {
  const { password: _p, session_token: _s, via_key: _k, can_write: _w, ...rest } = u
  return rest
}

/** A positive dollar amount rounded to cents, or a 400 */
export function money(v: unknown, label = "Amount"): number {
  const n = Math.round(Number(v) * 100) / 100
  need(Number.isFinite(n) && n > 0 && n <= 1_000_000, 400, `${label} must be a positive number`)
  return n
}

export async function setting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await one<{ value: string }>(db, "SELECT value FROM game_settings WHERE key = ?", key)
  if (!row) return fallback
  try { return JSON.parse(row.value) as T } catch { return fallback }
}

export const setSetting = (db: D1Database, key: string, value: unknown) =>
  q(db,
    "INSERT INTO game_settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
    key, JSON.stringify(value))

export const notify = (db: D1Database, userId: string, type: string, title: string, bodyText: string, link: string | null = null) =>
  q(db, "INSERT INTO notifications (user_id, type, title, body, link) VALUES (?, ?, ?, ?, ?)", userId, type, title, bodyText, link)

/** Push a realtime event to browsers. `to` limits delivery to one signed-in user. */
export function live(c: { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } }, topic: string, data: unknown = {}, to?: string) {
  c.executionCtx.waitUntil(hub(c.env).publish(topic, data, to).catch(() => {}))
}
export const hub = (env: Env) => env.HUB.get(env.HUB.idFromName("main"))

export function discord(c: { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } }, content: string, fields: [string, string][] = []) {
  c.executionCtx.waitUntil((async () => {
    const url = c.env.DISCORD_WEBHOOK_URL || (await setting<string>(c.env.DB, "discord_webhook_url", ""))
    if (!url) return
    await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content,
      allowed_mentions: { parse: [] },
      embeds: fields.length ? [{ color: 0x43a047, fields: fields.map(([name, value]) => ({ name, value: value.slice(0, 900) || "-" })) }] : undefined,
    }),
    })
  })().catch(() => {}))
}
