// How much of each item's circulation the signed-in player owns
import { useEffect, useState } from "react"
import { BarChart3 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth-context"
import { useLive } from "@/lib/live"
import { Link } from "@/lib/router"
import { RARITY_COLORS, type Rarity } from "@/lib/types"

type Holding = { id: string; name: string; image_url: string; rarity: Rarity; rap: number; owned: number; circulation: number }

const share = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(n / of < 0.1 ? 2 : 1)}%` : "0%")

export default function PortfolioPage() {
  const { user } = useAuth()
  const [holdings, setHoldings] = useState<Holding[] | null>(null)
  const load = () => { if (user) api("/api/portfolio").then((r) => (r.ok ? r.json() : [])).then(setHoldings) }
  useEffect(load, [user?.id])
  useLive("changed", load)

  const value = holdings?.reduce((sum, h) => sum + h.owned * h.rap, 0) ?? 0
  const count = holdings?.reduce((sum, h) => sum + h.owned, 0) ?? 0

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between gap-3 mb-5">
        <h1 className="text-3xl font-bold">Portfolio</h1>
        <Button variant="outline" asChild><Link href="/stats"><BarChart3 size={15} /> Item stats</Link></Button>
      </div>
      {!user ? (
        <p className="text-muted-foreground">Sign in to see your portfolio. <Link href="/login" className="text-primary underline">Sign in</Link></p>
      ) : !holdings ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : holdings.length === 0 ? (
        <p className="text-muted-foreground">You don't own any items yet. <Link href="/open" className="text-primary underline">Open a case</Link></p>
      ) : (
        <>
          <p className="text-muted-foreground mb-4">
            {count} items across {holdings.length} kinds, worth <strong className="text-primary">${value.toFixed(2)}</strong> RAP
          </p>
          <div className="flex flex-col gap-2">
            {holdings.map((h) => (
              <Link key={h.id} href={`/item/${encodeURIComponent(h.name)}`} className="flex items-center gap-3 rounded-xl border border-border p-3 hover:border-primary">
                <img src={h.image_url} alt="" className="w-12 h-12 object-contain" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold truncate">{h.name}</span>
                    <span className="font-bold tabular-nums">{share(h.owned, h.circulation)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted my-1">
                    <div className="h-full rounded-full" style={{ width: `${(h.owned / h.circulation) * 100}%`, background: RARITY_COLORS[h.rarity] }} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    You own {h.owned} of {h.circulation} · {h.rarity} · ${(h.owned * h.rap).toFixed(2)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
