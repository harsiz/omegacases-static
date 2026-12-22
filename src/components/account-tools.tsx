// Settings extras: change password, API keys for the MCP server, connected apps
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { reconnectLive } from "@/lib/live"
import { useAuth } from "@/lib/auth-context"
import { AgentSetup } from "@/components/agent-setup"

const post = (url: string, body: unknown) =>
  api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

export default function AccountTools() {
  const { user } = useAuth()
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const [passwordMsg, setPasswordMsg] = useState("")
  const [apps, setApps] = useState<any[]>([])

  const load = () => {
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

  const remove = async (url: string) => {
    await api(url, { method: "DELETE" })
    load()
  }

  return (
    <div className="flex flex-col gap-8 mt-10">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Change password</h2>
        <Input type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <Input type="password" placeholder="New password (6+ characters)" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button className="self-start" disabled={!current || password.length < 6} onClick={changePassword}>Change password</Button>
        {passwordMsg && <p className="text-sm text-muted-foreground">{passwordMsg}</p>}
      </section>

      <AgentSetup admin={!!user?.admin} />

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
