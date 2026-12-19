// Stats, withdrawal queue, players, items and the daily reward
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api } from "@/lib/api"

const send = async (url: string, method: string, body: unknown) => {
  const res = await api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const data = await res.json()
  if (!res.ok) alert(data.error)
  return res.ok
}
const get = (url: string) => api(url).then((r) => (r.ok ? r.json() : null))
const box = "rounded-xl border border-border p-4 flex flex-col gap-3"
const row = "flex flex-wrap items-center justify-between gap-2 text-sm border-t border-border/50 pt-2"

export function Overview() {
  const [stats, setStats] = useState<Record<string, number>>({})
  const [withdrawals, setWithdrawals] = useState<any[]>([])
  const [daily, setDaily] = useState("1")

  const load = () => {
    get("/api/admin/stats").then((d) => d && setStats(d))
    get("/api/admin/withdrawals").then((d) => d && setWithdrawals(d))
    get("/api/admin/settings").then((d) => d && setDaily(String(d.daily_cases ?? 1)))
  }
  useEffect(load, [])

  const resolve = async (id: string, status: string) => {
    if (!confirm(status === "rejected" ? "Reject and refund this request?" : "Mark as paid?")) return
    if (await send(`/api/admin/withdrawals/${id}`, "POST", { status })) load()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {Object.entries(stats).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground capitalize">{k.replace(/_/g, " ")}</p>
            <p className="text-xl font-bold">{v}</p>
          </div>
        ))}
      </div>
      <div className={box}>
        <h2 className="font-bold">Withdrawal requests</h2>
        {withdrawals.length === 0 && <p className="text-sm text-muted-foreground">Nothing waiting.</p>}
        {withdrawals.map((w) => (
          <div key={w.id} className={row}>
            <span className="break-all">
              <b>{w.username}</b> ${w.net_usd.toFixed(2)} via {w.crypto} to <code>{w.wallet_address}</code>
            </span>
            <span className="flex gap-2">
              <Button size="sm" onClick={() => resolve(w.id, "processed")}>Paid</Button>
              <Button size="sm" variant="outline" onClick={() => resolve(w.id, "rejected")}>Reject</Button>
            </span>
          </div>
        ))}
      </div>
      <div className={box}>
        <h2 className="font-bold">Daily free cases</h2>
        <div className="flex gap-2">
          <Input type="number" min={0} className="w-28" value={daily} onChange={(e) => setDaily(e.target.value)} />
          <Button onClick={async () => (await send("/api/admin/settings", "POST", { key: "daily_cases", value: Number(daily) })) && alert("Saved")}>Save</Button>
        </div>
        <p className="text-xs text-muted-foreground">0 turns the daily reward off.</p>
      </div>
    </div>
  )
}

/** The fee a buyer pays on top of a marketplace price */
export function ProtectionSetting() {
  const [percent, setPercent] = useState("")
  useEffect(() => { get("/api/admin/settings").then((s) => s && setPercent(String(s.buyer_protection ?? 5))) }, [])
  const save = async () =>
    (await send("/api/admin/settings", "POST", { key: "buyer_protection", value: Number(percent) })) && alert("Saved")
  return (
    <div className={box}>
      <h3 className="text-sm font-bold">Buyer protection</h3>
      <p className="text-xs text-muted-foreground">Percent added to every marketplace purchase. The buyer pays it and it goes to the first admin account. 0 turns it off.</p>
      <div className="flex gap-2">
        <Input type="number" min={0} max={50} step="0.5" className="w-28" aria-label="Buyer protection percent" value={percent} onChange={(e) => setPercent(e.target.value)} />
        <Button onClick={save} disabled={percent === ""}>Save</Button>
      </div>
    </div>
  )
}

/** "Give money" and "Give cases" share this form; a negative number takes away */
function GiveDialog({ target, onClose, onDone }: { target: { user: any; kind: "money" | "cases" }; onClose: () => void; onDone: () => void }) {
  const { user, kind } = target
  const money = kind === "money"
  const [amount, setAmount] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    const res = await api("/api/admin/grant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: user.username, [money ? "balance" : "cases"]: Number(amount) }),
    })
    if (res.ok) return onDone()
    setError((await res.json()).error)
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Give {money ? "money" : "cases"} to {user.username}</DialogTitle>
          <DialogDescription>
            They have {money ? `$${user.balance.toFixed(2)}` : `${user.cases_remaining} cases`}. A negative number takes away.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input autoFocus required type="number" step={money ? "0.01" : "1"} value={amount}
            placeholder={money ? "Amount in USD" : "Number of cases"} onChange={(e) => setAmount(e.target.value)} />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !Number(amount)}>{money ? "Give money" : "Give cases"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Players() {
  const [give, setGive] = useState<{ user: any; kind: "money" | "cases" } | null>(null)
  const [query, setQuery] = useState("")
  const [users, setUsers] = useState<any[]>([])
  const load = () => get(`/api/admin/users?query=${encodeURIComponent(query)}`).then((d) => d && setUsers(d))
  useEffect(() => { load() }, [query])

  const ban = async (u: any) => {
    if (confirm(`${u.banned ? "Unban" : "Ban"} ${u.username}?`) && (await send(`/api/admin/users/${u.id}`, "PATCH", { banned: !u.banned }))) load()
  }
  const reset = async (u: any) => {
    const password = prompt(`New password for ${u.username} (6+ characters)`)
    if (password && (await send(`/api/admin/users/${u.id}`, "PATCH", { password }))) alert("Password changed")
  }

  return (
    <div className={box}>
      <Input placeholder="Search players" value={query} onChange={(e) => setQuery(e.target.value)} />
      {users.map((u) => (
        <div key={u.id} className={row}>
          <span>
            <b>{u.username}</b> ${u.balance.toFixed(2)} · {u.cases_remaining} cases
            {u.admin && " · admin"}{u.banned && " · banned"}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setGive({ user: u, kind: "money" })}>Give money</Button>
            <Button size="sm" onClick={() => setGive({ user: u, kind: "cases" })}>Give cases</Button>
            <Button size="sm" variant="outline" onClick={() => reset(u)}>Reset password</Button>
            {!u.admin && <Button size="sm" variant="outline" onClick={() => ban(u)}>{u.banned ? "Unban" : "Ban"}</Button>}
          </span>
        </div>
      ))}
      {give && <GiveDialog target={give} onClose={() => setGive(null)} onDone={() => { setGive(null); load() }} />}
    </div>
  )
}

/** Small controls under each item in the admin item list */
export function ItemControls({ item, onChange }: { item: any; onChange: () => void }) {
  const edit = async (field: "likelihood" | "market_price", label: string) => {
    const value = prompt(`${label} for ${item.name}`, String(item[field]))
    if (value !== null && (await send(`/api/admin/items/${item.id}`, "PATCH", { [field]: value }))) onChange()
  }
  const [doomed, setDoomed] = useState<{ copies: number; owners: number } | null>(null)
  const askDelete = async () => {
    const usage = await get(`/api/admin/items/${item.id}/usage`)
    if (usage) setDoomed(usage)
  }
  const remove = async () => {
    if (await send(`/api/admin/items/${item.id}`, "DELETE", {})) onChange()
    setDoomed(null)
  }
  return (
    <div className="flex flex-wrap gap-2 mt-1 text-[0.65rem] underline text-muted-foreground">
      <button onClick={() => edit("likelihood", "Drop weight")}>chance</button>
      <button onClick={() => edit("market_price", "Price")}>price</button>
      <button onClick={async () => (await send(`/api/admin/items/${item.id}`, "PATCH", { limited_time: !item.limited_time })) && onChange()}>
        {item.limited_time ? "enable" : "disable"}
      </button>
      <button className="text-destructive" onClick={askDelete}>delete</button>
      {doomed && (
        <Dialog open onOpenChange={(open) => !open && setDoomed(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Delete {item.name}?</DialogTitle>
              <DialogDescription>
                {doomed.copies
                  ? `This removes ${doomed.copies} owned copies from ${doomed.owners} player(s), with no refund. `
                  : "Nobody owns this item. "}
                Its listings, sales history and rolls go too, and pending trades with it are cancelled. This cannot be undone.
                To only stop it dropping, use disable instead.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDoomed(null)}>Cancel</Button>
              <Button variant="destructive" onClick={remove}>Delete item</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
