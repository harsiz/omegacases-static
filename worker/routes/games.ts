// Case buying / opening, the live rolls feed, and battles
import { fairFloat, randomHex, rollItem, sha256Hex } from "../../shared/fair"
import { auth } from "../auth"
import { IN_CASES, all, attach, body, json, live, need, one, q, router, setting, run, PUBLIC_USER, type C } from "../lib"

export const SPIN_MS = 5500
const DEFAULT_PRICES = [{ qty: 10, price: 0.39 }, { qty: 100, price: 2.99 }, { qty: 1000, price: 9.99 }]
const casePrices = (db: D1Database) => setting(db, "case_prices", DEFAULT_PRICES)

const zitesCasePrice = (db: D1Database) => setting(db, "zites_case_price", 1)

export const games = router()

games.get("/cases/zites-price", async (c) => json({ price: await zitesCasePrice(c.env.DB) }))

/** Spend Zites (earned by mining or bought on the exchange) on cases */
games.post("/cases/buy-zites", auth, async (c) => {
  const qty = Math.floor(Number((await body(c)).qty))
  need(qty >= 1 && qty <= 1000, 400, "Choose between 1 and 1000 cases")
  const cost = Math.round(qty * (await zitesCasePrice(c.env.DB)) * 10000) / 10000
  const row = await one(c.env.DB,
    "UPDATE users SET zites_balance = ROUND(zites_balance - ?1, 4), cases_remaining = cases_remaining + ?2 WHERE id = ?3 AND zites_balance >= ?1 RETURNING zites_balance, cases_remaining",
    cost, qty, c.var.user.id)
  need(row, 402, "Not enough Zites")
  return json({ zites_balance: row.zites_balance, cases_remaining: row.cases_remaining, cost })
})

games.get("/cases/prices", async (c) => json(await casePrices(c.env.DB)))

games.post("/cases/buy", auth, async (c) => {
  const { qty } = await body(c)
  const entry = (await casePrices(c.env.DB)).find((p) => p.qty === qty)
  need(entry, 400, "Invalid quantity")
  const row = await one(c.env.DB,
    "UPDATE users SET balance = ROUND(balance - ?1, 2), cases_remaining = cases_remaining + ?2 WHERE id = ?3 AND balance >= ?1 RETURNING balance, cases_remaining",
    entry.price, entry.qty, c.var.user.id)
  need(row, 402, "Insufficient balance")
  return json({ newBalance: row.balance, cases_remaining: row.cases_remaining })
})

export async function openCase(c: C, userId: string, rawSeed: unknown) {
  const db = c.env.DB
  const clientSeed = String(rawSeed ?? "").trim().slice(0, 64) || "omegacases"
  const items = await all(db, `SELECT * FROM items WHERE ${IN_CASES} AND likelihood > 0`)
  need(items.length, 500, "No items available")

  const serverSeed = randomHex(32)
  const serverSeedHash = sha256Hex(serverSeed)
  const float = fairFloat(serverSeed, clientSeed, 0)
  const won = rollItem(items, float)
  const rollId = randomHex(16)

  // one transaction: the CHECK on cases_remaining aborts everything if the user has none left
  const [user] = await db.batch<any>([
    q(db, "UPDATE users SET cases_remaining = cases_remaining - 1, cases = cases + 1 WHERE id = ? RETURNING cases_remaining, username", userId),
    q(db, "INSERT INTO inventory (user_id, item_id) VALUES (?, ?)", userId, won.id),
    q(db, "INSERT INTO rolls (id, user_id, item_id, server_seed, server_seed_hash, client_seed, nonce, float) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
      rollId, userId, won.id, serverSeed, serverSeedHash, clientSeed, float),
    q(db, "UPDATE items SET first_unboxed_by = ? WHERE id = ? AND first_unboxed_by IS NULL", userId, won.id),
  ])
  const { cases_remaining, username } = user.results[0]
  // delayed so the live feed never spoils the spin animation
  live(c, "roll", {
    id: rollId, created_at: new Date().toISOString(), user_id: userId, item_id: won.id, username,
    item_name: won.name, image_url: won.image_url, rarity: won.rarity, rap: won.rap, delay: SPIN_MS,
  })
  return {
    wonItem: won, cases_remaining, roll_id: rollId,
    server_seed_hash: serverSeedHash, server_seed: serverSeed, client_seed: clientSeed, nonce: 0, float,
  }
}

games.post("/cases/open", auth, async (c) => json(await openCase(c, c.var.user.id, (await body(c)).client_seed)))

games.get("/rolls", async (c) => {
  const limit = Math.min(Math.max(1, Number(c.req.query("limit")) || 30), 200)
  const before = new Date(Date.now() - SPIN_MS).toISOString()
  return json(await all(c.env.DB,
    `SELECT r.id, r.created_at, r.user_id, r.item_id, u.username, i.name AS item_name, i.image_url, i.rarity, i.rap
     FROM rolls r JOIN users u ON u.id = r.user_id JOIN items i ON i.id = r.item_id
     WHERE r.created_at <= ? ORDER BY r.created_at DESC LIMIT ?`, before, limit))
})

games.get("/rolls/verify", async (c) => {
  const id = c.req.query("id")
  need(id, 400, "id required")
  const roll = await one(c.env.DB,
    "SELECT id, created_at, user_id, item_id, server_seed, server_seed_hash, client_seed, nonce, float FROM rolls WHERE id = ?", id)
  need(roll && Date.parse(roll.created_at) <= Date.now() - SPIN_MS, 404, "Roll not found")
  const user = await one(c.env.DB, "SELECT username FROM users WHERE id = ?", roll.user_id)
  const item = await one(c.env.DB, "SELECT name, rarity, image_url, rap FROM items WHERE id = ?", roll.item_id)
  const recomputed_hash = roll.server_seed ? sha256Hex(roll.server_seed) : null
  const recomputed_float = roll.server_seed ? fairFloat(roll.server_seed, roll.client_seed, roll.nonce) : null
  return json({
    ...roll,
    username: user?.username ?? "unknown",
    item,
    recomputed_hash,
    recomputed_float,
    verified: !!roll.server_seed && recomputed_hash === roll.server_seed_hash && Math.abs(recomputed_float! - roll.float) < 1e-9,
    preimage: roll.server_seed ? `${roll.client_seed}:${roll.nonce}:0` : null,
    algorithm: "HMAC-SHA256(serverSeed, clientSeed:nonce:0) → first 8 hex chars as uint32 / 0x100000000",
  })
})

// ─── Battles ────────────────────────────────────────────────────────────────

games.get("/battles", async (c) => {
  const battles = await all(c.env.DB,
    "SELECT id, creator_id, case_count, created_at, status, exclusive, max_players FROM battles WHERE status = 'waiting' ORDER BY created_at DESC LIMIT 50")
  return json({ battles: await attach(c.env.DB, battles, "creator", "creator_id", "users", PUBLIC_USER) })
})

games.post("/battles", auth, async (c) => {
  const { case_count, exclusive = false, max_players = 2 } = await body(c)
  need([2, 3, 4].includes(max_players), 400, "max_players must be 2, 3, or 4")
  need(Number.isInteger(case_count) && case_count >= 1 && case_count <= 50, 400, "case_count must be between 1 and 50")
  const db = c.env.DB
  const cost = case_count * (exclusive ? 100 : 1)
  need(c.var.user.cases_remaining >= cost, 402, "Not enough cases")
  const id = randomHex(16)
  await db.batch([
    q(db, "UPDATE users SET cases_remaining = cases_remaining - ? WHERE id = ?", cost, c.var.user.id),
    q(db, "INSERT INTO battles (id, creator_id, case_count, exclusive, max_players) VALUES (?, ?, ?, ?, ?)",
      id, c.var.user.id, case_count, exclusive ? 1 : 0, max_players),
  ])
  const battle = await one(db, "SELECT * FROM battles WHERE id = ?", id)
  live(c, "battle", { id })
  return json({ battle })
})

games.get("/battles/:id", async (c) => {
  const db = c.env.DB
  const battle = await one(db, "SELECT * FROM battles WHERE id = ?", c.req.param("id"))
  need(battle, 404, "Battle not found")
  for (const slot of ["creator", "joiner", "joiner2", "joiner3"]) {
    await attach(db, [battle], slot, `${slot}_id`, "users", PUBLIC_USER)
  }
  const rolls = await all(db, "SELECT * FROM battle_rolls WHERE battle_id = ? ORDER BY roll_index", battle.id)
  return json({ ...battle, rolls: await attach(db, rolls, "items", "item_id", "items", "*") })
})

games.post("/battles/:id/join", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user
  const battle = await one(db, "SELECT * FROM battles WHERE id = ?", c.req.param("id"))
  need(battle && battle.status === "waiting", 409, "Battle is no longer available")
  need(battle.creator_id !== me.id, 400, "Cannot join your own battle")
  need(![battle.joiner_id, battle.joiner2_id, battle.joiner3_id].includes(me.id), 400, "Already in this battle")

  const slots = ["joiner_id", "joiner2_id", "joiner3_id"].slice(0, battle.max_players - 1)
  const slot = slots.find((s) => !battle[s])
  need(slot, 409, "Battle is full")
  const cost = battle.case_count * (battle.exclusive ? 100 : 1)
  need(me.cases_remaining >= cost, 402, "Not enough cases")

  const pay = q(db, "UPDATE users SET cases_remaining = cases_remaining - ? WHERE id = ?", cost, me.id)
  // `slot` comes from the fixed list above; triggers abort if someone else claimed it first
  const claim = q(db, `UPDATE battles SET ${slot} = ? WHERE id = ?`, me.id, battle.id)

  if (slot !== slots[slots.length - 1]) {
    await db.batch([pay, claim])
    live(c, "battle", { id: battle.id })
    return json({ success: true, waiting_for_more: true })
  }

  // last player in: roll everything and settle in the same transaction
  const players: string[] = [battle.creator_id, ...slots.map((s) => (s === slot ? me.id : battle[s]))]
  const items = await all(db,
    `SELECT id, likelihood, market_price FROM items WHERE ${IN_CASES} AND likelihood > 0
     ${battle.exclusive ? "AND rarity IN ('Legendary','Omega')" : ""}`)
  need(items.length, 500, "No items available")

  const totals: Record<string, number> = Object.fromEntries(players.map((p) => [p, 0]))
  const rolls: any[] = []
  const rollFor = (user_id: string, round: number) => {
    const server_seed = randomHex(32)
    const float = fairFloat(server_seed, "battle", 0)
    const item = rollItem(items, float)
    const rap = Number(item.market_price)
    rolls.push({ user_id, item_id: item.id, round, roll_index: rolls.length, rap, float, server_seed })
    totals[user_id] += rap
  }
  const leaders = () => {
    const best = Math.max(...Object.values(totals))
    return players.filter((p) => Math.abs(totals[p] - best) < 1e-9)
  }
  for (let r = 0; r < battle.case_count; r++) for (const p of players) rollFor(p, r)
  // only players tied for first re-roll, at most 10 extra rounds (then the earliest player wins)
  for (let t = 0; t < 10 && leaders().length > 1; t++) for (const p of leaders()) rollFor(p, battle.case_count + t)
  const winner = leaders()[0]
  const payload = JSON.stringify(rolls)

  await db.batch([
    pay,
    q(db, `UPDATE battles SET ${slot} = ?, status = 'completed', winner_id = ?, completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      me.id, winner, battle.id),
    q(db, `INSERT INTO battle_rolls (battle_id, user_id, item_id, round, roll_index, rap, float, server_seed, client_seed, nonce)
           SELECT ?1, value->>'user_id', value->>'item_id', value->>'round', value->>'roll_index', value->>'rap', value->>'float', value->>'server_seed', 'battle', 0
           FROM json_each(?2)`, battle.id, payload),
    q(db, "INSERT INTO inventory (user_id, item_id) SELECT ?1, value->>'item_id' FROM json_each(?2)", winner, payload),
  ])
  live(c, "battle", { id: battle.id })
  return json({ success: true, winner_id: winner })
})

games.post("/battles/:id/cancel", auth, async (c) => {
  const db = c.env.DB
  const battle = await one(db, "SELECT * FROM battles WHERE id = ?", c.req.param("id"))
  need(battle, 404, "Battle not found")
  need(battle.creator_id === c.var.user.id, 403, "Only the creator can cancel")
  need(battle.status === "waiting", 409, "Battle cannot be cancelled")
  const cost = battle.case_count * (battle.exclusive ? 100 : 1)
  // refund everyone who is in at the moment of cancelling
  await db.batch([
    q(db, "UPDATE battles SET status = 'cancelled' WHERE id = ?", battle.id),
    q(db, `UPDATE users SET cases_remaining = cases_remaining + ?1 WHERE id IN (
             SELECT creator_id FROM battles WHERE id = ?2 UNION SELECT joiner_id FROM battles WHERE id = ?2
             UNION SELECT joiner2_id FROM battles WHERE id = ?2 UNION SELECT joiner3_id FROM battles WHERE id = ?2)`, cost, battle.id),
  ])
  live(c, "battle", { id: battle.id })
  return json({ success: true })
})
