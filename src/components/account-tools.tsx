// Settings extras: change password, API keys for the MCP server, connected apps
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { reconnectLive } from "@/lib/live"

const post = (url: string, body: unknown) =>
  api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

export default function AccountTools() {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const [passwordMsg, setPasswordMsg] = useState("")
  const [keys, setKeys] = useState<any[]>([])
  const [apps, setApps] = useState<any[]>([])
  const [name, setName] = useState("")
  const [canWrite, setCanWrite] = useState(false)
  const [newKey, setNewKey] = useState("")
  const [error, setError] = useState("")

  const load = () => {
    api("/api/keys").then((r) => (r.ok ? r.json() : [])).then(setKeys)
    api("/api/connections").then((r) => (r.ok ? r.json() : [])).then(setApps)
  }
  useEffect(load, [])

  const changePassword = async () => {
    const res = await post("/api/auth/password", { current, password })
    const data = await res.json()
    if (!res.ok) return setPasswordMsg(data.error)
    localStorage.setItem("oc_session_token", data.session_token)
    reconnectLive()
    setCurrent("")
    setPassword("")
    setPasswordMsg("Password changed. Other devices and API keys were signed out.")
    load()
  }

  const createKey = async () => {
    setError("")
    const res = await post("/api/keys", { name, can_write: canWrite })
    const data = await res.json()
    if (!res.ok) return setError(data.error)
    setNewKey(data.key)
    setName("")
    load()
  }

  const remove = async (url: string) => {
    await api(url, { method: "DELETE" })
    load()
  }

  const command = `claude mcp add --transport http omegacases ${location.origin}/mcp --header "Authorization: Bearer ${newKey}"`

  return (
    <div className="flex flex-col gap-8 mt-10">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Change password</h2>
        <Input type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <Input type="password" placeholder="New password (6+ characters)" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button className="self-start" disabled={!current || password.length < 6} onClick={changePassword}>Change password</Button>
        {passwordMsg && <p className="text-sm text-muted-foreground">{passwordMsg}</p>}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">AI assistants (MCP) and API keys</h2>
        <p className="text-sm text-muted-foreground">
          Make a key to let an assistant such as Claude check your inventory, open cases or (for admins) run the site.
          Keys can never withdraw money or change your password.
        </p>
        <div className="flex gap-2">
          <Input placeholder="Key name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button onClick={createKey}>Create key</Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
          Allow actions (spend, sell, chat). Off means read-only.
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {newKey && (
          <div className="rounded-lg border border-primary/40 p-3 text-xs flex flex-col gap-2">
            <p className="font-semibold">Copy this now, it is only shown once:</p>
            <code className="break-all select-all">{newKey}</code>
            <p>For Claude Code, run:</p>
            <code className="break-all select-all">{command}</code>
          </div>
        )}
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between text-sm border border-border rounded-lg px-3 py-2">
            <span>{k.name} <span className="text-muted-foreground">({k.prefix}…, {k.can_write ? "full" : "read-only"})</span></span>
            <Button size="sm" variant="ghost" onClick={() => remove(`/api/keys/${k.id}`)}>Delete</Button>
          </div>
        ))}
      </section>

      {apps.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-bold">Connected apps</h2>
          {apps.map((a) => (
            <div key={a.id} className="flex items-center justify-between text-sm border border-border rounded-lg px-3 py-2">
              <span>{a.name} <span className="text-muted-foreground">({a.scopes.join(", ") || "no permissions"})</span></span>
              <Button size="sm" variant="ghost" onClick={() => remove(`/api/connections/${a.id}`)}>Revoke</Button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
