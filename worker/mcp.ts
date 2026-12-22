// Model Context Protocol server (stateless Streamable HTTP). Every tool is one call to the
// normal REST API with the caller's own API key, so permissions are identical to the website.
import { userFromToken, bearer } from "./auth"
import type { C } from "./lib"

type Args = Record<string, any>
type Kind = "string" | "number" | "boolean" | "any"
/** One argument: its type and a plain-English hint the assistant reads */
type Param = { type: Kind; hint: string; options?: string[]; optional?: boolean }
type Tool = {
  description: string
  admin?: boolean
  write?: boolean
  input?: Record<string, Param>
  call: (a: Args, me: { id: string }) => [method: string, path: string, body?: unknown]
}
const s = (v: unknown) => encodeURIComponent(String(v ?? ""))
const str = (hint: string, optional = false): Param => ({ type: "string", hint, optional })
const num = (hint: string, optional = false): Param => ({ type: "number", hint, optional })
const RARITIES = ["Common", "Uncommon", "Rare", "Legendary", "Omega"]

export const MCP_VERSION = "3.6.0"

const INSTRUCTIONS = `This is the MCP server of an OmegaCases website: a game where players open cases to win items, trade them on a marketplace, and earn money.
Words: "balance" is dollars, "cases" are what players spend to open a case, "items" have a rarity (${RARITIES.join(", ")}), "Zites" is the mining currency.
Start with get_profile (or admin_stats for admins) to confirm the connection works.
Tools marked read-only never change anything. Tools that change things are only offered when the API key was created with "allow actions".
Admin tools are only offered when the key belongs to an admin account.
Always ask the user before anything that spends money, deletes items, bans someone or gives out balance, and repeat back what you are about to do.
Never print the API key. Keys can never withdraw money, change passwords or reveal secret settings.`

export const TOOLS: Record<string, Tool> = {
  // --- for every player ---------------------------------------------------------------------
  get_profile: { description: "Read-only. Your username, balance (dollars), cases left, and whether you are an admin. Call this first to check the connection.", call: (_a, me) => ["GET", `/api/users?id=${me.id}`] },
  get_inventory: { description: "Read-only. The items you own, newest first, 1000 per page, with how much they are worth.", input: { page: num("Page number, starting at 0", true) }, call: (a, me) => ["GET", `/api/inventory/${me.id}?page=${s(a.page || 0)}`] },
  search: { description: "Read-only. Search items, players and listings by name.", input: { query: str("Part of a name, e.g. \"dominus\"") }, call: (a) => ["GET", `/api/search?query=${s(a.query)}`] },
  list_market: { description: "Read-only. Active marketplace listings (items other players are selling), cheapest first.", input: { search: str("Only show items whose name contains this", true), page: num("Page number, starting at 0", true) }, call: (a) => ["GET", `/api/listings?search=${s(a.search)}&page=${s(a.page || 0)}`] },
  leaderboard: { description: "Read-only. The top players by value.", call: () => ["GET", "/api/leaderboard"] },
  claim_daily: { description: "Claim today's free case. Works once per day.", write: true, call: () => ["POST", "/api/daily", {}] },
  buy_cases: { description: "Spend balance on a pack of cases. Use a pack size the shop actually sells (see the shop prices).", write: true, input: { qty: num("Number of cases in the pack, e.g. 1, 5 or 10") }, call: (a) => ["POST", "/api/cases/buy", { qty: a.qty }] },
  open_case: { description: "Open one case you own and win a random item. Uses up one case.", write: true, call: () => ["POST", "/api/cases/open", {}] },
  sell_item: { description: "Put one of your items on the marketplace. Get inventory_id from get_inventory (the inventory row, not the item).", write: true, input: { inventory_id: str("The id of the inventory row from get_inventory"), price: num("Asking price in dollars") }, call: (a) => ["POST", "/api/listings", { inventory_id: a.inventory_id, price: a.price }] },
  buy_listing: { description: "Buy a marketplace listing with your balance. Buyer protection adds a small fee.", write: true, input: { listing_id: str("The listing id from list_market") }, call: (a) => ["POST", `/api/listings/${s(a.listing_id)}`, {}] },
  cancel_listing: { description: "Take one of your own listings off the marketplace. The item returns to your inventory.", write: true, input: { listing_id: str("The listing id from list_market") }, call: (a) => ["DELETE", `/api/listings/${s(a.listing_id)}`] },
  send_chat: { description: "Post a message in the public chat as yourself.", write: true, input: { content: str("The message text") }, call: (a) => ["POST", "/api/messages", { type: "public", content: a.content }] },

  // --- admins only ----------------------------------------------------------------------------
  admin_stats: { description: "Read-only. Site totals: players, money in the system, items, open withdrawals.", admin: true, call: () => ["GET", "/api/admin/stats"] },
  admin_find_users: { description: "Read-only. Find players by username. Leave the query empty to list the newest.", admin: true, input: { query: str("Part of a username", true) }, call: (a) => ["GET", `/api/admin/users?query=${s(a.query)}`] },
  admin_grant: { description: "Give a player balance and/or cases. Use negative numbers to take them back. The player gets a notification.", admin: true, write: true, input: { username: str("Exact username"), balance: num("Dollars to add (negative removes)", true), cases: num("Whole number of cases to add (negative removes)", true) }, call: (a) => ["POST", "/api/admin/grant", { username: a.username, balance: a.balance, cases: a.cases }] },
  admin_set_banned: { description: "Ban or unban a player. A banned player cannot sign in.", admin: true, write: true, input: { user_id: str("The player's id from admin_find_users"), banned: { type: "boolean", hint: "true to ban, false to unban" } }, call: (a) => ["PATCH", `/api/admin/users/${s(a.user_id)}`, { banned: a.banned }] },
  admin_withdrawals: { description: "Read-only. Withdrawal requests waiting to be paid out.", admin: true, call: () => ["GET", "/api/admin/withdrawals"] },
  admin_resolve_withdrawal: { description: "Close a withdrawal request. \"processed\" means you paid it. \"rejected\" gives the money back to the player. Only choose processed after the money was really sent.", admin: true, write: true, input: { id: str("The withdrawal id from admin_withdrawals"), status: { type: "string", hint: "processed or rejected", options: ["processed", "rejected"] } }, call: (a) => ["POST", `/api/admin/withdrawals/${s(a.id)}`, { status: a.status }] },
  admin_list_items: { description: "Read-only. Every item in the game with its id, rarity, drop chance (likelihood), price, and whether it is currently in cases.", admin: true, call: () => ["GET", "/api/admin/items"] },
  admin_create_item: { description: "Add a new item to the cases. The image must already be a web address (https://...).", admin: true, write: true, input: { name: str("Item name"), image_url: str("Web address of the picture"), rarity: { type: "string", hint: RARITIES.join(", "), options: RARITIES }, likelihood: num("Drop chance weight. Bigger drops more often. 0 never drops"), market_price: num("Starting value in dollars", true) }, call: (a) => ["POST", "/api/admin/items", { name: a.name, image_url: a.image_url, rarity: a.rarity, likelihood: a.likelihood, market_price: a.market_price }] },
  admin_update_item: { description: "Change an item: its drop chance, price, whether it is in cases, or a time window. For a limited-time item set available_from (starts dropping) and/or available_until (stops dropping) as dates like 2026-12-31T18:00:00Z, or null to clear.", admin: true, write: true, input: { item_id: str("The item id from admin_list_items"), likelihood: num("New drop chance weight", true), market_price: num("New price in dollars", true), in_cases: { type: "boolean", hint: "false takes it out of cases, true puts it back", optional: true }, available_from: { type: "any", hint: "Start date (ISO) or null", optional: true }, available_until: { type: "any", hint: "End date (ISO) or null", optional: true } }, call: (a) => {
    const b: Args = {}
    for (const k of ["likelihood", "market_price", "available_from", "available_until"]) if (a[k] !== undefined) b[k] = a[k]
    // the website calls "out of cases" limited_time
    if (typeof a.in_cases === "boolean") b.limited_time = !a.in_cases
    return ["PATCH", `/api/admin/items/${s(a.item_id)}`, b]
  } },
  admin_delete_item: { description: "PERMANENT. Delete an item and every copy players own. Cannot be undone. Ask the user to confirm the exact item first. Prefer admin_update_item with in_cases false.", admin: true, write: true, input: { item_id: str("The item id from admin_list_items") }, call: (a) => ["DELETE", `/api/admin/items/${s(a.item_id)}`] },
  admin_remove_listing: { description: "Take someone's marketplace listing down. The item stays in their inventory and they are notified.", admin: true, write: true, input: { listing_id: str("The listing id from list_market") }, call: (a) => ["DELETE", `/api/admin/listings/${s(a.listing_id)}`] },
  admin_set_banner: { description: "Set the banner shown at the top of the site. Empty text hides it.", admin: true, write: true, input: { text: str("Banner text, or empty to hide"), color: str("Colour like #1565c0", true) }, call: (a) => ["POST", "/api/admin/settings", { key: "banner", value: { text: a.text, color: a.color || "#1565c0" } }] },
  admin_get_site_config: { description: "Read-only. Every setting on the Site tab (name, colours, prices, limits, withdrawal methods...) with its current value. Secrets are never shown.", admin: true, call: () => ["GET", "/api/admin/config"] },
  admin_set_site_config: { description: "Change one Site tab setting. Use the key names from admin_get_site_config. Secrets (like the Discord link) can only be changed on the website.", admin: true, write: true, input: { key: str("Setting key, e.g. site_name or deposit_min"), value: { type: "any", hint: "The new value: text, number, true/false or a list, matching the setting's type" } }, call: (a) => ["POST", "/api/admin/config", { key: a.key, value: a.value }] },
}

const schema = (t: Tool) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(t.input ?? {}).map(([k, p]) => [k, {
    ...(p.type === "any" ? {} : { type: p.type }),
    description: p.hint,
    ...(p.options ? { enum: p.options } : {}),
  }])),
  required: Object.entries(t.input ?? {}).filter(([, p]) => !p.optional).map(([k]) => k),
})

/** A readable reason when the assistant forgot or mistyped something, instead of a confusing server error */
const check = (t: Tool, a: Args) => {
  for (const [k, p] of Object.entries(t.input ?? {})) {
    const v = a[k]
    if (v === undefined || v === null) {
      if (!p.optional) return `Missing "${k}": ${p.hint}`
      continue
    }
    if (p.type !== "any" && typeof v !== p.type) return `"${k}" must be a ${p.type}: ${p.hint}`
    if (p.options && !p.options.includes(v)) return `"${k}" must be one of: ${p.options.join(", ")}`
  }
  return null
}

/** What GET /mcp shows a person who opens the address in a browser */
export const MCP_HELP = {
  name: "OmegaCases MCP server",
  version: MCP_VERSION,
  what: "This address lets an AI assistant (Claude, Grok Build, Antigravity, ...) use this site for you.",
  how: [
    "1. Sign in on the website. Admins: open Admin, then Settings, then AI agent. Players: open Settings.",
    "2. Press Create key, then copy the prompt it shows and paste it into your AI assistant.",
  ],
  connect: { url: "<this address>", type: "http", header: "Authorization: Bearer oc_your_key" },
}

export async function mcp(c: C, dispatch: (req: Request) => Response | Promise<Response>) {
  const key = bearer(c.req.raw)
  const me = key?.startsWith("oc_") ? await userFromToken(c.env, key) : null
  if (!me) return c.json({ error: key ? "That API key is not valid. It may have been deleted, or the account changed its password. Make a new key." : "Missing API key. Send it as the header: Authorization: Bearer oc_..." }, 401)
  const msg = (await c.req.json().catch(() => null)) as { id?: unknown; method?: unknown; params?: any } | null
  if (!msg || typeof msg.method !== "string") return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }, 400)
  if (msg.id === undefined) return c.body(null, 202)

  const reply = (result: unknown) => c.json({ jsonrpc: "2.0", id: msg.id, result })
  const fail = (code: number, message: string) => c.json({ jsonrpc: "2.0", id: msg.id, error: { code, message } })
  const allowed = Object.entries(TOOLS).filter(([, t]) => (!t.admin || me.admin) && (!t.write || me.can_write))

  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "omegacases", version: MCP_VERSION },
        instructions: INSTRUCTIONS + (me.can_write ? "" : "\nThis key is read-only, so only the looking tools are available. Ask the owner to make a key with \"allow actions\" for more."),
      })
    case "ping":
      return reply({})
    case "tools/list":
      return reply({ tools: allowed.map(([name, t]) => ({ name, description: t.description, inputSchema: schema(t), annotations: { readOnlyHint: !t.write, destructiveHint: /^PERMANENT/.test(t.description) } })) })
    case "tools/call": {
      const name = String(msg.params?.name ?? "")
      const tool = allowed.find(([n]) => n === name)?.[1]
      if (!tool) {
        const known = TOOLS[name]
        return fail(-32602, !known ? `Unknown tool "${name}". Call tools/list to see what is available.`
          : known.admin && !me.admin ? `"${name}" is for admins only, and this key belongs to a normal player.`
          : `"${name}" changes things, but this key is read-only. Create a key with "allow actions" turned on.`)
      }
      const args = msg.params.arguments ?? {}
      const problem = check(tool, args)
      if (problem) return reply({ content: [{ type: "text", text: `Could not run ${name}. ${problem}` }], isError: true })
      const [method, path, payload] = tool.call(args, me)
      const res = await dispatch(new Request(new URL(path, c.req.url), {
        method,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }))
      const text = await res.text()
      if (res.ok) return reply({ content: [{ type: "text", text }], isError: false })
      // the site's own message is already plain English ("Not enough balance"), so pass it on cleanly
      const why = (() => { try { return JSON.parse(text).error as string } catch { return "" } })()
      return reply({ content: [{ type: "text", text: `${name} failed (${res.status}): ${why || text.slice(0, 300)}` }], isError: true })
    }
    default:
      return fail(-32601, "Method not found")
  }
}
