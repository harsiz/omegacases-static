import { useEffect, useState } from "react"
import { Gift } from "lucide-react"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth-context"

export default function DailyCase() {
  const { refreshUser } = useAuth()
  const [daily, setDaily] = useState<{ cases: number; ready: boolean; next_at: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api("/api/daily").then((r) => (r.ok ? r.json() : null)).then(setDaily)
  useEffect(() => { load() }, [])
  if (!daily || daily.cases < 1) return null

  const claim = async () => {
    setBusy(true)
    await api("/api/daily", { method: "POST" })
    await Promise.all([load(), refreshUser()])
    setBusy(false)
  }

  return (
    <div className="flex justify-center mb-4">
      <Button variant={daily.ready ? "default" : "outline"} disabled={!daily.ready || busy} onClick={claim} className="gap-2">
        <Gift size={16} />
        {daily.ready
          ? `Claim ${daily.cases} free daily case${daily.cases > 1 ? "s" : ""}`
          : `Next free case ${new Date(daily.next_at!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
      </Button>
    </div>
  )
}
