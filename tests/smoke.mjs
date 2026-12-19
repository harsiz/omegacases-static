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
  await call("POST", "/api/payments/webhook", { payment_id: 1, payment_status: "finished" }, null, 503)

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
  await call("POST", "/api/payments/withdraw", { amount: 3, crypto: "BTC", wallet_address: "abc" }, A2)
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

  // admin tools
  assert.equal((await call("GET", "/api/admin/stats", null, A2)).players, 2)
  await call("GET", "/api/admin/stats", null, B, 403)
  const [pending] = await call("GET", "/api/admin/withdrawals", null, A2)
  await call("POST", `/api/admin/withdrawals/${pending.id}`, { status: "rejected" }, A2)
  await call("POST", `/api/admin/withdrawals/${pending.id}`, { status: "rejected" }, A2, 404)
  // deleting an item takes owned copies with it and cancels trades that included it
  const [owned] = (await call("GET", `/api/inventory/${b.user.id}`, null, B)).items
  await call("POST", "/api/trades", { receiver_id: a.user.id, sender_items: [owned.id] }, B)
  assert.ok((await call("GET", `/api/admin/items/${owned.item_id}/usage`, null, A2)).copies > 0)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, B, 403)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, A2)
  await call("DELETE", `/api/admin/items/${owned.item_id}`, null, A2, 404)
  assert.ok((await call("GET", `/api/inventory/${b.user.id}`, null, B)).items.every((i) => i.item_id !== owned.item_id))
  const { sent } = await call("GET", "/api/trades", null, B)
  assert.ok(sent.length && sent.every((t) => t.status === "cancelled"))

  await call("PATCH", `/api/admin/users/${b.user.id}`, { banned: true }, A2)
  await call("GET", "/api/daily", null, B, 401)
  await call("GET", "/api/daily", null, write, 401)
  await call("POST", "/api/auth/login", { username: "bob", password: "hunter22" }, null, 403)
  console.log("\nSMOKE TEST PASSED")
} finally {
  stop()
}
