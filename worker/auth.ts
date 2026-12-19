import { createMiddleware } from "hono/factory"
import { randomHex, sha256Hex } from "../shared/fair"
import { body, hub, json, need, one, run, router, safeUser, Fail, type AppEnv, type Env, type User } from "./lib"

export async function userFromToken(env: Env, token: string | undefined | null): Promise<User | null> {
  if (!token) return null
  return one<User>(env.DB, "SELECT * FROM users WHERE session_token = ?", sha256Hex(token))
}

export const bearer = (req: Request) => req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1].trim()

/** The signed-in user comes from the session token, never from a user_id the client sends */
export const auth = createMiddleware<AppEnv>(async (c, next) => {
  const user = await userFromToken(c.env, bearer(c.req.raw))
  need(user, 401, "Please sign in")
  c.set("user", user)
  await next()
})

export const adminOnly = createMiddleware<AppEnv>(async (c, next) => {
  const user = await userFromToken(c.env, bearer(c.req.raw))
  need(user, 401, "Please sign in")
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
  const name = checkUsername(username)
  need(typeof password === "string" && password.length >= 6 && password.length <= 200, 400, "Password must be at least 6 characters")
  need(!(await one(c.env.DB, "SELECT 1 FROM users WHERE username = ?", name)), 409, "Username already taken")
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
  if (!user || !(await hub(c.env).checkPassword(password, user.password))) {
    throw new Fail(401, "Invalid username or password")
  }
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
