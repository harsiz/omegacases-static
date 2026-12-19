// One shared WebSocket for every realtime feature
import { useEffect, useRef, useState } from "react"
import { clearCache, setOffline } from "./api"

type Handler = (data: any) => void
const handlers = new Map<string, Set<Handler>>()
const lastValue = new Map<string, unknown>()
let socket: WebSocket | null = null
let socketToken: string | null = null
let retry: ReturnType<typeof setTimeout> | undefined

function emit(topic: string, data: unknown) {
  // drop stored data before any handler refetches
  if (topic !== "online" && topic !== "status") clearCache()
  lastValue.set(topic, data)
  handlers.get(topic)?.forEach((h) => h(data))
}

function connect() {
  clearTimeout(retry)
  const token = localStorage.getItem("oc_session_token")
  if (socket && socketToken === token && socket.readyState <= WebSocket.OPEN) return
  if (socket) { socket.onclose = null; socket.close() }
  socketToken = token
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`
  socket = new WebSocket(url, token ? ["oc", token] : undefined)
  socket.onopen = () => { setOffline(false); emit("status", true) }
  socket.onmessage = (e) => {
    const { topic, data } = JSON.parse(e.data)
    emit(topic, data)
  }
  socket.onclose = () => {
    setOffline(true)
    emit("status", false)
    retry = setTimeout(connect, 2000 + Math.random() * 3000)
  }
}

/** Call after login/logout so the socket carries the right identity */
export const reconnectLive = () => connect()

export function useLive(topic: string, handler: Handler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const h: Handler = (d) => ref.current(d)
    if (!handlers.has(topic)) handlers.set(topic, new Set())
    handlers.get(topic)!.add(h)
    connect()
    if ((topic === "online" || topic === "status") && lastValue.has(topic)) h(lastValue.get(topic))
    return () => { handlers.get(topic)!.delete(h) }
  }, [topic])
}

export type Online = { count: number; visitors: number; users: { userId: string; username: string }[] }
export function useOnline(): Online {
  const [online, setOnline] = useState<Online>({ count: 0, visitors: 0, users: [] })
  useLive("online", setOnline)
  return online
}
