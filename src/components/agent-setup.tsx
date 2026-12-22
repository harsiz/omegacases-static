// "AI agent" box: makes an API key and writes the message to paste into an AI assistant
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"

const REPO = "https://github.com/harsiz/omegacases-static"
const KEY_HERE = "PASTE_YOUR_API_KEY_HERE"

/** The message a non-coder pastes into an AI agent. It connects the agent to this site, and can also set up a new copy. */
export function agentPrompt(url: string, key: string, admin: boolean, canWrite: boolean) {
  const mcp = `${url}/mcp`
  return `Install and use the "omegacases" MCP server, with this API key.

MCP server name: omegacases
Address (Streamable HTTP): ${mcp}
Header: Authorization: Bearer ${key}
API key: ${key}

How to install it:
- Claude Code: run  claude mcp add --transport http omegacases ${mcp} --header "Authorization: Bearer ${key}"
- Any other agent: add a remote MCP server (type "http" or "streamable-http") with the address and header above. If it only supports local servers, use  npx mcp-remote ${mcp} --header "Authorization: Bearer ${key}"
After installing, restart the agent or reconnect MCP, then check it is connected.

What to do next:
1. Call the tool ${admin ? "admin_stats" : "get_profile"} to prove the connection works, then tell me in plain words what you can do for me with these tools.
2. ${canWrite ? "This key can make changes." : "This key is read-only, so you can only look."} Always ask me before you spend money, delete anything, ban someone or hand out balance.
3. Keep the API key secret. Never post it anywhere or save it in a public place.

I am not a programmer, so explain everything step by step in simple words and do the technical parts for me.
${admin ? `
ALSO, if I ask you to set up my own copy of this site (or to reconnect it to my own Cloudflare and domain):
- The code is here: ${REPO}  (clone it, or ask me to fork it on GitHub first)
- Read its README.md, then walk me through it one step at a time. Do the commands yourself when you can, or write one script I can run. Check each step worked before the next.
- The steps are: install Node.js and git; run npm install; run npx wrangler login (opens my browser, I approve it); create the database with npx wrangler d1 create omegacases; run npx wrangler d1 migrations apply DB --remote; run npm run build; run npx wrangler deploy.
- To use my own domain, it must be added to my Cloudflare account first (Websites, Add a site). Then deploy with  npx wrangler deploy --domain sub.mydomain.com  or in the Cloudflare dashboard open Workers, omegacases, Settings, Domains and Routes, Add, Custom domain. Cloudflare creates the DNS record itself.
- Afterwards: open the new site, press Register (the first account becomes the admin), then ask me for an API key from Admin, Settings, AI agent to connect again.
- Ask me before anything that cannot be undone, and never ask me to paste passwords or tokens into the chat. Cloudflare logins happen in my browser.
` : ""}`
}

const FREE_AGENTS = [
  { name: "Google Antigravity", note: "Has a free plan with a weekly limit. It also replaced Gemini CLI for free accounts.", link: "https://antigravity.google" },
  { name: "Grok Build", note: "xAI's coding agent. Free to try, but free use runs out quickly.", link: "https://x.ai/build" },
  { name: "OpenCode", note: "Free and open source. Works with free models and many providers.", link: "https://opencode.ai" },
  { name: "Claude Code", note: "Not free (needs a paid Claude plan), but the easiest one to set up.", link: "https://claude.com/claude-code" },
]

export function AgentSetup({ admin = false }: { admin?: boolean }) {
  const [keys, setKeys] = useState<any[]>([])
  const [name, setName] = useState("AI agent")
  const [canWrite, setCanWrite] = useState(admin)
  const [key, setKey] = useState("")
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)

  const load = () => api("/api/keys").then((r) => (r.ok ? r.json() : [])).then(setKeys)
  useEffect(() => { load() }, [])

  const create = async () => {
    setError("")
    const res = await api("/api/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, can_write: canWrite }) })
    const data = await res.json()
    if (!res.ok) return setError(data.error)
    setKey(data.key)
    load()
  }
  const remove = async (id: string) => {
    await api(`/api/keys/${id}`, { method: "DELETE" })
    load()
  }

  const prompt = agentPrompt(location.origin, key || KEY_HERE, admin, canWrite)
  const copy = async () => {
    await navigator.clipboard.writeText(prompt)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="rounded-xl border p-4 flex flex-col gap-3">
      <h3 className="text-sm font-bold">AI agent</h3>
      <p className="text-xs text-muted-foreground">
        Let an AI assistant {admin ? "run the site for you" : "play for you"}. Press <b>Create key</b>, then copy the message below and paste it into your assistant.
        {admin ? " It can also walk you through putting your own copy of the site online." : ""}
      </p>

      <div className="flex gap-2">
        <Input placeholder="Key name" value={name} onChange={(e) => setName(e.target.value)} />
        <Button size="sm" onClick={create}>Create key</Button>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
        Allow it to make changes{admin ? " (give money, edit items, change settings)" : " (spend, sell, chat)"}. Off means it can only look.
      </label>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">
        {key ? "Your new key is already in the message. It is only shown once, so copy it now." : "No key yet. The message below has a placeholder where the key goes."}
        {" "}A key can never withdraw money or change a password.
      </p>

      <Textarea readOnly value={prompt} rows={10} className="text-xs font-mono" onFocus={(e) => e.currentTarget.select()} />
      <Button size="sm" className="self-start" onClick={copy}>{copied ? "Copied!" : "Copy message"}</Button>

      {keys.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold">Your keys</p>
          {keys.map((k) => (
            <div key={k.id} className="flex items-center justify-between text-xs border border-border rounded-lg px-3 py-2">
              <span>{k.name} <span className="text-muted-foreground">({k.prefix}…, {k.can_write ? "can make changes" : "read-only"})</span></span>
              <Button size="sm" variant="ghost" onClick={() => remove(k.id)}>Delete</Button>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Lost a key? Delete it and make a new one. Keys are never shown twice.</p>
        </div>
      )}

      <div className="flex flex-col gap-1 border-t pt-3">
        <p className="text-xs font-semibold">Don't have an AI agent yet? Some you can try for free</p>
        {FREE_AGENTS.map((a) => (
          <p key={a.name} className="text-xs text-muted-foreground">
            <a className="text-primary underline" href={a.link} target="_blank" rel="noreferrer">{a.name}</a>: {a.note}
          </p>
        ))}
        <p className="text-xs text-muted-foreground">Free plans change often, so check each one's page for its current limits.</p>
      </div>
    </section>
  )
}
