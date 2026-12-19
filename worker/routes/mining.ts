// Solo mining, mining pools (with TCP liveness checks) and the Zites exchange
import { connect } from "cloudflare:sockets"
import {
  DEFAULT_TARGET, DIFFICULTY_ADJUSTMENT_INTERVAL as ADJ, TARGET_BLOCK_TIME_MS, ZITES_HALVING_INTERVAL,
  normalizeTarget, retarget, verifyProofOfWork, zitesRewardAtHeight,
} from "../../shared/mining"
import { randomHex, sha256Hex } from "../../shared/fair"
import { auth, bearer } from "../auth"
import {
  all, attach, body, json, live, need, notify, one, q, router, run, setSetting, setting,
  PUBLIC_USER, type C, type Env, type User,
} from "../lib"

export const mining = router()
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"

async function chain(db: D1Database) {
  const last = await one(db, "SELECT height, hash FROM mining_blocks ORDER BY height DESC LIMIT 1")
  return {
    height: last ? last.height + 1 : 0,
    previousHash: (last?.hash as string) ?? "0".repeat(64),
    target: normalizeTarget(await setting(db, "mining_target", DEFAULT_TARGET)),
    lastAdj: await setting(db, "mining_last_adj_height", 0),
  }
}

async function maybeRetarget(db: D1Database, target: string, height: number) {
  if (height % ADJ !== 0) return target
  const recent = await all(db, "SELECT found_at FROM mining_blocks ORDER BY height DESC LIMIT ?", ADJ)
  if (recent.length < 2) return target
  const next = retarget(target, Date.parse(recent[0].found_at) - Date.parse(recent[recent.length - 1].found_at))
  await db.batch([setSetting(db, "mining_target", next), setSetting(db, "mining_last_adj_height", height)])
  return next
}

mining.get("/mining", async (c) => {
  const s = await chain(c.env.DB)
  const nextHalving = Math.ceil((s.height + 1) / ZITES_HALVING_INTERVAL) * ZITES_HALVING_INTERVAL
  const nextAdj = s.lastAdj + ADJ
  return json({
    target: s.target,
    height: s.height,
    previous_hash: s.previousHash,
    reward_zites: zitesRewardAtHeight(s.height),
    zites_halving: { next_height: nextHalving, blocks_remaining: nextHalving - s.height, eta_ms: (nextHalving - s.height) * TARGET_BLOCK_TIME_MS },
    difficulty_adjustment: { next_height: nextAdj, blocks_remaining: Math.max(0, nextAdj - s.height) },
  })
})

// no login needed: a valid proof of work only ever pays the miner it was computed for
mining.post("/mining", async (c) => {
  const db = c.env.DB
  const { miner_id, nonce, hash } = await body(c)
  need(typeof miner_id === "string" && nonce !== undefined && typeof hash === "string", 400, "miner_id, nonce, and hash are required")
  const miner = await one(db, "SELECT username FROM users WHERE id = ?", miner_id)
  need(miner, 404, "Miner not found")
  const s = await chain(db)
  const check = verifyProofOfWork({ previousHash: s.previousHash, minerOrPoolId: miner_id, nonce, hash, target: s.target })
  if (!check.ok) return json({ error: check.error, debug: check.debug }, 400)
  const reward = zitesRewardAtHeight(s.height)
  // UNIQUE(height) makes this batch fail if someone else took the block first
  await db.batch([
    q(db, "INSERT INTO mining_blocks (height, hash, nonce, miner_id, previous_hash, target, reward_zites) VALUES (?, ?, ?, ?, ?, ?, ?)",
      s.height, hash.toLowerCase(), String(nonce), miner_id, s.previousHash, s.target, reward),
    q(db, "UPDATE users SET zites_balance = zites_balance + ? WHERE id = ?", reward, miner_id),
  ])
  const target = await maybeRetarget(db, s.target, s.height + 1)
  live(c, "block", { height: s.height })
  return json({
    success: true,
    block: { height: s.height, hash: hash.toLowerCase(), reward_zites: reward, miner: miner.username },
    next: { height: s.height + 1, target },
  })
})

mining.get("/mining/verify", (c) => {
  const { prev_hash, miner_id, nonce } = c.req.query()
  need(prev_hash && miner_id && nonce !== undefined, 400, "prev_hash, miner_id, and nonce are all required")
  const preimage = `${prev_hash}${miner_id.replace(/-/g, "")}${nonce}`
  return json({ preimage, preimage_length: preimage.length, hash: sha256Hex(preimage), note: "miner_id dashes are stripped before hashing" })
})

async function blockDetails(db: D1Database, rows: any[]) {
  await attach(db, rows, "users", "miner_id", "users", PUBLIC_USER)
  return attach(db, rows, "mining_pools", "pool_id", "mining_pools", "id, name")
}

mining.get("/mining/blocks", async (c) => {
  const db = c.env.DB
  const height = c.req.query("height")
  if (height !== undefined) {
    const block = await one(db, "SELECT * FROM mining_blocks WHERE height = ?", Number(height))
    need(block, 404, "Block not found")
    await blockDetails(db, [block])
    if (block.pool_id) {
      const shares = await all(db, "SELECT user_id, shares, zites_credited FROM mining_pool_shares WHERE block_id = ? ORDER BY zites_credited DESC", block.id)
      block.shares = await attach(db, shares, "users", "user_id", "users", PUBLIC_USER)
    }
    return json({ block })
  }
  const page = Math.max(0, Number(c.req.query("page")) || 0)
  const blocks = await all(db, "SELECT * FROM mining_blocks ORDER BY height DESC LIMIT 20 OFFSET ?", page * 20)
  const total = await one(db, "SELECT COUNT(*) AS n FROM mining_blocks")
  return json({ blocks: await blockDetails(db, blocks), total: total.n, page, has_more: total.n > (page + 1) * 20 })
})

// ─── Pools ──────────────────────────────────────────────────────────────────

const POOL_COLS =
  "id, owner_id, name, host, port, ip_version, description, status, api_key_prefix, last_heartbeat_at, uptime_pct_24h, uptime_pct_7d, blocks_found, member_count, total_shares_reported, banned_reason, created_at, updated_at"
const HOST = /^[a-zA-Z0-9.:\-]{1,253}$/

/** A pool is alive if it answers "PING\n" with "PONG" on its registered port */
async function ping(host: string, port: number): Promise<{ ok: boolean; latency: number | null }> {
  const start = Date.now()
  let socket: ReturnType<typeof connect> | undefined
  try {
    socket = connect({ hostname: host, port })
    const talk = async () => {
      const writer = socket!.writable.getWriter()
      await writer.write(new TextEncoder().encode("PING\n"))
      const { value } = await socket!.readable.getReader().read()
      return !!value && new TextDecoder().decode(value).toUpperCase().includes("PONG")
    }
    const ok = await Promise.race([talk(), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))])
    return { ok, latency: ok ? Date.now() - start : null }
  } catch {
    return { ok: false, latency: null }
  } finally {
    socket?.close().catch(() => {})
  }
}

const heartbeat = (db: D1Database, poolId: string, r: { ok: boolean; latency: number | null }) =>
  q(db, "INSERT INTO mining_pool_heartbeats (pool_id, ok, latency_ms) VALUES (?, ?, ?)", poolId, r.ok ? 1 : 0, r.latency)

async function livenessTest(env: Env, pool: { id: string; owner_id: string; name: string; host: string; port: number }) {
  const results = []
  for (let i = 0; i < 4; i++) {
    results.push(await ping(pool.host, pool.port))
    if (i < 3) await new Promise((r) => setTimeout(r, 2000))
  }
  const passed = results.filter((r) => r.ok).length >= 3
  const link = `/mining/pools/${pool.id}`
  await env.DB.batch([
    ...results.map((r) => heartbeat(env.DB, pool.id, r)),
    q(env.DB, `UPDATE mining_pools SET status = ?, last_heartbeat_at = CASE WHEN ? THEN ${NOW} ELSE last_heartbeat_at END, updated_at = ${NOW} WHERE id = ? AND status = 'testing'`,
      passed ? "active" : "pending", passed ? 1 : 0, pool.id),
    passed
      ? notify(env.DB, pool.owner_id, "pool_activated", "Pool is live", `${pool.name} passed the liveness check and is now listed.`, link)
      : notify(env.DB, pool.owner_id, "pool_liveness_failed", "Pool liveness check failed", `${pool.name} did not answer PING with PONG on ${pool.host}:${pool.port}.`, link),
  ])
}

/** Cron: re-check live pools and prune old heartbeats */
export async function sweepPools(env: Env) {
  const db = env.DB
  await run(db, "DELETE FROM mining_pool_heartbeats WHERE created_at < ?", new Date(Date.now() - 7 * 864e5).toISOString())
  // bounded so one run stays inside free-plan limits; least recently checked first
  const pools = await all(db, "SELECT * FROM mining_pools WHERE status IN ('active','offline') ORDER BY updated_at LIMIT 6")
  for (const pool of pools) {
    const result = await ping(pool.host, pool.port)
    await heartbeat(db, pool.id, result).run()
    const up = await one(db,
      "SELECT ROUND(100.0 * AVG(CASE WHEN created_at > ?1 THEN ok END), 2) AS d, ROUND(100.0 * AVG(ok), 2) AS w FROM mining_pool_heartbeats WHERE pool_id = ?2",
      new Date(Date.now() - 864e5).toISOString(), pool.id)
    const recent = await all(db, "SELECT ok FROM mining_pool_heartbeats WHERE pool_id = ? ORDER BY id DESC LIMIT 3", pool.id)
    const dead = recent.length === 3 && recent.every((h) => !h.ok)
    const status = result.ok ? "active" : dead ? "offline" : pool.status
    await run(db,
      `UPDATE mining_pools SET status = ?, uptime_pct_24h = ?, uptime_pct_7d = ?, last_heartbeat_at = CASE WHEN ? THEN ${NOW} ELSE last_heartbeat_at END, updated_at = ${NOW} WHERE id = ?`,
      status, up.d ?? 0, up.w ?? 0, result.ok ? 1 : 0, pool.id)
    if (status === "offline" && pool.status === "active") {
      await notify(db, pool.owner_id, "pool_offline", "Pool marked offline", `${pool.name} stopped responding to uptime checks.`, `/mining/pools/${pool.id}`).run()
    }
  }
}

const startTest = (c: C, pool: any) => c.executionCtx.waitUntil(livenessTest(c.env, pool).catch(console.error))

mining.get("/mining/pools", async (c) => {
  const owner = c.req.query("owner_id")
  const mine = c.req.query("mine") === "1" ? c.req.query("user_id") : null
  const [where, args] = owner
    ? ["owner_id = ?", [owner]]
    : mine
      ? ["id IN (SELECT pool_id FROM mining_pool_members WHERE user_id = ?)", [mine]]
      : ["status = 'active'", []]
  const pools = await all(c.env.DB, `SELECT ${POOL_COLS} FROM mining_pools WHERE ${where} ORDER BY created_at DESC LIMIT 100`, ...args)
  return json({ pools: await attach(c.env.DB, pools, "owner", "owner_id", "users", "id, username") })
})

mining.post("/mining/pools", auth, async (c) => {
  const db = c.env.DB
  const { name, host, port, ip_version = "auto", description } = await body(c)
  need(name && host && port, 400, "name, host, and port are required")
  need(HOST.test(host), 400, "Invalid host")
  need(Number.isInteger(Number(port)) && port >= 1 && port <= 65535, 400, "Port must be between 1 and 65535")
  need(["ipv4", "ipv6", "auto"].includes(ip_version), 400, "ip_version must be ipv4, ipv6, or auto")
  const count = await one(db, "SELECT COUNT(*) AS n FROM mining_pools WHERE owner_id = ?", c.var.user.id)
  need(count.n < 5, 400, "You can register up to 5 pools")
  const apiKey = randomHex(32)
  const pool = await one(db,
    `INSERT INTO mining_pools (owner_id, name, host, port, ip_version, description, status, api_key_hash, api_key_prefix)
     VALUES (?, ?, ?, ?, ?, ?, 'testing', ?, ?) RETURNING *`,
    c.var.user.id, String(name).slice(0, 60), host, Number(port), ip_version,
    description ? String(description).slice(0, 500) : null, sha256Hex(apiKey), apiKey.slice(0, 8))
  startTest(c, pool)
  delete pool.api_key_hash
  return json({ success: true, pool, api_key: apiKey, warning: "Save this API key now, it will not be shown again." })
})

mining.get("/mining/pools/:id", async (c) => {
  const db = c.env.DB
  const pool = await one(db, `SELECT ${POOL_COLS} FROM mining_pools WHERE id = ?`, c.req.param("id"))
  need(pool, 404, "Pool not found")
  await attach(db, [pool], "owner", "owner_id", "users", "id, username")
  const recent_blocks = await all(db, "SELECT height, hash, reward_zites, found_at FROM mining_blocks WHERE pool_id = ? ORDER BY height DESC LIMIT 20", pool.id)
  return json({ pool, recent_blocks })
})

async function ownPool(c: C, user: User) {
  const pool = await one(c.env.DB, "SELECT * FROM mining_pools WHERE id = ?", c.req.param("id"))
  need(pool, 404, "Pool not found")
  need(pool.owner_id === user.id || user.admin, 403, "Not your pool")
  return pool
}

mining.patch("/mining/pools/:id", auth, async (c) => {
  const pool = await ownPool(c, c.var.user)
  const b = await body(c)
  const next = { ...pool, host: b.host || pool.host, port: Number(b.port || pool.port) }
  need(HOST.test(next.host) && next.port >= 1 && next.port <= 65535, 400, "Invalid host or port")
  const moved = next.host !== pool.host || next.port !== pool.port
  const updated = await one(c.env.DB,
    `UPDATE mining_pools SET name = ?, description = ?, host = ?, port = ?, status = ?, updated_at = ${NOW} WHERE id = ? RETURNING ${POOL_COLS}`,
    String(b.name || pool.name).slice(0, 60), b.description ?? pool.description, next.host, next.port,
    moved && pool.status !== "banned" ? "testing" : pool.status, pool.id)
  if (moved) startTest(c, next)
  return json({ success: true, pool: updated })
})

mining.delete("/mining/pools/:id", auth, async (c) => {
  const pool = await ownPool(c, c.var.user)
  await run(c.env.DB, "DELETE FROM mining_pools WHERE id = ?", pool.id)
  return json({ success: true })
})

const recount = (db: D1Database, poolId: string) =>
  q(db, "UPDATE mining_pools SET member_count = (SELECT COUNT(*) FROM mining_pool_members WHERE pool_id = ?1) WHERE id = ?1", poolId)

mining.post("/mining/pools/:id/join", auth, async (c) => {
  const db = c.env.DB
  const pool = await one(db, "SELECT id, host, port FROM mining_pools WHERE id = ?", c.req.param("id"))
  need(pool, 404, "Pool not found")
  need(!(await one(db, "SELECT 1 FROM mining_pool_members WHERE pool_id = ? AND user_id = ?", pool.id, c.var.user.id)), 409, "Already joined")
  await db.batch([q(db, "INSERT INTO mining_pool_members (pool_id, user_id) VALUES (?, ?)", pool.id, c.var.user.id), recount(db, pool.id)])
  return json({ success: true, connect: { host: pool.host, port: pool.port } })
})

mining.delete("/mining/pools/:id/join", auth, async (c) => {
  const db = c.env.DB
  const id = c.req.param("id")
  await db.batch([q(db, "DELETE FROM mining_pool_members WHERE pool_id = ? AND user_id = ?", id, c.var.user.id), recount(db, id)])
  return json({ success: true })
})

// authenticated with the pool's API key
mining.post("/mining/pools/:id/submit-block", async (c) => {
  const db = c.env.DB
  const key = bearer(c.req.raw)
  const pool = key ? await one(db, "SELECT * FROM mining_pools WHERE id = ? AND api_key_hash = ?", c.req.param("id"), sha256Hex(key)) : null
  need(pool, 401, "Invalid or missing pool API key")
  need(pool.status === "active", 403, "Pool is not active")
  const { nonce, hash, shares } = await body(c)
  need(nonce !== undefined && typeof hash === "string" && Array.isArray(shares) && shares.length && shares.length <= 500,
    400, "nonce, hash, and a shares array (1-500 entries) are required")
  need(shares.every((s: any) => typeof s?.user_id === "string" && Number.isFinite(s.shares) && s.shares >= 0),
    400, "Every share entry needs a user_id and a non-negative shares number")

  const s = await chain(db)
  const check = verifyProofOfWork({ previousHash: s.previousHash, minerOrPoolId: pool.id, nonce, hash, target: s.target })
  if (!check.ok) return json({ error: check.error, debug: check.debug }, 400)

  // only members who joined through the site get paid; repeated entries are merged
  const members = new Set((await all(db, "SELECT user_id FROM mining_pool_members WHERE pool_id = ?", pool.id)).map((m) => m.user_id))
  const merged = new Map<string, number>()
  for (const x of shares) if (members.has(x.user_id)) merged.set(x.user_id, (merged.get(x.user_id) ?? 0) + Math.floor(x.shares))
  const totalShares = [...merged.values()].reduce((a, b) => a + b, 0)
  need(totalShares > 0, 400, "None of the reported user_ids have joined this pool")

  const reward = zitesRewardAtHeight(s.height)
  let paid = 0
  const payouts = [...merged].map(([user_id, n], i) => {
    // the last participant absorbs rounding so the block pays out exactly the reward
    const zites_credited = Number((i === merged.size - 1 ? reward - paid : reward * (n / totalShares)).toFixed(4))
    paid += zites_credited
    return { user_id, shares: n, zites_credited: Math.max(0, zites_credited) }
  })
  const list = JSON.stringify(payouts)
  const blockId = randomHex(16)
  const link = `/mining/pools/${pool.id}`
  await db.batch([
    q(db, "INSERT INTO mining_blocks (id, height, hash, nonce, miner_id, previous_hash, target, reward_zites, pool_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      blockId, s.height, hash.toLowerCase(), String(nonce), pool.owner_id, s.previousHash, s.target, reward, pool.id),
    q(db, `UPDATE users SET zites_balance = zites_balance + (SELECT value->>'zites_credited' FROM json_each(?1) WHERE value->>'user_id' = users.id)
           WHERE id IN (SELECT value->>'user_id' FROM json_each(?1))`, list),
    q(db, `INSERT INTO mining_pool_shares (block_id, pool_id, user_id, shares, zites_credited)
           SELECT ?1, ?2, value->>'user_id', value->>'shares', value->>'zites_credited' FROM json_each(?3)`, blockId, pool.id, list),
    q(db, `INSERT INTO notifications (user_id, type, title, body, link)
           SELECT value->>'user_id', 'pool_reward', 'You earned Zites from a pool block', ?1 || printf('%.4f', value->>'zites_credited') || ' Zites.', ?2
           FROM json_each(?3)`, `${pool.name} found block #${s.height}. You earned `, link, list),
    q(db, "UPDATE mining_pools SET blocks_found = blocks_found + 1, total_shares_reported = total_shares_reported + ? WHERE id = ?", totalShares, pool.id),
    notify(db, pool.owner_id, "pool_block_found", "Pool found a block", `${pool.name} found block #${s.height} and split ${reward.toFixed(4)} Zites across ${payouts.length} miners.`, link),
  ])
  const target = await maybeRetarget(db, s.target, s.height + 1)
  live(c, "block", { height: s.height })
  return json({ success: true, block: { height: s.height, reward_zites: reward }, payouts, next: { height: s.height + 1, target } })
})

// ─── Zites exchange ─────────────────────────────────────────────────────────

const OPEN = "status IN ('open','partial')"

mining.get("/zites", async (c) => {
  const db = c.env.DB
  const recent = await one(db, "SELECT AVG(price) AS p FROM (SELECT price FROM zites_trades ORDER BY executed_at DESC LIMIT 50)")
  const day = await one(db, "SELECT COALESCE(SUM(quantity), 0) AS v FROM zites_trades WHERE executed_at >= ?", new Date(Date.now() - 864e5).toISOString())
  const bid = await one(db, `SELECT MAX(price) AS p FROM zites_orders WHERE side = 'buy' AND ${OPEN}`)
  const ask = await one(db, `SELECT MIN(price) AS p FROM zites_orders WHERE side = 'sell' AND ${OPEN}`)
  const last = await setting(db, "zites_last_price", 0.05)
  return json({ average_price: recent.p ?? last, last_price: last, best_bid: bid.p, best_ask: ask.p, volume_24h: day.v })
})

mining.get("/zites/book", async (c) => {
  const side = (s: string, dir: string) => all(c.env.DB,
    `SELECT price, SUM(remaining_quantity) AS quantity FROM zites_orders WHERE side = '${s}' AND ${OPEN} AND price IS NOT NULL GROUP BY price ORDER BY price ${dir} LIMIT 50`)
  return json({ bids: await side("buy", "DESC"), asks: await side("sell", "ASC") })
})

mining.get("/zites/trades", async (c) => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50))
  return json({ trades: await all(c.env.DB, "SELECT * FROM zites_trades ORDER BY executed_at DESC LIMIT ?", limit) })
})

mining.get("/zites/orders", auth, async (c) =>
  json({ orders: await all(c.env.DB, "SELECT * FROM zites_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", c.var.user.id) }))

mining.delete("/zites/orders/:id", auth, async (c) => {
  const r = await run(c.env.DB, `UPDATE zites_orders SET status = 'cancelled', updated_at = ${NOW} WHERE id = ? AND user_id = ? AND ${OPEN}`,
    c.req.param("id"), c.var.user.id)
  need(r.meta.changes, 400, "Order is not cancellable")
  return json({ success: true })
})

const round4 = (n: number) => Math.round(n * 10000) / 10000

/** Fill a new order against the opposite book in price-time priority */
async function matchOrder(db: D1Database, order: any) {
  const buying = order.side === "buy"
  const limit = order.order_type === "limit" ? order.price : null
  const book = await all(db,
    `SELECT id, user_id, price, remaining_quantity FROM zites_orders
     WHERE side = ?1 AND ${OPEN} AND user_id <> ?2 AND price IS NOT NULL
       AND (?3 IS NULL OR ${buying ? "price <= ?3" : "price >= ?3"})
     ORDER BY price ${buying ? "ASC" : "DESC"}, created_at LIMIT 8`,
    buying ? "sell" : "buy", order.user_id, limit)

  let remaining = order.quantity
  const trades: { price: number; quantity: number }[] = []
  for (const rest of book) {
    if (remaining <= 0) break
    const qty = round4(Math.min(remaining, rest.remaining_quantity))
    if (qty <= 0) continue
    const [buyOrder, sellOrder, buyer, seller] = buying
      ? [order.id, rest.id, order.user_id, rest.user_id]
      : [rest.id, order.id, rest.user_id, order.user_id]
    const cost = rest.price * qty
    const fill = (id: string) => q(db,
      `UPDATE zites_orders SET remaining_quantity = ROUND(remaining_quantity - ?1, 4),
       status = CASE WHEN remaining_quantity - ?1 <= 0.00001 THEN 'filled' ELSE 'partial' END, updated_at = ${NOW} WHERE id = ?2`, qty, id)
    try {
      await db.batch([
        q(db, "UPDATE users SET balance = ROUND(balance - ?, 4), zites_balance = zites_balance + ? WHERE id = ?", cost, qty, buyer),
        q(db, "UPDATE users SET balance = ROUND(balance + ?, 4), zites_balance = zites_balance - ? WHERE id = ?", cost, qty, seller),
        fill(buyOrder),
        fill(sellOrder),
        q(db, "INSERT INTO zites_trades (buy_order_id, sell_order_id, buyer_id, seller_id, price, quantity) VALUES (?, ?, ?, ?, ?, ?)",
          buyOrder, sellOrder, buyer, seller, rest.price, qty),
        setSetting(db, "zites_last_price", rest.price),
      ])
    } catch {
      // cancel the resting order if its owner can no longer cover it
      await run(db,
        `UPDATE zites_orders SET status = 'cancelled', updated_at = ${NOW} WHERE id = ?1 AND ${OPEN} AND EXISTS (
           SELECT 1 FROM users u WHERE u.id = zites_orders.user_id AND
           CASE zites_orders.side WHEN 'sell' THEN u.zites_balance < MIN(zites_orders.remaining_quantity, ?2)
           ELSE u.balance < zites_orders.price * MIN(zites_orders.remaining_quantity, ?2) END)`, rest.id, qty)
      continue
    }
    trades.push({ price: rest.price, quantity: qty })
    remaining = round4(remaining - qty)
  }
  // market orders never rest on the book
  if (order.order_type === "market" && remaining > 0) {
    await run(db, `UPDATE zites_orders SET status = ?, remaining_quantity = 0, updated_at = ${NOW} WHERE id = ? AND ${OPEN}`,
      trades.length ? "filled" : "cancelled", order.id)
  }
  return { filled: round4(order.quantity - remaining), trades }
}

mining.post("/zites/orders", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user
  const b = await body(c)
  const { side, order_type } = b
  const quantity = round4(Number(b.quantity))
  const price = order_type === "limit" ? round4(Number(b.price)) : null
  need(side === "buy" || side === "sell", 400, "side must be buy or sell")
  need(order_type === "market" || order_type === "limit", 400, "order_type must be market or limit")
  need(quantity >= 0.0001 && quantity <= 1e9, 400, "Quantity must be at least 0.0001")
  if (order_type === "limit") need(price! > 0 && price! <= 1e6, 400, "Limit orders require a price greater than 0")
  if (side === "sell") need(me.zites_balance >= quantity, 400, "Insufficient Zites balance")
  else {
    const best = price ?? (await one(db, `SELECT MIN(price) AS p FROM zites_orders WHERE side = 'sell' AND ${OPEN}`)).p ?? 0
    need(me.balance >= best * quantity, 400, "Insufficient balance")
  }
  const order = await one(db,
    "INSERT INTO zites_orders (user_id, side, order_type, price, quantity, remaining_quantity) VALUES (?, ?, ?, ?, ?, ?) RETURNING *",
    me.id, side, order_type, price, quantity, quantity)
  const result = await matchOrder(db, order)
  live(c, "zites")
  return json({ success: true, order: await one(db, "SELECT * FROM zites_orders WHERE id = ?", order.id), ...result })
})
