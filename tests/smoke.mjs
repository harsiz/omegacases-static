// End-to-end check against a local Worker + D1. Run `npm run build` first.
import { spawn, execSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"

const state = mkdtempSync(join(tmpdir(), "oc-"))
const port = 8799
const BASE = `http://127.0.0.1:${port}`
execSync(`npx wrangler d1 migrations apply DB --local --persist-to "${state}"`, { stdio: "inherit", env: { ...process.env, CI: "1" } })
const server = spawn(`npx wrangler dev --port ${port} --persist-to "${state}"`, { shell: true, stdio: "inherit", detached: process.platform !== "win32" })
const stop = () => {
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" })
    else process.kill(-server.pid)
  } catch {}
  try { rmSync(state, { recursive: true, force: true }) } catch {}
}

async function call(method, path, body, token, expect = 200) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  })
  const text = await res.text()
  assert.equal(res.status, expect, `${method} ${path} -> ${res.status}: ${text}`)
  return text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text
}
const signUp = (username) => call("POST", "/api/auth/register", { username, password: "hunter22" })

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${BASE}/api/banner`); break } catch (e) {
      if (i > 60) throw e
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  assert.match(await call("GET", "/marketplace"), /<div id="root">/, "SPA fallback")

  const a = await signUp("alice")
  const b = await signUp("bob")
  assert.equal(a.user.admin, true, "first account is admin")
  assert.equal(b.user.admin, false)
  const A = a.session_token, B = b.session_token
  await call("POST", "/api/auth/login", { username: "ALICE", password: "hunter22" }).then((r) => assert.ok(r.session_token))
  const A2 = (await call("POST", "/api/auth/login", { username: "alice", password: "hunter22" })).session_token

  // security: no token, forged ids, non-admins
  await call("POST", "/api/cases/open", { user_id: b.user.id }, null, 401)
  await call("POST", "/api/admin/grant", { username: "bob", balance: 100, user_id: a.user.id }, B, 403)
  // deposits stay off until a Tatum key and addresses exist
  assert.equal((await call("GET", "/api/payments/config")).enabled, false)
  await call("POST", "/api/payments/deposit", { amount: 5, currency: "BTC" }, B, 503)
  await call("POST", "/api/payments/webhook", {}, null, 404)

  await call("POST", "/api/admin/grant", { username: "bob", balance: 100 }, A2)
  await call("POST", "/api/cases/buy", { qty: 100 }, B)
  const opened = await call("POST", "/api/cases/open", {}, B)
  assert.equal(opened.cases_remaining, 99)

  const inv = (await call("GET", `/api/inventory/${b.user.id}`)).items
  assert.equal(inv.length, 1)
  const listing = await call("POST", "/api/listings", { inventory_id: inv[0].id, price: 0.01 }, B)
  await call("POST", "/api/admin/grant", { username: "alice", balance: 5 }, A2)
  await call("POST", `/api/listings/${listing.id}`, {}, A2)
  await call("POST", `/api/listings/${listing.id}`, {}, A2, 404)
  assert.equal((await call("GET", "/api/listings")).total, 0)

  await call("POST", "/api/trades", { receiver_id: b.user.id, sender_balance: -5, receiver_balance: 0 }, A2, 400)
  const trade = await call("POST", "/api/trades", { receiver_id: b.user.id, sender_balance: 1, sender_items: [inv[0].id] }, A2)
  assert.equal((await call("GET", "/api/trades", null, B)).received.length, 1)
  await call("POST", `/api/trades/${trade.trade_id}`, { action: "accept" }, B)

  await call("POST", "/api/admin/grant", { username: "alice", cases: 5 }, A2)
  const { battle } = await call("POST", "/api/battles", { case_count: 3 }, B)
  const result = await call("POST", `/api/battles/${battle.id}/join`, {}, A2)
  assert.ok(result.winner_id)
  await call("POST", `/api/battles/${battle.id}/cancel`, {}, B, 409)
  assert.ok((await call("GET", `/api/battles/${battle.id}`)).rolls.length >= 6)

  await call("POST", "/api/messages", { type: "public", content: "hi @bob" }, A2)
  await call("POST", "/api/messages", { receiver_id: b.user.id, content: "psst" }, A2)
  assert.equal((await call("GET", "/api/messages?unread_count=1", null, B)).unread, 1)
  assert.equal((await call("GET", "/api/messages?type=public")).messages.length, 1)
  assert.equal((await call("GET", "/api/messages/conversations", null, B)).conversations.length, 1)
  await call("GET", `/api/messages?type=dm&with=${a.user.id}`, null, null, 401)

  // solo mine one block for real
  const chain = await call("GET", "/api/mining")
  for (let nonce = 0; ; nonce++) {
    // let idle connections close properly while we hash
    if (nonce % 20000 === 19999) await new Promise((r) => setImmediate(r))
    const hash = createHash("sha256").update(`${chain.previous_hash}${b.user.id.replace(/-/g, "")}${nonce}`).digest("hex")
    if (hash < chain.target) {
      await call("POST", "/api/mining", { miner_id: b.user.id, nonce, hash })
      break
    }
  }
  await call("POST", "/api/zites/orders", { side: "sell", order_type: "limit", price: 0.1, quantity: 10 }, B)
  const buy = await call("POST", "/api/zites/orders", { side: "buy", order_type: "market", quantity: 4 }, A2)
  assert.equal(buy.filled, 4)

  for (const path of ["/api/items/Omega%20Blade", "/api/leaderboard", "/api/search?query=a", "/api/rolls", "/api/sales", "/api/mining/blocks",
    "/api/mining/pools", "/api/zites", "/api/zites/book", "/api/users?username=bob", "/api/admin/settings"]) {
    await call("GET", path)
  }
  await call("GET", "/api/developer/apps", null, B)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }, A2)
  // withdrawals only go to real-looking addresses of listed coins, and can be cancelled while pending
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "abc" }, A2, 400)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "DOGE", wallet_address: "D8vFz4p1L37jdg47HXKtSrhAyHVwxaznWb" }, A2, 400)
  await call("POST", "/api/admin/grant", { username: "alice", balance: 10 }, A2)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }, A2)
  const [mineW] = await call("GET", "/api/payments/withdrawals", null, A2)
  const beforeCancel = await call("GET", `/api/users?id=${a.user.id}`)
  await call("POST", `/api/payments/withdrawals/${mineW.id}/cancel`, {}, A2)
  await call("POST", `/api/payments/withdrawals/${mineW.id}/cancel`, {}, A2, 404)
  assert.equal((await call("GET", `/api/users?id=${a.user.id}`)).balance, Math.round((beforeCancel.balance + 3) * 100) / 100)
  // buyer protection: the buyer pays it on top, the site owner receives it
  await call("POST", "/api/admin/settings", { key: "buyer_protection", value: 99 }, A2, 400)
  await call("POST", "/api/admin/settings", { key: "buyer_protection", value: 10 }, A2)
  const balance = async (id) => (await call("GET", `/api/users?id=${id}`)).balance
  await call("POST", "/api/cases/open", {}, B)
  const [fresh] = (await call("GET", `/api/inventory/${b.user.id}`)).items
  const cap = fresh.items.rarity === "Common" ? 0.04 : 0.1
  const offer = await call("POST", "/api/listings", { inventory_id: fresh.id, price: cap }, B)
  const [aliceBefore, bobBefore] = [await balance(a.user.id), await balance(b.user.id)]
  const bought = await call("POST", `/api/listings/${offer.id}`, {}, A2)
  assert.ok(bought.success)
  const fee = 0.01
  assert.equal(await balance(b.user.id), Math.round((bobBefore + cap) * 100) / 100)
  // alice is both buyer and owner here, so the fee comes straight back to her
  assert.equal(await balance(a.user.id), Math.round((aliceBefore - cap) * 100) / 100, `fee ${fee} nets to zero`)

  // a third player shows the fee actually leaving the buyer
  const carol = await call("POST", "/api/auth/register", { username: "carol", password: "hunter22" })
  const C3 = carol.session_token
  await call("POST", "/api/admin/grant", { username: "carol", balance: 1 }, A2)
  const [again] = (await call("GET", `/api/inventory/${a.user.id}`)).items.filter((i) => i.id === fresh.id)
  const resale = await call("POST", "/api/listings", { inventory_id: again.id, price: cap }, A2)
  const ownerBefore = await balance(a.user.id)
  await call("POST", `/api/listings/${resale.id}`, {}, C3)
  assert.equal(await balance(carol.user.id), Math.round((1 - cap - fee) * 100) / 100)
  assert.equal(await balance(a.user.id), Math.round((ownerBefore + cap + fee) * 100) / 100)

  // RAP counts every rarity, on the profile and the leaderboard
  const mine = await call("GET", `/api/inventory/${carol.user.id}`)
  assert.ok(mine.rap > 0 && mine.rap === mine.items[0].items.rap)

  // portfolio share and site stats
  const [holding] = await call("GET", "/api/portfolio", null, C3)
  assert.ok(holding.owned === 1 && holding.circulation >= 1)
  await call("GET", "/api/portfolio", null, null, 401)
  const stats = await call("GET", "/api/stats")
  assert.ok(stats.totals.sales >= 3 && stats.items.reduce((n, i) => n + i.circulation, 0) === stats.totals.items_in_circulation)

  // admins can pull a listing; the seller keeps the item
  const [spare] = (await call("GET", `/api/inventory/${carol.user.id}`)).items
  const pulled = await call("POST", "/api/listings", { inventory_id: spare.id, price: 0.01 }, C3)
  await call("DELETE", `/api/admin/listings/${pulled.id}`, null, B, 403)
  await call("DELETE", `/api/admin/listings/${pulled.id}`, null, A2)
  await call("DELETE", `/api/admin/listings/${pulled.id}`, null, A2, 404)
  assert.equal((await call("GET", "/api/listings")).total, 0)
  assert.ok((await call("GET", `/api/inventory/${carol.user.id}`)).items.some((i) => i.id === spare.id))

  // admins can take items out of an account; Zites buy cases
  const items = (await call("GET", `/api/inventory/${carol.user.id}`)).items
  await call("POST", `/api/admin/users/${carol.user.id}/remove-items`, { item_id: items[0].item_id }, C3, 403)
  assert.equal((await call("POST", `/api/admin/users/${carol.user.id}/remove-items`, { item_id: items[0].item_id, count: "all" }, A2)).removed >= 1, true)
  await call("POST", `/api/admin/users/${carol.user.id}/remove-items`, { item_id: items[0].item_id }, A2, 404)
  assert.equal((await call("GET", "/api/cases/zites-price")).price, 1)
  await call("POST", "/api/cases/buy-zites", { qty: 5 }, C3, 402)
  assert.equal((await call("POST", "/api/cases/buy-zites", { qty: 5 }, B)).cost, 5)
  await call("POST", "/api/admin/settings", { key: "zites_case_price", value: 0 }, A2, 400)
  await call("POST", "/api/admin/settings", { key: "deposit_addresses", value: { BTC: "nonsense" } }, A2, 400)
  await call("POST", "/api/admin/settings", { key: "deposit_addresses", value: { BTC: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" } }, A2)
  assert.match((await call("GET", "/api/admin/payments/test", null, A2)).key, /missing/)

  // the Tatum key can be saved in Settings by an admin, never leaks, and switches deposits on
  await call("POST", "/api/admin/payments/key", { key: "tk_test_1234567890" }, B, 403)
  await call("POST", "/api/admin/payments/key", { key: "no" }, A2, 400)
  await call("POST", "/api/admin/payments/key", { key: "tk_test_1234567890" }, A2)
  const keyInfo = await call("GET", "/api/admin/payments/key", null, A2)
  assert.deepEqual(keyInfo, { source: "settings", hint: "••••7890" })
  assert.ok(!JSON.stringify(await call("GET", "/api/admin/settings")).includes("tk_test"))
  assert.deepEqual(await call("GET", "/api/payments/config"), { enabled: true, coins: ["BTC"] })
  await call("POST", "/api/admin/payments/key", { key: "" }, A2)
  assert.equal((await call("GET", "/api/payments/config")).enabled, false)

  // support chat: private threads, admins answer
  await call("POST", "/api/support", { content: "" }, C3, 400)
  await call("POST", "/api/support", { content: "help" }, C3)
  assert.equal((await call("GET", "/api/support/unread", null, A2)).thread, carol.user.id)
  await call("GET", "/api/support/threads", null, C3, 403)
  await call("GET", `/api/support/threads/${carol.user.id}`, null, B, 403)
  await call("POST", `/api/support/threads/${carol.user.id}`, { content: "spoof" }, B, 403)
  assert.equal((await call("GET", "/api/support", null, B)).length, 0)
  assert.equal((await call("GET", "/api/support/threads", null, A2))[0].unread, 1)
  assert.equal((await call("GET", `/api/support/threads/${carol.user.id}`, null, A2))[0].content, "help")
  assert.equal((await call("GET", "/api/support/unread", null, A2)).unread, 0)
  await call("POST", `/api/support/threads/${carol.user.id}`, { content: "on it" }, A2)
  assert.equal((await call("GET", "/api/support/unread", null, C3)).unread, 1)
  assert.equal((await call("GET", "/api/support", null, C3)).length, 2)

  // daily case, once only
  assert.equal((await call("POST", "/api/daily", {}, B)).cases, 1)
  await call("POST", "/api/daily", {}, B, 429)

  // API keys and MCP
  const read = (await call("POST", "/api/keys", { name: "r" }, B)).key
  const write = (await call("POST", "/api/keys", { name: "w", can_write: true }, B)).key
  await call("GET", "/api/daily", null, read)
  await call("POST", "/api/cases/open", {}, read, 403)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "x" }, write, 403)
  await call("GET", "/api/keys", null, write, 403)
  await call("GET", "/api/%6Beys", null, write, 403)
  const rpc = (method, params, key, expect) => call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, key, expect)
  await rpc("tools/list", {}, B, 401)
  assert.ok((await rpc("initialize", {}, read)).result.serverInfo)
  const names = (await rpc("tools/list", {}, read)).result.tools.map((t) => t.name)
  assert.ok(names.includes("get_profile") && !names.includes("open_case") && !names.includes("admin_stats"))
  assert.equal((await rpc("tools/call", { name: "open_case", arguments: {} }, write)).result.isError, false)
  assert.ok((await rpc("tools/call", { name: "open_case", arguments: {} }, read)).error)
  // friendly MCP: instructions, argument hints, readable errors, helpful GET
  assert.match((await rpc("initialize", {}, write)).result.instructions, /OmegaCases/)
  const sell = (await rpc("tools/list", {}, write)).result.tools.find((t) => t.name === "sell_item")
  assert.ok(sell.inputSchema.properties.price.description && sell.inputSchema.required.includes("inventory_id"))
  const missing = (await rpc("tools/call", { name: "sell_item", arguments: {} }, write)).result
  assert.ok(missing.isError && /Missing "inventory_id"/.test(missing.content[0].text))
  assert.match((await rpc("tools/call", { name: "admin_stats", arguments: {} }, write)).error.message, /admins only/)
  assert.match((await rpc("tools/call", { name: "buy_listing", arguments: { listing_id: "x" } }, read)).error.message, /read-only/)
  assert.ok((await call("GET", "/mcp", null, null)).connect.url.endsWith("/mcp"))

  // admin tools
  assert.equal((await call("GET", "/api/admin/stats", null, A2)).players, 3)
  await call("GET", "/api/admin/stats", null, B, 403)
  const [pending] = await call("GET", "/api/admin/withdrawals", null, A2)
  await call("POST", `/api/admin/withdrawals/${pending.id}`, { status: "rejected" }, A2)
  await call("POST", `/api/admin/withdrawals/${pending.id}`, { status: "rejected" }, A2, 404)
  // deleting an item takes owned copies with it and cancels trades that included it
  const [owned] = (await call("GET", `/api/inventory/${b.user.id}`, null, B)).items
  await call("POST", "/api/trades", { receiver_id: a.user.id, sender_items: [owned.id] }, B)
  // limited time: a window with a future start keeps the item out for now, a passed end takes it out, "no limit" clears it
  const itemUrl = `/api/admin/items/${owned.item_id}`
  const hour = 3_600_000
  const iso = (ms) => new Date(Date.now() + ms).toISOString()
  await call("PATCH", itemUrl, { available_until: iso(hour) }, B, 403)
  await call("PATCH", itemUrl, { available_until: "soon" }, A2, 400)
  await call("PATCH", itemUrl, { available_from: iso(2 * hour), available_until: iso(hour) }, A2, 400)
  const waiting = await call("PATCH", itemUrl, { available_from: iso(hour) }, A2)
  assert.equal(waiting.limited_time, true, "out of the cases until its start")
  const open = await call("PATCH", itemUrl, { available_from: null, available_until: iso(hour) }, A2)
  assert.ok(open.available_until && open.available_from === null)
  await call("PATCH", itemUrl, { limited_time: false }, A2)
  assert.equal((await call("PATCH", itemUrl, { available_until: iso(-1000) }, A2)).limited_time, true, "ended items leave the cases")
  const cleared = await call("PATCH", itemUrl, { available_from: null, available_until: null, limited_time: false }, A2)
  assert.deepEqual([cleared.limited_time, cleared.available_from, cleared.available_until], [false, null, null])
  assert.ok((await call("GET", `/api/admin/items/${owned.item_id}/usage`, null, A2)).copies > 0)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, B, 403)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, A2)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, A2, 404)
  assert.ok((await call("GET", `/api/inventory/${b.user.id}`, null, B)).items.every((i) => i.item_id !== owned.item_id))
  const { sent } = await call("GET", "/api/trades", null, B)
  assert.ok(sent.length && sent.every((t) => t.status === "cancelled"))

  // the Site tab: public settings, validation, secrets, and the rules they control
  const site = await call("GET", "/api/site")
  assert.equal(site.site_name, "OmegaCases")
  assert.ok(!("blocked_words" in site) && !("discord_webhook_url" in site))
  await call("GET", "/api/admin/config", null, B, 403)
  await call("POST", "/api/admin/config", { key: "site_name", value: "Test Shop" }, B, 403)
  await call("POST", "/api/admin/config", { key: "nope", value: 1 }, A2, 400)
  await call("POST", "/api/admin/config", { key: "site_name", value: "" }, A2, 400)
  await call("POST", "/api/admin/config", { key: "withdrawal_fee_pct", value: 99 }, A2, 400)
  await call("POST", "/api/admin/config", { key: "accent_color", value: "red" }, A2, 400)
  await call("POST", "/api/admin/config", { key: "logo_url", value: "javascript:alert(1)" }, A2, 400)
  await call("POST", "/api/admin/config", { key: "site_name", value: "Test Shop" }, A2)
  assert.equal((await call("GET", "/api/site")).site_name, "Test Shop")
  await call("POST", "/api/admin/config", { key: "discord_webhook_url", value: "https://discord.com/api/webhooks/123456/abcdef" }, A2)
  const cfg = await call("GET", "/api/admin/config", null, A2)
  assert.equal(cfg.secrets.discord_webhook_url.set, true)
  assert.ok(!JSON.stringify(cfg).includes("abcdef") && !JSON.stringify(await call("GET", "/api/site")).includes("abcdef"))
  await call("POST", "/api/admin/config", { key: "discord_webhook_url", value: "" }, A2)
  // rules follow the settings
  await call("POST", "/api/admin/config", { key: "withdrawal_min", value: 20 }, A2)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }, A2, 400)
  await call("POST", "/api/admin/config", { key: "withdrawal_min", value: 3 }, A2)
  await call("POST", "/api/admin/config", { key: "withdraw_crypto", value: false }, A2)
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }, A2, 403)
  await call("POST", "/api/admin/config", { key: "withdraw_crypto", value: true }, A2)
  await call("POST", "/api/admin/config", { key: "blocked_words", value: ["banana"] }, A2)
  const said = await call("POST", "/api/messages", { type: "public", content: "i like banana and shit" }, A2)
  assert.equal(said.content, "i like ###### and shit")
  await call("POST", "/api/admin/config", { key: "registration_open", value: false }, A2)
  await call("POST", "/api/auth/register", { username: "latecomer", password: "hunter22" }, null, 403)
  await call("POST", "/api/admin/config", { key: "registration_open", value: true }, A2)
  await call("POST", "/api/auth/register", { username: "latecomer", password: "hunter22" })

  // making and removing admins
  await call("PATCH", `/api/admin/users/${b.user.id}`, { admin: true }, B, 403)
  await call("PATCH", `/api/admin/users/${b.user.id}`, { admin: true }, A2)
  await call("GET", "/api/admin/config", null, B)
  await call("PATCH", `/api/admin/users/${a.user.id}`, { admin: false }, B, 403)
  await call("PATCH", `/api/admin/users/${b.user.id}`, { admin: false }, B, 400)
  await call("PATCH", `/api/admin/users/${b.user.id}`, { admin: false }, A2)
  await call("GET", "/api/admin/config", null, B, 403)

  await call("PATCH", `/api/admin/users/${b.user.id}`, { banned: true }, A2)
  await call("GET", "/api/daily", null, B, 401)
  await call("GET", "/api/daily", null, write, 401)
  await call("POST", "/api/auth/login", { username: "bob", password: "hunter22" }, null, 403)
  console.log("\nSMOKE TEST PASSED")
} finally {
  stop()
}
