import { createMiddleware } from "hono/factory"
import { randomHex, sha256Hex } from "../shared/fair"
import { config } from "./config"
import { body, hub, json, need, one, run, router, safeUser, Fail, type AppEnv, type C, type Env, type User } from "./lib"

export async function userFromToken(env: Env, token: string | undefined | null): Promise<User | null> {
  if (!token) return null
  if (!token.startsWith("oc_")) return one<User>(env.DB, "SELECT * FROM users WHERE session_token = ? AND banned = 0", sha256Hex(token))
  const row = await one<any>(env.DB,
    "SELECT u.*, k.can_write, k.id AS key_id FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ? AND u.banned = 0", sha256Hex(token))
  if (!row) return null
  await run(env.DB, "UPDATE api_keys SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", row.key_id)
  const { key_id: _k, ...user } = row
  return { ...user, via_key: true, can_write: !!row.can_write }
}

/** API keys can never touch passwords, keys, money going in or out, or third-party access */
const KEY_FORBIDDEN = /^\/api\/(auth|keys|connections|payments|developer|oauth)(\/|$)/

async function signedIn({ env, req }: C): Promise<User> {
  const user = await userFromToken(env, bearer(req.raw))
  need(user, 401, "Please sign in")
  if (user.via_key) {
    // req.path is the decoded path the router matched, so %-encoding can't slip past
    need(!KEY_FORBIDDEN.test(req.path), 403, "API keys cannot do this")
    need(user.can_write || req.method === "GET", 403, "This API key is read-only")
  }
  return user
}

export const bearer = (req: Request) => req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1].trim()

/** The signed-in user comes from the token, never from a user_id the client sends */
export const auth = createMiddleware<AppEnv>(async (c, next) => {
  c.set("user", await signedIn(c))
  await next()
})

export const adminOnly = createMiddleware<AppEnv>(async (c, next) => {
  const user = await signedIn(c)
  need(user.admin, 403, "Admins only")
  c.set("user", user)
  await next()
})

export function checkUsername(name: unknown): string {
  const n = String(name ?? "").trim()
  need(/^[A-Za-z0-9_.-]{3,20}$/.test(n), 400, "Username must be 3-20 letters, numbers, _ . or -")
  return n
}

async function startSession(env: Env, userId: string) {
  const token = randomHex(48)
  await run(env.DB, "UPDATE users SET session_token = ? WHERE id = ?", sha256Hex(token), userId)
  return token
}

export const authRoutes = router()

authRoutes.post("/register", async (c) => {
  const { username, password } = await body(c)
  // the first account on a fresh site can always be made
  if (await one(c.env.DB, "SELECT 1 FROM users LIMIT 1")) need((await config(c.env.DB)).registration_open, 403, "New sign-ups are closed right now")
  const name = checkUsername(username)
  need(typeof password === "string" && password.length >= 6 && password.length <= 200, 400, "Password must be at least 6 characters")
  need(!(await one(c.env.DB, "SELECT 1 FROM users WHERE username = ?", name)), 409, "Username already taken")
  const ip = c.req.header("cf-connecting-ip")
  if (ip) need(await hub(c.env).allow(`register|${ip}`, 5, 60 * 60_000), 429, "Too many new accounts from your network")
  const hashed = await hub(c.env).hashPassword(password)
  // the very first account on a fresh site becomes the admin
  const user = await one<User>(c.env.DB,
    "INSERT INTO users (username, password, admin) VALUES (?, ?, NOT EXISTS (SELECT 1 FROM users)) RETURNING *",
    name, hashed)
  const token = await startSession(c.env, user!.id)
  return json({ user: safeUser(user!), session_token: token })
})

authRoutes.post("/login", async (c) => {
  const { username, password } = await body(c)
  need(typeof username === "string" && typeof password === "string", 400, "Username and password required")
  const user = await one<User>(c.env.DB, "SELECT * FROM users WHERE username = ?", username.trim())
  // slow down password guessing
  const attempt = `${c.req.header("cf-connecting-ip") ?? "local"}|${username.trim().toLowerCase()}`
  need(await hub(c.env).allow(attempt, 10, 10 * 60_000), 429, "Too many attempts, try again in a few minutes")
  if (!user || !(await hub(c.env).checkPassword(password, user.password))) {
    throw new Fail(401, "Invalid username or password")
  }
  need(!user.banned, 403, "This account is banned")
  const token = await startSession(c.env, user.id)
  return json({ user: safeUser(user), session_token: token })
})

authRoutes.post("/validate", async (c) => {
  const { user_id, session_token } = await body(c)
  const user = await userFromToken(c.env, session_token)
  if (!user || user.id !== user_id) return json({ valid: false }, 401)
  return json({ valid: true, user: safeUser(user) })
})

authRoutes.post("/logout", auth, async (c) => {
  await run(c.env.DB, "UPDATE users SET session_token = NULL WHERE id = ?", c.var.user.id)
  return json({ ok: true })
})
