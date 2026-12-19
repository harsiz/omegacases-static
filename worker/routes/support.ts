// Live support chat: players write to the site, any admin answers
import { adminOnly, auth } from "../auth"
import { all, body, hub, json, live, need, one, router, run, type C } from "../lib"

export const support = router()

const thread = (db: D1Database, userId: string) => all(db,
  `SELECT * FROM (SELECT * FROM support_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 100) ORDER BY created_at`, userId)

async function send(c: C, userId: string, fromAdmin: boolean) {
  const content = String((await body(c)).content ?? "").trim().slice(0, 1000)
  need(content, 400, "Write a message first")
  need(await hub(c.env).allow(`support|${c.var.user.id}`, 20, 60_000), 429, "Slow down a little")
  await run(c.env.DB, "INSERT INTO support_messages (user_id, from_admin, content) VALUES (?, ?, ?)", userId, fromAdmin ? 1 : 0, content)
  const event = { user_id: userId, from_admin: fromAdmin }
  const admins = await all(c.env.DB, "SELECT id FROM users WHERE admin = 1")
  for (const id of new Set([userId, ...admins.map((a) => a.id)])) live(c, "support", event, id)
  return json({ success: true })
}

/** Unread count for the bubble, and for admins which conversation to open */
support.get("/support/unread", auth, async (c) => {
  const me = c.var.user
  const row = me.admin
    ? await one(c.env.DB, "SELECT COUNT(*) AS unread, (SELECT user_id FROM support_messages WHERE from_admin = 0 AND read = 0 ORDER BY created_at DESC LIMIT 1) AS thread FROM support_messages WHERE from_admin = 0 AND read = 0")
    : await one(c.env.DB, "SELECT COUNT(*) AS unread, NULL AS thread FROM support_messages WHERE user_id = ? AND from_admin = 1 AND read = 0", me.id)
  return json(row)
})

support.get("/support/threads", adminOnly, async (c) => json(await all(c.env.DB,
  `SELECT m.user_id, u.username, MAX(m.created_at) AS last_at,
          SUM(m.from_admin = 0 AND m.read = 0) AS unread,
          (SELECT content FROM support_messages l WHERE l.user_id = m.user_id ORDER BY l.created_at DESC LIMIT 1) AS last_message
   FROM support_messages m JOIN users u ON u.id = m.user_id
   GROUP BY m.user_id ORDER BY last_at DESC LIMIT 50`)))

support.get("/support", auth, async (c) => {
  await run(c.env.DB, "UPDATE support_messages SET read = 1 WHERE user_id = ? AND from_admin = 1 AND read = 0", c.var.user.id)
  return json(await thread(c.env.DB, c.var.user.id))
})
support.post("/support", auth, (c) => send(c, c.var.user.id, false))

support.get("/support/threads/:userId", adminOnly, async (c) => {
  const id = c.req.param("userId")
  await run(c.env.DB, "UPDATE support_messages SET read = 1 WHERE user_id = ? AND from_admin = 0 AND read = 0", id)
  return json(await thread(c.env.DB, id))
})
support.post("/support/threads/:userId", adminOnly, async (c) => {
  need(await one(c.env.DB, "SELECT 1 FROM users WHERE id = ?", c.req.param("userId")), 404, "User not found")
  return send(c, c.req.param("userId"), true)
})
