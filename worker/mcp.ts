// Model Context Protocol server (stateless Streamable HTTP). Every tool is one call to the
// normal REST API with the caller's own API key, so permissions are identical to the website.
import { userFromToken, bearer } from "./auth"
import type { C } from "./lib"

type Args = Record<string, any>
type Tool = {
  description: string
  admin?: boolean
  write?: boolean
  input?: Record<string, "string" | "number" | "boolean">
  optional?: string[]
  call: (a: Args, me: { id: string }) => [method: string, path: string, body?: unknown]
}
const s = (v: unknown) => encodeURIComponent(String(v ?? ""))

export const TOOLS: Record<string, Tool> = {
  get_profile: { description: "Your balance, cases and account info", call: (_a, me) => ["GET", `/api/users?id=${me.id}`] },
  get_inventory: { description: "The items you own (1000 per page)", input: { page: "number" }, optional: ["page"], call: (a, me) => ["GET", `/api/inventory/${me.id}?page=${s(a.page || 0)}`] },
  search: { description: "Search items, players and listings", input: { query: "string" }, call: (a) => ["GET", `/api/search?query=${s(a.query)}`] },
  list_market: { description: "Active marketplace listings", input: { search: "string", page: "number" }, optional: ["search", "page"], call: (a) => ["GET", `/api/listings?search=${s(a.search)}&page=${s(a.page || 0)}`] },
  leaderboard: { description: "Top players", call: () => ["GET", "/api/leaderboard"] },
  claim_daily: { description: "Claim the daily free case", write: true, call: () => ["POST", "/api/daily", {}] },
  buy_cases: { description: "Buy a case pack (qty must match a shop pack)", write: true, input: { qty: "number" }, call: (a) => ["POST", "/api/cases/buy", { qty: a.qty }] },
  open_case: { description: "Open one case", write: true, call: () => ["POST", "/api/cases/open", {}] },
  sell_item: { description: "List an inventory item for sale", write: true, input: { inventory_id: "string", price: "number" }, call: (a) => ["POST", "/api/listings", { inventory_id: a.inventory_id, price: a.price }] },
  buy_listing: { description: "Buy a marketplace listing", write: true, input: { listing_id: "string" }, call: (a) => ["POST", `/api/listings/${s(a.listing_id)}`, {}] },
  cancel_listing: { description: "Cancel your own listing", write: true, input: { listing_id: "string" }, call: (a) => ["DELETE", `/api/listings/${s(a.listing_id)}`] },
  send_chat: { description: "Post in public chat", write: true, input: { content: "string" }, call: (a) => ["POST", "/api/messages", { type: "public", content: a.content }] },

  admin_stats: { description: "Site totals", admin: true, call: () => ["GET", "/api/admin/stats"] },
  admin_find_users: { description: "Find players", admin: true, input: { query: "string" }, optional: ["query"], call: (a) => ["GET", `/api/admin/users?query=${s(a.query)}`] },
  admin_grant: { description: "Add (or remove, if negative) balance and cases", admin: true, write: true, input: { username: "string", balance: "number", cases: "number" }, optional: ["balance", "cases"], call: (a) => ["POST", "/api/admin/grant", a] },
  admin_set_banned: { description: "Ban or unban a player", admin: true, write: true, input: { user_id: "string", banned: "boolean" }, call: (a) => ["PATCH", `/api/admin/users/${s(a.user_id)}`, { banned: a.banned }] },
  admin_withdrawals: { description: "Pending withdrawal requests", admin: true, call: () => ["GET", "/api/admin/withdrawals"] },
  admin_resolve_withdrawal: { description: "Mark a withdrawal processed, or rejected (refunds the player)", admin: true, write: true, input: { id: "string", status: "string" }, call: (a) => ["POST", `/api/admin/withdrawals/${s(a.id)}`, { status: a.status }] },
  admin_create_item: { description: "Add a new item to cases", admin: true, write: true, input: { name: "string", image_url: "string", rarity: "string", likelihood: "number", market_price: "number" }, call: (a) => ["POST", "/api/admin/items", a] },
  admin_set_banner: { description: "Set the site banner (empty text hides it)", admin: true, write: true, input: { text: "string", color: "string" }, optional: ["color"], call: (a) => ["POST", "/api/admin/settings", { key: "banner", value: { text: a.text, color: a.color || "#1565c0" } }] },
}

const schema = (t: Tool) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(t.input ?? {}).map(([k, type]) => [k, { type }])),
  required: Object.keys(t.input ?? {}).filter((k) => !t.optional?.includes(k)),
})

export async function mcp(c: C, dispatch: (req: Request) => Response | Promise<Response>) {
  const key = bearer(c.req.raw)
  const me = key?.startsWith("oc_") ? await userFromToken(c.env, key) : null
  if (!me) return c.json({ error: "Create an API key in Settings and send it as a Bearer token" }, 401)
  const msg = (await c.req.json().catch(() => null)) as { id?: unknown; method?: unknown; params?: any } | null
  if (!msg || typeof msg.method !== "string") return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }, 400)
  if (msg.id === undefined) return c.body(null, 202)

  const reply = (result: unknown) => c.json({ jsonrpc: "2.0", id: msg.id, result })
  const fail = (code: number, message: string) => c.json({ jsonrpc: "2.0", id: msg.id, error: { code, message } })
  const allowed = Object.entries(TOOLS).filter(([, t]) => (!t.admin || me.admin) && (!t.write || me.can_write))

  switch (msg.method) {
    case "initialize":
      return reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "omegacases", version: "3.0.0" } })
    case "ping":
      return reply({})
    case "tools/list":
      return reply({ tools: allowed.map(([name, t]) => ({ name, description: t.description, inputSchema: schema(t), annotations: { readOnlyHint: !t.write } })) })
    case "tools/call": {
      const tool = allowed.find(([name]) => name === msg.params?.name)?.[1]
      if (!tool) return fail(-32602, "Unknown tool, or this key is not allowed to use it")
      const [method, path, payload] = tool.call(msg.params.arguments ?? {}, me)
      const res = await dispatch(new Request(new URL(path, c.req.url), {
        method,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }))
      return reply({ content: [{ type: "text", text: await res.text() }], isError: !res.ok })
    }
    default:
      return fail(-32601, "Method not found")
  }
}
