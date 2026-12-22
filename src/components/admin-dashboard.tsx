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

/** Where deposits go, what Zites can buy, and a check that Tatum works */
export function PaymentSettings() {
  const COINS = ["BTC", "LTC", "BCH"]
  const [addresses, setAddresses] = useState<Record<string, string>>({})
  const [zitesPrice, setZitesPrice] = useState("")
  const [report, setReport] = useState<Record<string, string> | null>(null)
  const [key, setKey] = useState("")
  const [keyState, setKeyState] = useState<{ source: string | null; hint: string | null } | null>(null)
  const loadKey = () => get("/api/admin/payments/key").then(setKeyState)
  const saveKey = async (value: string) => {
    if (await send("/api/admin/payments/key", "POST", { key: value })) { setKey(""); loadKey() }
  }
  useEffect(() => {
    loadKey()
    get("/api/admin/settings").then((s) => {
      if (!s) return
      setAddresses(s.deposit_addresses ?? {})
      setZitesPrice(String(s.zites_case_price ?? 1))
    })
  }, [])
  const saveAddresses = async () => (await send("/api/admin/settings", "POST", { key: "deposit_addresses", value: addresses })) && alert("Saved")
  const saveZites = async () => (await send("/api/admin/settings", "POST", { key: "zites_case_price", value: Number(zitesPrice) })) && alert("Saved")
  const test = async () => { setReport(null); setReport(await get("/api/admin/payments/test") ?? { error: "Could not run the test" }) }
  return (
    <>
      <div className={box}>
        <h3 className="text-sm font-bold">Crypto deposits (Tatum)</h3>
        <p className="text-xs text-muted-foreground">Paste your own wallet address for each coin you want to accept. Players pay an exact amount to it and the site credits them after 1 confirmation. Leave a coin empty to turn it off.</p>
        <div className="flex flex-col gap-2 rounded-lg border border-border/60 p-3">
          <p className="text-xs">
            <b>Tatum API key:</b>{" "}
            {keyState?.source === "secret" ? `set as a Cloudflare secret (${keyState.hint}). It takes priority over one saved here.`
              : keyState?.source === "settings" ? `saved here (${keyState.hint})`
              : "not set yet"}
          </p>
          <div className="flex gap-2">
            <Input type="password" autoComplete="off" aria-label="Tatum API key" placeholder="Paste your Tatum API key" value={key} onChange={(e) => setKey(e.target.value)} />
            <Button onClick={() => saveKey(key)} disabled={!key.trim()}>Save key</Button>
            {keyState?.source === "settings" && <Button variant="outline" onClick={() => saveKey("")}>Remove</Button>}
          </div>
          <p className="text-xs text-muted-foreground">The key is stored on the server and never shown again. Real deposits are credited as soon as it works.</p>
        </div>
        {COINS.map((coin) => (
          <div key={coin} className="flex items-center gap-2">
            <span className="w-10 text-sm font-semibold">{coin}</span>
            <Input aria-label={`${coin} address`} placeholder={`Your ${coin} address`} value={addresses[coin] ?? ""} onChange={(e) => setAddresses({ ...addresses, [coin]: e.target.value.trim() })} />
          </div>
        ))}
        <div className="flex gap-2">
          <Button onClick={saveAddresses}>Save addresses</Button>
          <Button variant="outline" onClick={test}>Test connection</Button>
        </div>
        {report && (
          <ul className="text-xs flex flex-col gap-1">
            {Object.entries(report).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}
          </ul>
        )}
      </div>
      <div className={box}>
        <h3 className="text-sm font-bold">Zites for cases</h3>
        <p className="text-xs text-muted-foreground">How many Zites one case costs when a player spends Zites.</p>
        <div className="flex gap-2">
          <Input type="number" min={0.0001} step="any" className="w-28" aria-label="Zites per case" value={zitesPrice} onChange={(e) => setZitesPrice(e.target.value)} />
          <Button onClick={saveZites} disabled={!Number(zitesPrice)}>Save</Button>
        </div>
      </div>
    </>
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

/** A player's items, with buttons to take copies away */
function ItemsDialog({ user, onClose }: { user: any; onClose: () => void }) {
  const [groups, setGroups] = useState<{ id: string; name: string; count: number }[] | null>(null)
  const [error, setError] = useState("")
  const load = () => get(`/api/inventory/${user.id}`).then((d) => {
    const by = new Map<string, { id: string; name: string; count: number }>()
    for (const inv of d?.items ?? []) {
      const g = by.get(inv.item_id) ?? { id: inv.item_id, name: inv.items?.name ?? "?", count: 0 }
      g.count++
      by.set(inv.item_id, g)
    }
    setGroups([...by.values()].sort((a, b) => a.name.localeCompare(b.name)))
  })
  useEffect(() => { load() }, [])
  const remove = async (item_id: string, count: number | "all") => {
    setError("")
    const res = await api(`/api/admin/users/${user.id}/remove-items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ item_id, count }) })
    if (!res.ok) setError((await res.json()).error)
    load()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{user.username}'s items</DialogTitle>
          <DialogDescription>Removed items are gone for good, along with their listings. Pending trades with them are cancelled.</DialogDescription>
        </DialogHeader>
        {groups === null ? <p className="text-sm text-muted-foreground">Loading…</p>
          : groups.length === 0 ? <p className="text-sm text-muted-foreground">No items.</p>
          : groups.map((g) => (
            <div key={g.id} className="flex items-center justify-between gap-2 text-sm border-t border-border/50 pt-2">
              <span><b>{g.name}</b> × {g.count}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => remove(g.id, 1)}>Remove 1</Button>
                {g.count > 1 && <Button size="sm" variant="destructive" onClick={() => remove(g.id, "all")}>Remove all</Button>}
              </span>
            </div>
          ))}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  )
}

export function Players() {
  const [itemsOf, setItemsOf] = useState<any>(null)
  const [give, setGive] = useState<{ user: any; kind: "money" | "cases" } | null>(null)
  const [query, setQuery] = useState("")
  const [users, setUsers] = useState<any[]>([])
  const load = () => get(`/api/admin/users?query=${encodeURIComponent(query)}`).then((d) => d && setUsers(d))
  useEffect(() => { load() }, [query])

  const ban = async (u: any) => {
    if (confirm(`${u.banned ? "Unban" : "Ban"} ${u.username}?`) && (await send(`/api/admin/users/${u.id}`, "PATCH", { banned: !u.banned }))) load()
  }
  const setAdmin = async (u: any) => {
    if (confirm(u.admin ? `Remove admin rights from ${u.username}?` : `Make ${u.username} an admin? They will be able to change everything on this site, including money.`)
      && (await send(`/api/admin/users/${u.id}`, "PATCH", { admin: !u.admin }))) load()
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
            <Button size="sm" variant="outline" onClick={() => setItemsOf(u)}>Items</Button>
            <Button size="sm" variant="outline" onClick={() => reset(u)}>Reset password</Button>
            {!u.admin && <Button size="sm" variant="outline" onClick={() => ban(u)}>{u.banned ? "Unban" : "Ban"}</Button>}
            {!u.banned && <Button size="sm" variant="outline" onClick={() => setAdmin(u)}>{u.admin ? "Remove admin" : "Make admin"}</Button>}
          </span>
        </div>
      ))}
      {itemsOf && <ItemsDialog user={itemsOf} onClose={() => setItemsOf(null)} />}
      {give && <GiveDialog target={give} onClose={() => setGive(null)} onDone={() => { setGive(null); load() }} />}
    </div>
  )
}

const localInput = (iso?: string | null) => (iso ? new Date(Date.parse(iso) - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "")
const niceDate = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })

/** Pick when an item joins the cases and when it leaves again */
function ScheduleDialog({ item, onClose, onDone }: { item: any; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(localInput(item.available_from))
  const [until, setUntil] = useState(localInput(item.available_until))
  const save = async (a: string, b: string) => {
    const iso = (v: string) => (v ? new Date(v).toISOString() : null)
    if (await send(`/api/admin/items/${item.id}`, "PATCH", { available_from: iso(a), available_until: iso(b) })) onDone()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Limited time: {item.name}</DialogTitle>
          <DialogDescription>Choose when it drops in cases. Leave a box empty for no limit. Times are in your own time zone. It leaves or joins the cases by itself, within a few minutes.</DialogDescription>
        </DialogHeader>
        <label className="text-sm font-semibold">Starts dropping</label>
        <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
        <label className="text-sm font-semibold">Stops dropping</label>
        <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => save("", "")}>No limit</Button>
          <Button onClick={() => save(from, until)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Small controls under each item in the admin item list */
export function ItemControls({ item, onChange }: { item: any; onChange: () => void }) {
  const edit = async (field: "likelihood" | "market_price", label: string) => {
    const value = prompt(`${label} for ${item.name}`, String(item[field]))
    if (value !== null && (await send(`/api/admin/items/${item.id}`, "PATCH", { [field]: value }))) onChange()
  }
  const [doomed, setDoomed] = useState<{ copies: number; owners: number } | null>(null)
  const [scheduling, setScheduling] = useState(false)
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
        {item.limited_time ? "add to cases" : "remove from cases"}
      </button>
      <button onClick={() => setScheduling(true)}>schedule</button>
      <button className="text-destructive" onClick={askDelete}>delete</button>
      {(item.available_from || item.available_until) && (
        <span className="basis-full text-[0.6rem] no-underline text-yellow-500">
          {item.available_from && `from ${niceDate(item.available_from)} `}{item.available_until && `until ${niceDate(item.available_until)}`}
        </span>
      )}
      {scheduling && <ScheduleDialog item={item} onClose={() => setScheduling(false)} onDone={() => { setScheduling(false); onChange() }} />}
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
