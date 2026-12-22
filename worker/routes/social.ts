// Chat, notifications, profile settings and image uploads
import { makeFilter } from "../../shared/chat-filter"
import { config } from "../config"
import { auth, checkUsername } from "../auth"
import { all, attach, body, json, live, need, notify, one, q, router, run, safeUser, setting, PUBLIC_USER, type C, type User } from "../lib"

export const social = router()

social.get("/banner", async (c) => {
  const b = await setting<{ text?: string; color?: string } | null>(c.env.DB, "banner", null)
  return json({ text: b?.text ?? "", color: b?.color || "#1565c0" }, 200, { "Cache-Control": "public, max-age=60" })
})

social.get("/messages/conversations", auth, async (c) => {
  const me = c.var.user.id
  const msgs = await all(c.env.DB,
    "SELECT sender_id, receiver_id, content, read, created_at FROM messages WHERE type = 'dm' AND (sender_id = ?1 OR receiver_id = ?1) ORDER BY created_at DESC LIMIT 500", me)
  const convs = new Map<string, any>()
  for (const m of msgs) {
    const partner_id = m.sender_id === me ? m.receiver_id : m.sender_id
    if (!convs.has(partner_id)) convs.set(partner_id, { partner_id, last_message: m.content, last_at: m.created_at, unread: 0 })
    if (!m.read && m.receiver_id === me) convs.get(partner_id).unread++
  }
  const list = await attach(c.env.DB, [...convs.values()], "partner", "partner_id", "users", PUBLIC_USER)
  return json({ conversations: list.filter((x) => x.partner) })
})

async function history(db: D1Database, where: string, args: unknown[], limit: number) {
  const rows = await all(db, `SELECT * FROM messages WHERE ${where} ORDER BY created_at DESC LIMIT ?`, ...args, limit)
  return (await attach(db, rows, "sender", "sender_id", "users", PUBLIC_USER)).reverse()
}

social.get("/messages", async (c, next) => {
  if (c.req.query("type") !== "public" || c.req.query("unread_count")) return next()
  const limit = Math.min(Number(c.req.query("limit")) || 60, 100)
  const before = c.req.query("before")
  return json({
    messages: await history(c.env.DB, `type = 'public' ${before ? "AND created_at < ?" : ""}`, before ? [before] : [], limit),
  })
})

// everything below here is private to the signed-in user
social.get("/messages", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user.id
  if (c.req.query("unread_count")) {
    const row = await one(db, "SELECT COUNT(*) AS n FROM messages WHERE type = 'dm' AND receiver_id = ? AND read = 0", me)
    return json({ unread: row.n })
  }
  const other = c.req.query("with")
  need(other, 400, "Missing with")
  const limit = Math.min(Number(c.req.query("limit")) || 60, 100)
  const before = c.req.query("before")
  const messages = await history(db,
    `type = 'dm' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) ${before ? "AND created_at < ?" : ""}`,
    [me, other, other, me, ...(before ? [before] : [])], limit)
  await run(db, "UPDATE messages SET read = 1 WHERE type = 'dm' AND sender_id = ? AND receiver_id = ? AND read = 0", other, me)
  return json({ messages })
})

export async function sendMessage(c: C, me: User, type: unknown, receiverId: unknown, raw: unknown) {
  const db = c.env.DB
  const kind = type === "public" ? "public" : "dm"
  const content = typeof raw === "string" ? raw.trim() : ""
  need(content, 400, "Missing fields")
  need(content.length <= 500, 400, "Message too long (max 500 chars)")
  if (kind === "dm") need(await one(db, "SELECT 1 FROM users WHERE id = ?", receiverId), 400, "Missing receiver_id")
  const recent = await one(db, "SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > ?", me.id, new Date(Date.now() - 10_000).toISOString())
  need(recent.n < 8, 429, "You are sending messages too fast")

  const msg = await one(db, "INSERT INTO messages (sender_id, receiver_id, content, type) VALUES (?, ?, ?, ?) RETURNING *",
    me.id, kind === "dm" ? receiverId : null, kind === "public" ? makeFilter((await config(db)).blocked_words)(content) : content, kind)
  msg.sender = { id: me.id, username: me.username, profile_picture: me.profile_picture, plus: !!me.plus }
  msg.read = !!msg.read

  if (kind === "dm") {
    await notify(db, receiverId as string, "dm", "New Message", `${me.username} sent you a message`, `/chat?with=${me.id}`).run()
    live(c, "dm", msg, receiverId as string)
  } else {
    const names = [...new Set([...content.matchAll(/@([\w.-]+)/g)].map((m) => m[1].toLowerCase()))].slice(0, 10)
    if (names.length) {
      await run(db,
        `INSERT INTO notifications (user_id, type, title, body, link)
         SELECT id, 'mention', 'You were mentioned', ?1, '/chat/public' FROM users
         WHERE lower(username) IN (SELECT value FROM json_each(?2)) AND id <> ?3`,
        `${me.username} mentioned you in Public Chat`, JSON.stringify(names), me.id)
    }
    live(c, "chat", msg)
  }
  return msg
}

social.post("/messages", auth, async (c) => {
  const { receiver_id, content, type } = await body(c)
  return json(await sendMessage(c, c.var.user, type, receiver_id, content))
})

social.get("/notifications", auth, async (c) =>
  json({ notifications: await all(c.env.DB, "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", c.var.user.id) }))

social.post("/notifications", auth, async (c) => {
  const { ids, action } = await body(c)
  if (action === "read_all") {
    await run(c.env.DB, "UPDATE notifications SET read = 1 WHERE user_id = ?", c.var.user.id)
  } else {
    need(action === "read" && Array.isArray(ids) && ids.length, 400, "Invalid action")
    await run(c.env.DB, "UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))", c.var.user.id, JSON.stringify(ids))
  }
  return json({ success: true })
})

// ─── Images ─────────────────────────────────────────────────────────────────

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]

/** Stores an upload in D1 and returns its URL. The browser shrinks images before sending. */
export async function saveImage(db: D1Database, file: unknown): Promise<string> {
  need(file instanceof File && file.size > 0, 400, "No file provided")
  need(IMAGE_TYPES.includes(file.type), 400, "Only PNG, JPEG, WEBP or GIF images")
  need(file.size <= 900_000, 413, "Image is too large (max 900 KB)")
  const id = crypto.randomUUID()
  await run(db, "INSERT INTO files (id, type, data) VALUES (?, ?, ?)", id, file.type, await file.arrayBuffer())
  return `/files/${id}`
}

social.post("/settings", auth, async (c) => {
  const db = c.env.DB
  const me = c.var.user
  const form = await c.req.formData()
  const username = form.get("username")
  const avatar = form.get("avatar") as unknown
  const sets: D1PreparedStatement[] = []
  if (username && username !== me.username) {
    const name = checkUsername(username)
    need(!(await one(db, "SELECT 1 FROM users WHERE username = ? AND id <> ?", name, me.id)), 400, "Username already taken")
    sets.push(q(db, "UPDATE users SET username = ? WHERE id = ?", name, me.id))
  }
  if (avatar instanceof File && avatar.size > 0) {
    const url = await saveImage(db, avatar)
    sets.push(q(db, "UPDATE users SET profile_picture = ? WHERE id = ?", url, me.id))
    if (me.profile_picture?.startsWith("/files/")) sets.push(q(db, "DELETE FROM files WHERE id = ?", me.profile_picture.slice(7)))
  }
  need(sets.length, 400, "Nothing to update")
  await db.batch(sets)
  return json({ user: safeUser((await one<User>(db, "SELECT * FROM users WHERE id = ?", me.id))!) })
})
