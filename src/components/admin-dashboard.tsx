// Stats, withdrawal queue, players, items and the daily reward
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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

export function Players() {
  const [query, setQuery] = useState("")
  const [users, setUsers] = useState<any[]>([])
  const load = () => get(`/api/admin/users?query=${encodeURIComponent(query)}`).then((d) => d && setUsers(d))
  useEffect(() => { load() }, [query])

  const grant = async (username: string) => {
    const balance = Number(prompt(`Balance to add to ${username} (negative removes)`, "0"))
    const cases = Number(prompt(`Cases to add to ${username}`, "0"))
    if ((balance || cases) && (await send("/api/admin/grant", "POST", { username, balance, cases }))) load()
  }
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
          <span className="flex gap-2">
            <Button size="sm" onClick={() => grant(u.username)}>Give</Button>
            <Button size="sm" variant="outline" onClick={() => reset(u)}>Reset password</Button>
            {!u.admin && <Button size="sm" variant="outline" onClick={() => ban(u)}>{u.banned ? "Unban" : "Ban"}</Button>}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Small controls under each item in the admin item list */
export function ItemControls({ item, onChange }: { item: any; onChange: () => void }) {
  const edit = async (field: "likelihood" | "market_price", label: string) => {
    const value = prompt(`${label} for ${item.name}`, String(item[field]))
    if (value !== null && (await send(`/api/admin/items/${item.id}`, "PATCH", { [field]: value }))) onChange()
  }
  return (
    <div className="flex flex-wrap gap-2 mt-1 text-[0.65rem] underline text-muted-foreground">
      <button onClick={() => edit("likelihood", "Drop weight")}>chance</button>
      <button onClick={() => edit("market_price", "Price")}>price</button>
      <button onClick={async () => (await send(`/api/admin/items/${item.id}`, "PATCH", { limited_time: !item.limited_time })) && onChange()}>
        {item.limited_time ? "enable" : "disable"}
      </button>
    </div>
  )
}
