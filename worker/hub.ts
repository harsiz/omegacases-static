import { DurableObject } from "cloudflare:workers"
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto"
import type { Env } from "./lib"

type Who = { id: string; username: string } | null

/**
 * One Durable Object that (1) fans out realtime events over hibernating WebSockets and
 * (2) does password hashing, which needs more CPU than a free-plan Worker request gets.
 */
export class Hub extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const who = JSON.parse(request.headers.get("x-who") ?? "null") as Who
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, who ? [who.id] : [])
    server.serializeAttachment(who)
    this.presence()
    const protocol = request.headers.get("Sec-WebSocket-Protocol")
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: protocol ? { "Sec-WebSocket-Protocol": "oc" } : {},
    })
  }

  publish(topic: string, data: unknown, to?: string) {
    const msg = JSON.stringify({ topic, data })
    for (const ws of to ? this.ctx.getWebSockets(to) : this.ctx.getWebSockets()) {
      try { ws.send(msg) } catch {}
    }
  }

  private presence(leaving?: WebSocket) {
    const users = new Map<string, string>()
    let anon = 0
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue
      const who = ws.deserializeAttachment() as Who
      if (who) users.set(who.id, who.username)
      else anon++
    }
    this.publish("online", {
      count: users.size,
      visitors: users.size + anon,
      users: [...users].slice(0, 100).map(([userId, username]) => ({ userId, username })),
    })
  }

  webSocketMessage() {}
  webSocketClose(ws: WebSocket) { this.presence(ws) }
  webSocketError(ws: WebSocket) { this.presence(ws) }

  private hits = new Map<string, number[]>()

  /** Sliding-window rate limit, kept in memory */
  allow(key: string, max: number, windowMs: number) {
    const now = Date.now()
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs)
    if (recent.length >= max) return false
    this.hits.set(key, [...recent, now])
    if (this.hits.size > 5000) this.hits.clear()
    return true
  }

  /** Drop a user's open sockets (after a ban) */
  kick(userId: string) {
    for (const ws of this.ctx.getWebSockets(userId)) ws.close(1008, "signed out")
  }

  hashPassword(password: string) {
    const salt = randomBytes(16)
    return `pbkdf2$${salt.toString("hex")}$${pbkdf2Sync(password, salt, 100_000, 32, "sha256").toString("hex")}`
  }

  checkPassword(password: string, stored: string) {
    const [, salt, hash] = stored.split("$")
    if (!salt || !hash) return false
    return timingSafeEqual(pbkdf2Sync(password, Buffer.from(salt, "hex"), 100_000, 32, "sha256"), Buffer.from(hash, "hex"))
  }
}
