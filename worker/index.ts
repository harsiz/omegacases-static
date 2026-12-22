import { authRoutes, userFromToken } from "./auth"
import { Fail, hub, json, live, one, router, type Env } from "./lib"
import { mcp, MCP_HELP } from "./mcp"
import { account } from "./routes/account"
import { admin } from "./routes/admin"
import { developer } from "./routes/developer"
import { games } from "./routes/games"
import { market } from "./routes/market"
import { mining, sweepPools } from "./routes/mining"
import { payments, sweepDeposits } from "./routes/money"
import { sweepItems } from "./routes/admin"
import { social } from "./routes/social"
import { insights } from "./routes/insights"
import { site } from "./routes/site"
import { support } from "./routes/support"

export { Hub } from "./hub"

const app = router()

// tell open browsers that something changed, so they stop reusing what they loaded earlier
app.use("/api/*", async (c, next) => {
  await next()
  if (c.req.method !== "GET" && c.res.status < 400 && !c.req.path.startsWith("/api/auth/")) live(c, "changed")
})

app.route("/api/auth", authRoutes)
for (const routes of [games, market, social, mining, payments, developer, account, admin, support, insights, site]) app.route("/api", routes)

// realtime; signed-in browsers pass their token as a WebSocket subprotocol, never in the URL
app.get("/ws", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") return c.text("Expected a WebSocket", 426)
  const token = c.req.header("Sec-WebSocket-Protocol")?.split(",")[1]?.trim()
  const user = await userFromToken(c.env, token)
  const headers = new Headers(c.req.raw.headers)
  headers.set("x-who", JSON.stringify(user ? { id: user.id, username: user.username } : null))
  return hub(c.env).fetch(new Request(c.req.raw, { headers }))
})

app.post("/mcp", (c) => mcp(c, (req) => app.fetch(req, c.env, c.executionCtx)))
app.get("/mcp", (c) => c.json({ ...MCP_HELP, connect: { ...MCP_HELP.connect, url: new URL("/mcp", c.req.url).href } }))

app.get("/files/:id", async (c) => {
  const cache = (caches as unknown as { default: Cache }).default
  const hit = await cache.match(c.req.raw)
  if (hit) return hit
  const file = await one<{ type: string; data: number[] }>(c.env.DB, "SELECT type, data FROM files WHERE id = ?", c.req.param("id"))
  if (!file) return c.text("Not found", 404)
  const res = new Response(new Uint8Array(file.data), {
    headers: { "Content-Type": file.type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  })
  c.executionCtx.waitUntil(cache.put(c.req.raw, res.clone()))
  return res
})

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404))

app.onError((err) => {
  if (err instanceof Fail) return json({ error: err.message }, err.status)
  // database safety nets
  const m = String(err.message)
  if (m.includes("CHECK constraint")) return json({ error: "Not enough balance or cases" }, 402)
  if (m.includes("stale")) return json({ error: "That was already processed, please refresh" }, 409)
  if (m.includes("NOT NULL constraint failed: inventory.user_id")) return json({ error: "That item has changed hands" }, 409)
  if (m.includes("UNIQUE constraint")) return json({ error: "Someone else got there first" }, 409)
  console.error(err)
  return json({ error: "Something went wrong" }, 500)
})

export default {
  fetch: app.fetch,
  scheduled: (_event: ScheduledController, env: Env, ctx: ExecutionContext) => ctx.waitUntil(Promise.all([sweepPools(env), sweepDeposits(env, ctx), sweepItems(env.DB)])),
} satisfies ExportedHandler<Env>
