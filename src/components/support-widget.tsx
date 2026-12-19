// Live support chat in the bottom-right corner. Players talk to the admins; admins get an inbox that pops open.
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, LifeBuoy, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth-context"
import { useLive } from "@/lib/live"
import { Link } from "@/lib/router"

export const openSupport = () => window.dispatchEvent(new Event("oc:support"))

type Message = { id: string; from_admin: number; content: string; created_at: string }
type Thread = { user_id: string; username: string; unread: number; last_message: string }

const get = (url: string) => api(url).then((r) => (r.ok ? r.json() : null)).catch(() => null)

export default function SupportWidget() {
  const { user } = useAuth()
  const admin = !!user?.admin
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [threads, setThreads] = useState<Thread[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [unread, setUnread] = useState(0)
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  const [sending, setSending] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  // the conversation on screen: a player's own, or the one an admin picked
  const url = admin ? (selected ? `/api/support/threads/${selected}` : null) : "/api/support"

  const load = useCallback(async () => {
    if (!user || !open) return
    if (url) {
      const list = await get(url) // reading it marks it as read
      if (list) setMessages(list)
    }
    if (admin) {
      const list = await get("/api/support/threads")
      if (list) setThreads(list)
    }
    const u = await get("/api/support/unread")
    if (u) setUnread(u.unread)
  }, [user?.id, open, url, admin])

  /** Something unread arrived (or was waiting at sign-in): pop the panel open */
  const checkUnread = useCallback(async () => {
    const u = await get("/api/support/unread")
    if (!u) return
    setUnread(u.unread)
    if (u.unread > 0) {
      setOpen(true)
      if (u.thread) setSelected((current) => current ?? u.thread)
    }
  }, [])

  useEffect(() => {
    setOpen(false); setSelected(null); setMessages([]); setThreads([]); setUnread(0)
    if (user) checkUnread()
  }, [user?.id])
  useEffect(() => { load() }, [load])
  useLive("support", (e: { user_id: string; from_admin: boolean }) => {
    if (!user) return
    if (e.from_admin !== admin) {
      setOpen(true)
      if (admin) setSelected((current) => current ?? e.user_id)
    }
    load()
  })
  useLive("status", (connected: boolean) => { if (connected) load() })
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }) }, [messages, open])
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener("oc:support", show)
    return () => window.removeEventListener("oc:support", show)
  }, [])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url || !text.trim() || sending) return
    setSending(true); setError("")
    const res = await api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text }) })
    setSending(false)
    if (!res.ok) return setError((await res.json()).error)
    setText("")
    load()
  }

  const partner = threads.find((t) => t.user_id === selected)

  return (
    <div className="fixed right-3 bottom-14 lg:bottom-4 z-[60] flex flex-col items-end gap-2">
      {open && (
        <div role="dialog" aria-label="Support chat" className="w-[320px] max-w-[calc(100vw-1.5rem)] h-[420px] max-h-[70vh] flex flex-col rounded-xl border border-border bg-popover shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
            {admin && selected && (
              <button aria-label="Back to inbox" onClick={() => { setSelected(null); setMessages([]) }}><ArrowLeft size={16} /></button>
            )}
            <p className="text-sm font-bold flex-1 truncate">
              {admin ? (selected ? partner?.username ?? "Conversation" : "Support inbox") : "Support"}
            </p>
            <button aria-label="Close support chat" onClick={() => setOpen(false)}><X size={16} /></button>
          </div>

          {!user ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-4 text-center">
              <p className="text-sm text-muted-foreground">Sign in to chat with us.</p>
              <Button size="sm" asChild><Link href="/login" onClick={() => setOpen(false)}>Sign in</Link></Button>
            </div>
          ) : admin && !selected ? (
            <div className="flex-1 overflow-y-auto">
              {threads.length === 0 && <p className="text-sm text-muted-foreground text-center p-4">No messages yet.</p>}
              {threads.map((t) => (
                <button key={t.user_id} onClick={() => setSelected(t.user_id)} className="w-full text-left px-3 py-2 border-b border-border/50 hover:bg-muted">
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                    {t.username}
                    {t.unread > 0 && <span className="text-[0.6rem] bg-destructive text-white rounded-full px-1.5">{t.unread}</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground truncate">{t.last_message}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
                {!admin && messages.length === 0 && <p className="text-sm text-muted-foreground text-center">Ask us anything. An admin will reply here.</p>}
                {messages.map((m) => {
                  const mine = !!m.from_admin === admin
                  return (
                    <div key={m.id} className={`max-w-[85%] rounded-lg px-3 py-1.5 text-sm whitespace-pre-wrap break-words ${mine ? "self-end bg-primary text-primary-foreground" : "self-start bg-muted"}`}>
                      {m.content}
                    </div>
                  )
                })}
                <div ref={end} />
              </div>
              {error && <p className="px-3 text-xs text-destructive">{error}</p>}
              <form onSubmit={send} className="flex gap-2 p-2 border-t border-border">
                <Input value={text} maxLength={1000} placeholder="Type a message" aria-label="Message" onChange={(e) => setText(e.target.value)} />
                <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim() || sending}><Send size={15} /></Button>
              </form>
            </>
          )}
        </div>
      )}
      <button onClick={() => setOpen(!open)} aria-label="Support" className="relative h-12 w-12 rounded-full bg-primary text-primary-foreground shadow-lg flex items-center justify-center">
        <LifeBuoy size={22} />
        {unread > 0 && !open && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-destructive text-white text-[0.65rem] font-bold flex items-center justify-center px-1">{unread}</span>
        )}
      </button>
    </div>
  )
}
