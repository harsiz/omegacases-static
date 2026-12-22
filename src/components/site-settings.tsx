// The Site tab in the admin panel: every setting from shared/settings.ts, grouped and saved one at a time
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { api, shrinkImage } from "@/lib/api"
import { FIELDS, SECTIONS, type Field } from "../../shared/settings"
import { loadSite } from "@/lib/site"

type Secret = { set: boolean; hint: string | null }
const show = (f: Field, v: unknown) =>
  f.type === "words" ? (v as string[]).join("\n") : f.type === "numbers" ? (v as number[]).join(", ") : String(v ?? "")
const parse = (f: Field, text: string): unknown =>
  f.type === "words" ? text.split(/\r?\n/) : f.type === "numbers" ? text.split(",").map((n) => n.trim()).filter(Boolean) : f.type === "number" ? (text === "" ? "" : Number(text)) : text

function FieldRow({ field, value, secret, onSave }: { field: Field; value: unknown; secret?: Secret; onSave: (key: string, v: unknown) => Promise<boolean> }) {
  const [text, setText] = useState(show(field, value))
  const [busy, setBusy] = useState(false)
  useEffect(() => setText(show(field, value)), [value])
  const changed = field.type === "secret" ? text.trim() !== "" : text !== show(field, value)

  const save = async (v: unknown = parse(field, text)) => {
    setBusy(true)
    const ok = await onSave(field.key, v)
    setBusy(false)
    if (ok && field.type === "secret") setText("")
  }
  const upload = async (file?: File) => {
    if (!file) return
    setBusy(true)
    const fd = new FormData()
    fd.append("file", await shrinkImage(file, 256))
    const res = await api("/api/admin/upload", { method: "POST", body: fd })
    const data = await res.json()
    if (!res.ok) { alert(data.error); setBusy(false); return }
    await save(data.url)
  }

  return (
    <div className="flex flex-col gap-1.5 border-t border-border/50 pt-3">
      <div className="flex items-center justify-between gap-3">
        <label className="text-sm font-semibold">{field.label}</label>
        {field.type === "bool" && <Switch checked={!!value} disabled={busy} onCheckedChange={(v) => save(v)} aria-label={field.label} />}
      </div>
      {field.help && <p className="text-xs text-muted-foreground">{field.help}</p>}
      {field.type === "secret" && <p className="text-xs">{secret?.set ? `Saved (${secret.hint})` : "Not set"}</p>}
      {field.type !== "bool" && (
        <div className="flex flex-wrap items-start gap-2">
          {field.type === "textarea" || field.type === "words" ? (
            <Textarea className="min-h-24 flex-1" value={text} onChange={(e) => setText(e.target.value)} />
          ) : field.type === "color" ? (
            <>
              <input type="color" className="h-9 w-14 rounded border border-border bg-transparent" value={text || "#5865f2"} onChange={(e) => setText(e.target.value)} aria-label={field.label} />
              {text && <Button variant="outline" size="sm" onClick={() => setText("")}>Reset</Button>}
            </>
          ) : field.type === "image" ? (
            <>
              <img src={String(value)} alt="" className="h-12 w-12 rounded-lg border border-border object-contain" />
              <Input type="file" accept="image/*" className="max-w-56" onChange={(e) => upload(e.target.files?.[0])} />
              <Input className="min-w-40 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="https://…" />
            </>
          ) : (
            <Input
              className="min-w-40 flex-1"
              type={field.type === "number" ? "number" : field.type === "secret" ? "password" : "text"}
              autoComplete="off"
              min={field.min} max={field.max} step={field.step}
              placeholder={field.type === "secret" ? "Paste the link" : undefined}
              value={text} onChange={(e) => setText(e.target.value)}
            />
          )}
          <Button size="sm" disabled={!changed || busy} onClick={() => save()}>Save</Button>
          {field.type === "secret" && secret?.set && <Button size="sm" variant="outline" disabled={busy} onClick={() => save("")}>Remove</Button>}
        </div>
      )}
    </div>
  )
}

export function SiteSettings() {
  const [data, setData] = useState<{ values: Record<string, any>; secrets: Record<string, Secret> } | null>(null)
  const [message, setMessage] = useState("")
  const load = () => api("/api/admin/config").then((r) => (r.ok ? r.json() : null)).then(setData)
  useEffect(() => { load() }, [])

  const save = async (key: string, value: unknown) => {
    const res = await api("/api/admin/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value }) })
    const out = await res.json()
    if (!res.ok) { setMessage(out.error); return false }
    setMessage("Saved")
    await load()
    loadSite(true)
    return true
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <p className="text-sm text-muted-foreground">Each setting saves on its own. Players see a change the next time they open or refresh the site.</p>
      {message && <p role="status" className={`text-sm ${message === "Saved" ? "text-green-600" : "text-destructive"}`}>{message}</p>}
      {SECTIONS.map((s) => (
        <section key={s.id} className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <div>
            <h3 className="font-bold">{s.title}</h3>
            <p className="text-xs text-muted-foreground">{s.help}</p>
          </div>
          {FIELDS.filter((f) => f.section === s.id).map((f) => (
            <FieldRow key={f.key} field={f} value={data.values[f.key]} secret={data.secrets[f.key]} onSave={save} />
          ))}
        </section>
      ))}
    </div>
  )
}
