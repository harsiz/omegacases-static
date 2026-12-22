// Items, inventory, marketplace listings, sales, trades, search, leaderboard, users
import { DEFAULT_PROTECTION, protectionFee } from "../../shared/fees"
import { config } from "../config"
import { auth, userFromToken, bearer } from "../auth"
import { all, attach, body, json, live, money, need, notify, one, q, router, run, setting, PUBLIC_USER, type C } from "../lib"

const PAGE_SIZE = 24
const DEFAULT_CAPS: Record<string, number> = { Common: 0.04, Uncommon: 0.1, Rare: 0.4, Legendary: 2, Omega: 800 }
const PUBLIC_PROFILE = "id, username, profile_picture, balance, admin, plus, cases, created_at"

export const market = router()

const withItemsAndUsers = async (db: D1Database, rows: any[]) => {
  await attach(db, rows, "items", "item_id", "items", "*")
  return attach(db, rows, "users", "seller_id", "users", "id, username, profile_picture")
}

async function checkPrice(db: D1Database, itemId: string, raw: unknown) {
  const price = money(raw, "Price")
  const item = await one(db, "SELECT rarity FROM items WHERE id = ?", itemId)
  const caps = await setting(db, "rarity_price_caps", DEFAULT_CAPS)
  const cap = caps[item?.rarity] ?? DEFAULT_CAPS.Omega
  need(price <= cap, 400, `Max listing price for ${item?.rarity} items is $${cap.toFixed(2)}`)
  return price
}

market.get("/admin/items", async (c) =>
  json(await all(c.env.DB, "SELECT * FROM items ORDER BY rarity, name")))

market.get("/inventory/:userId", async (c) => {
  const page = Math.max(0, Number(c.req.query("page")) || 0)
  const userId = c.req.param("userId")
  const rows = await all(c.env.DB, "SELECT * FROM inventory WHERE user_id = ? ORDER BY obtained_at DESC LIMIT 1000 OFFSET ?", userId, page * 1000)
  const count = await one(c.env.DB, "SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(i.rap), 0), 2) AS rap FROM inventory v JOIN items i ON i.id = v.item_id WHERE v.user_id = ?", userId)
  return json({ items: await attach(c.env.DB, rows, "items", "item_id", "items", "*"), total: count.n, rap: count.rap, page, pageSize: 1000 })
})

market.get("/items/:name", async (c) => {
  const db = c.env.DB
  const item = await one(db, "SELECT * FROM items WHERE name = ? COLLATE NOCASE", c.req.param("name"))
  need(item, 404, "Item not found")
  await attach(db, [item], "first_unboxer", "first_unboxed_by", "users", "id, username")
  const owners = await all(db, "SELECT user_id, COUNT(*) AS count FROM inventory WHERE item_id = ? GROUP BY user_id ORDER BY count DESC LIMIT 100", item.id)
  await attach(db, owners, "user", "user_id", "users", "id, username, profile_picture")
  const circulation = await one(db, "SELECT COUNT(*) AS n FROM inventory WHERE item_id = ?", item.id)
  const listings = await all(db, "SELECT * FROM listings WHERE item_id = ? AND status = 'active' ORDER BY price LIMIT 100", item.id)
  await attach(db, listings, "users", "seller_id", "users", "id, username")
  const sales = await all(db, "SELECT price, sold_at FROM sales WHERE item_id = ? ORDER BY sold_at DESC LIMIT 30", item.id)
  return json({ item, circulation: circulation.n, owners, listings, sales: sales.reverse() })
})

// ─── Listings ───────────────────────────────────────────────────────────────

market.get("/listings", async (c) => {
  const db = c.env.DB
  const p = (k: string) => c.req.query(k)
  const id = p("id")
  if (id) {
    const row = await one(db, "SELECT * FROM listings WHERE id = ?", id)
    need(row, 404, "Not found")
    const supply = await one(db, "SELECT COUNT(*) AS n FROM listings WHERE item_id = ? AND status = 'active'", row.item_id)
    await withItemsAndUsers(db, [row])
    return json({ ...row, supply_count: supply.n })
  }
  const limit = Math.min(Math.max(1, Number(p("limit")) || PAGE_SIZE), 10000)
  if (limit > 1000) {
    // bulk fetch used by the sell dialog to exclude items already listed
    const rows = await all(db, "SELECT * FROM listings WHERE status = 'active' ORDER BY created_at DESC LIMIT ?", limit)
    return json(await withItemsAndUsers(db, rows))
  }
  const where = [p("showSold") === "true" ? "l.status IN ('active','sold')" : "l.status = 'active'"]
  const args: unknown[] = []
  const add = (sql: string, v: unknown) => { where.push(sql); args.push(v) }
  if (p("minPrice")) add("l.price >= ?", Number(p("minPrice")))
  if (p("maxPrice")) add("l.price <= ?", Number(p("maxPrice")))
  if (p("excludeSeller")) add("l.seller_id <> ?", p("excludeSeller"))
  if (p("search")) add("instr(lower(i.name), lower(?)) > 0", p("search"))
  if (p("sellerSearch")) add("instr(lower(u.username), lower(?)) > 0", p("sellerSearch"))
  if (p("rarity")) add("i.rarity IN (SELECT value FROM json_each(?))", JSON.stringify(p("rarity")!.split(",").map((r) => r.trim())))

  const from = `FROM listings l JOIN items i ON i.id = l.item_id JOIN users u ON u.id = l.seller_id WHERE ${where.join(" AND ")}`
  const order = `${p("sortBy") === "price" ? "l.price" : "l.created_at"} ${p("sortDir") === "asc" ? "ASC" : "DESC"}`
  const page = Math.max(0, Number(p("page")) || 0)
  const rows = await all(db, `SELECT l.* ${from} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, limit, page * limit)
  const total = await one(db, `SELECT COUNT(*) AS n ${from}`, ...args)
  return json({ listings: await withItemsAndUsers(db, rows), total: total.n, page, pageSize: limit })
})

market.post("/listings", auth, async (c) => {
  const db = c.env.DB
  const { inventory_id, price } = await body(c)
  const inv = await one(db, "SELECT item_id FROM inventory WHERE id = ? AND user_id = ?", inventory_id, c.var.user.id)
  need(inv, 403, "Item not in your inventory")
  // item_id is taken from the inventory row so the rarity price cap can't be dodged
  const amount = await checkPrice(db, inv.item_id, price)
  need(!(await one(db, "SELECT 1 FROM listings WHERE inventory_id = ? AND status = 'active'", inventory_id)), 400, "Item already listed")
  return json(await one(db, "INSERT INTO listings (seller_id, item_id, inventory_id, price) VALUES (?, ?, ?, ?) RETURNING *",
    c.var.user.id, inv.item_id, inventory_id, amount))
})

export async function buyListing(c: C, buyerId: string, listingId: string) {
  const db = c.env.DB
  const listing = await one(db,
    "SELECT l.*, i.name AS item_name FROM listings l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.status = 'active'", listingId)
  need(listing, 404, "Listing not found or already sold")
  need(listing.seller_id !== buyerId, 400, "Cannot buy your own listing")
  const buyer = await one(db, "SELECT balance FROM users WHERE id = ?", buyerId)
  // buyer protection is paid on top of the price and goes to the site owner
  const owner = await one(db, "SELECT id FROM users WHERE admin = 1 AND banned = 0 ORDER BY created_at LIMIT 1")
  const fee = owner ? protectionFee(listing.price, await setting(db, "buyer_protection", DEFAULT_PROTECTION)) : 0
  const total = Math.round((listing.price + fee) * 100) / 100
  need(buyer && buyer.balance >= total, 402, "Insufficient balance")

  await db.batch([
    q(db, "UPDATE listings SET status = 'sold' WHERE id = ?", listing.id),
    q(db, "UPDATE users SET balance = ROUND(balance - ?, 2) WHERE id = ?", total, buyerId),
    ...(fee ? [q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", fee, owner.id)] : []),
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", listing.price, listing.seller_id),
    // the NOT NULL on user_id aborts the sale if the seller no longer owns the item
    q(db, "UPDATE inventory SET user_id = CASE WHEN user_id = ?1 THEN ?2 END WHERE id = ?3", listing.seller_id, buyerId, listing.inventory_id),
    q(db, "INSERT INTO sales (item_id, seller_id, buyer_id, price, fee) VALUES (?, ?, ?, ?, ?)", listing.item_id, listing.seller_id, buyerId, listing.price, fee),
    q(db, "UPDATE items SET (rap, market_price) = (SELECT ROUND(AVG(price), 2), ROUND(AVG(price), 2) FROM sales WHERE item_id = ?1) WHERE id = ?1", listing.item_id),
    notify(db, listing.seller_id, "item_sold", "Item Sold", `Your listing sold for $${listing.price.toFixed(2)}.`, `/item/${encodeURIComponent(listing.item_name)}`),
  ])
  live(c, "notify", {}, listing.seller_id)
  return { item_name: listing.item_name, price: listing.price, fee, new_balance: Math.round((buyer.balance - total) * 100) / 100 }
}

market.post("/listings/:id", auth, async (c) => {
  await buyListing(c, c.var.user.id, c.req.param("id"))
  return json({ success: true })
})

market.patch("/listings/:id", auth, async (c) => {
  const db = c.env.DB
  const { price } = await body(c)
  const listing = await one(db, "SELECT * FROM listings WHERE id = ?", c.req.param("id"))
  need(listing, 404, "Listing not found")
  need(listing.seller_id === c.var.user.id, 403, "Not your listing")
  need(listing.status === "active", 400, "Listing is not active")
  const wait = (await config(db)).listing_cooldown_s * 1000 - (Date.now() - Date.parse(listing.created_at))
  if (wait > 0) {
    const s = Math.ceil(wait / 1000)
    return json({ error: `Cooldown active — ${s}s remaining`, cooldown: s }, 429)
  }
  await run(db, "UPDATE listings SET price = ? WHERE id = ? AND status = 'active'", await checkPrice(db, listing.item_id, price), listing.id)
  return json({ success: true })
})

market.delete("/listings/:id", auth, async (c) => {
  await run(c.env.DB, "UPDATE listings SET status = 'cancelled' WHERE id = ? AND seller_id = ? AND status = 'active'", c.req.param("id"), c.var.user.id)
  return json({ success: true })
})

market.get("/sales", async (c) => {
  const itemId = c.req.query("item_id")
  const rows = itemId
    ? await all(c.env.DB, "SELECT item_id, price, sold_at FROM sales WHERE item_id = ? ORDER BY sold_at DESC LIMIT 50", itemId)
    : await all(c.env.DB, "SELECT item_id, price, sold_at FROM sales ORDER BY sold_at DESC LIMIT 100")
  return json(await attach(c.env.DB, rows, "items", "item_id", "items", "id, name, rarity, image_url"))
})

// ─── Trades ─────────────────────────────────────────────────────────────────

async function tradeList(db: D1Database, userId: string, side: "sent" | "received") {
  const [mine, other, as] = side === "sent" ? ["sender_id", "receiver_id", "receiver"] : ["receiver_id", "sender_id", "sender"]
  const trades = await all(db, `SELECT * FROM trades WHERE ${mine} = ? ORDER BY created_at DESC LIMIT 100`, userId)
  if (!trades.length) return trades
  await attach(db, trades, as, other, "users", PUBLIC_USER)
  const rows = await all(db,
    `SELECT t.trade_id, t.id, t.side, inv.id AS inventory_id, i.id AS item_id, i.name, i.image_url, i.rarity, i.rap
     FROM trade_items t JOIN inventory inv ON inv.id = t.inventory_id JOIN items i ON i.id = inv.item_id
     WHERE t.trade_id IN (SELECT value FROM json_each(?))`, JSON.stringify(trades.map((t) => t.id)))
  for (const t of trades) {
    t.trade_items = rows.filter((r) => r.trade_id === t.id).map((r) => ({
      id: r.id, side: r.side,
      inventory: { id: r.inventory_id, item_id: r.item_id, items: { id: r.item_id, name: r.name, image_url: r.image_url, rarity: r.rarity, rap: r.rap } },
    }))
  }
  return trades
}

market.get("/trades", auth, async (c) => {
  const type = c.req.query("type")
  const out: Record<string, unknown> = {}
  if (type !== "received") out.sent = await tradeList(c.env.DB, c.var.user.id, "sent")
  if (type !== "sent") out.received = await tradeList(c.env.DB, c.var.user.id, "received")
  return json(out)
})

market.post("/trades", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user
  const b = await body(c)
  const limit = (await config(db)).trade_cash_limit
  const cash = (v: unknown) => {
    const n = Math.round((Number(v) || 0) * 100) / 100
    need(n >= 0 && n <= limit, 400, `Balance per trade side must be between $0 and $${limit}`)
    return n
  }
  const give = cash(b.sender_balance)
  const want = cash(b.receiver_balance)
  const mine: string[] = [...new Set<string>(b.sender_items ?? [])]
  const theirs: string[] = [...new Set<string>(b.receiver_items ?? [])]
  need(mine.length <= 6 && theirs.length <= 6, 400, "Max 6 items per side")
  need(b.receiver_id !== me.id, 400, "Cannot trade with yourself")
  need(await one(db, "SELECT 1 FROM users WHERE id = ?", b.receiver_id), 404, "User not found")
  need(me.balance >= give, 400, "Insufficient balance to offer")
  const owns = async (ids: string[], user: string) =>
    (await one(db, "SELECT COUNT(*) AS n FROM inventory WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))", user, JSON.stringify(ids))).n === ids.length
  need(await owns(mine, me.id) && await owns(theirs, b.receiver_id), 400, "Some items are no longer owned by that player")

  const id = crypto.randomUUID()
  const items = JSON.stringify([...mine.map((i) => ({ i, s: "sender" })), ...theirs.map((i) => ({ i, s: "receiver" }))])
  await db.batch([
    q(db, "INSERT INTO trades (id, sender_id, receiver_id, sender_balance, receiver_balance) VALUES (?, ?, ?, ?, ?)", id, me.id, b.receiver_id, give, want),
    q(db, "INSERT INTO trade_items (trade_id, inventory_id, side) SELECT ?, value->>'i', value->>'s' FROM json_each(?)", id, items),
    notify(db, b.receiver_id, "trade_received", "New Trade Offer", `${me.username} sent you a trade offer.`, "/trade"),
  ])
  live(c, "notify", {}, b.receiver_id)
  return json({ success: true, trade_id: id })
})

market.post("/trades/:id", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user.id
  const { action } = await body(c)
  const trade = await one(db, "SELECT * FROM trades WHERE id = ? AND status = 'pending'", c.req.param("id"))
  need(trade, 404, "Trade not found or not pending")
  const setStatus = (s: string) =>
    q(db, "UPDATE trades SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", s, trade.id)

  if (action === "cancel" || action === "decline") {
    const cancel = action === "cancel"
    need(me === (cancel ? trade.sender_id : trade.receiver_id), 403, "Unauthorized")
    const other = cancel ? trade.receiver_id : trade.sender_id
    await db.batch([
      setStatus(cancel ? "cancelled" : "declined"),
      notify(db, other, cancel ? "trade_cancelled" : "trade_declined", cancel ? "Trade Cancelled" : "Trade Declined",
        cancel ? "A trade offer you received was cancelled by the sender." : "Your trade offer was declined.", "/trade"),
    ])
    live(c, "notify", {}, other)
    return json({ success: true })
  }

  need(action === "accept", 400, "Invalid action")
  need(me === trade.receiver_id, 403, "Only receiver can accept")
  const items = await all(db, "SELECT inventory_id, side FROM trade_items WHERE trade_id = ?", trade.id)
  const balance = (user: string, delta: number) =>
    q(db, "UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?", delta, user)
  await db.batch([
    setStatus("accepted"),
    balance(trade.sender_id, trade.receiver_balance - trade.sender_balance),
    balance(trade.receiver_id, trade.sender_balance - trade.receiver_balance),
    ...items.flatMap((t) => {
      const [from, to] = t.side === "sender" ? [trade.sender_id, trade.receiver_id] : [trade.receiver_id, trade.sender_id]
      return [
        q(db, "UPDATE inventory SET user_id = CASE WHEN user_id = ?1 THEN ?2 END WHERE id = ?3", from, to, t.inventory_id),
        q(db, "UPDATE listings SET status = 'cancelled' WHERE inventory_id = ? AND status = 'active'", t.inventory_id),
      ]
    }),
    notify(db, trade.sender_id, "trade_accepted", "Trade Accepted", "Your trade offer was accepted!", "/trade"),
  ])
  live(c, "notify", {}, trade.sender_id)
  return json({ success: true })
})

// ─── Discovery ──────────────────────────────────────────────────────────────

market.get("/search", async (c) => {
  const db = c.env.DB
  const term = (c.req.query("query") ?? "").trim().toLowerCase()
  const items = await all(db,
    "SELECT id, name, image_url, rarity, rap, market_price, likelihood, limited_time FROM items WHERE instr(lower(name), ?1) > 0 OR ?1 = '' ORDER BY rap DESC LIMIT 20", term)
  const users = await all(db, `SELECT ${PUBLIC_USER} FROM users WHERE instr(lower(username), ?1) > 0 OR ?1 = '' LIMIT 20`, term)
  const listings = await all(db,
    `SELECT l.id, l.price, l.status, l.item_id, l.seller_id FROM listings l JOIN items i ON i.id = l.item_id
     WHERE l.status = 'active' AND (instr(lower(i.name), ?1) > 0 OR ?1 = '') ORDER BY l.created_at DESC LIMIT 20`, term)
  await attach(db, listings, "items", "item_id", "items", "id, name, image_url, rarity")
  await attach(db, listings, "users", "seller_id", "users", "id, username")
  return json({ items, users, listings })
})

let leaderboardCache: { at: number; data: unknown } | null = null
market.get("/leaderboard", async (c) => {
  if (!leaderboardCache || Date.now() - leaderboardCache.at > 60_000) {
    const data = await all(c.env.DB,
      `SELECT u.id, u.username, u.profile_picture, u.plus, COUNT(inv.id) AS itemCount,
        ROUND(COALESCE(SUM(i.rap), 0), 2) AS rap
       FROM users u LEFT JOIN inventory inv ON inv.user_id = u.id LEFT JOIN items i ON i.id = inv.item_id
       GROUP BY u.id ORDER BY rap DESC, itemCount DESC LIMIT 10`)
    leaderboardCache = { at: Date.now(), data }
  }
  return json(leaderboardCache.data)
})

market.get("/users", async (c) => {
  const username = c.req.query("username")
  const id = c.req.query("id")
  if (username || id) {
    const user = await one(c.env.DB, `SELECT ${PUBLIC_PROFILE} FROM users WHERE ${username ? "username" : "id"} = ?`, username ?? id)
    need(user, 404, "User not found")
    return json(user)
  }
  return json(await all(c.env.DB, "SELECT id, username, profile_picture FROM users ORDER BY username LIMIT 50"))
})

market.get("/users/:username", async (c) => {
  const user = await one(c.env.DB, `SELECT ${PUBLIC_PROFILE} FROM users WHERE username = ?`, c.req.param("username"))
  need(user, 404, "Not found")
  return json(user)
})
