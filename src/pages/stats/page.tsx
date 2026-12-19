// Site-wide item statistics
import { useEffect, useState } from "react"
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"
import { api } from "@/lib/api"
import { useLive } from "@/lib/live"
import { Link } from "@/lib/router"

type Item = { id: string; name: string; rarity: string; rap: number; circulation: number }
type Stats = { totals: Record<string, number>; items: Item[] }

const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const TILES: [string, string, (n: number) => string][] = [
  ["cases_opened", "Cases opened", (n) => n.toLocaleString()],
  ["items_in_circulation", "Items in circulation", (n) => n.toLocaleString()],
  ["total_value", "Total item value (RAP)", usd],
  ["sales_volume", "Marketplace volume", usd],
  ["sales", "Items sold", (n) => n.toLocaleString()],
  ["biggest_sale", "Biggest sale", usd],
  ["battles_played", "Battles played", (n) => n.toLocaleString()],
  ["players", "Players", (n) => n.toLocaleString()],
]
// fixed order; anything past the seventh item folds into "Other"
const SLICES = 7
const COLORS = "[--s1:#257de0] [--s2:#f47230] [--s3:#00b894] [--s4:#f2a600] [--s5:#ee7fac] [--s6:#008a17] [--s7:#6a4ce2] [--other:#9a9a9a] dark:[--s1:#338ced] dark:[--s2:#e76624] dark:[--s3:#00a888] dark:[--s4:#d28e05] dark:[--s5:#e24d8b] dark:[--s6:#0aac23] dark:[--s7:#9887ef] dark:[--other:#6b6b6b]"

export default function StatsPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const load = () => { api("/api/stats").then((r) => r.json()).then(setStats) }
  useEffect(load, [])
  useLive("changed", load)
  if (!stats) return <p className="py-16 text-center text-muted-foreground">Loading…</p>

  const total = stats.totals.items_in_circulation
  const percent = (n: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "0%")
  const owned = stats.items.filter((i) => i.circulation > 0)
  const rest = owned.slice(SLICES).reduce((sum, i) => sum + i.circulation, 0)
  const slices = [
    ...owned.slice(0, SLICES).map((i, n) => ({ name: i.name, value: i.circulation, color: `var(--s${n + 1})` })),
    ...(rest ? [{ name: "Other", value: rest, color: "var(--other)" }] : []),
  ]

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Item stats</h1>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {TILES.map(([key, label, format]) => (
          <div key={key} className="rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-xl font-bold">{format(stats.totals[key] ?? 0)}</p>
          </div>
        ))}
      </div>

      <section className={`rounded-xl border border-border p-4 ${COLORS}`}>
        <h2 className="font-bold mb-3">Market share by copies in circulation</h2>
        {slices.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has been unboxed yet.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-4 items-center">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={slices} dataKey="value" nameKey="name" outerRadius="90%" stroke="var(--background)" strokeWidth={2} isAnimationActive={false}>
                    {slices.map((s) => <Cell key={s.name} fill={s.color} />)}
                  </Pie>
                  <Tooltip
                    formatter={(v: number, name: string) => [`${v.toLocaleString()} copies (${percent(v)})`, name]}
                    contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8 }}
                    itemStyle={{ color: "var(--popover-foreground)" }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex flex-col gap-1.5 text-sm">
              {slices.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: s.color }} />
                  <span className="truncate flex-1">{s.name}</span>
                  <span className="tabular-nums font-semibold">{percent(s.value)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left">
            <tr><th className="p-2">Item</th><th className="p-2">Rarity</th><th className="p-2 text-right">Copies</th><th className="p-2 text-right">Share</th><th className="p-2 text-right">RAP</th><th className="p-2 text-right">Total value</th></tr>
          </thead>
          <tbody>
            {stats.items.map((i) => (
              <tr key={i.id} className="border-t border-border/50">
                <td className="p-2"><Link href={`/item/${encodeURIComponent(i.name)}`} className="hover:text-primary">{i.name}</Link></td>
                <td className="p-2 text-muted-foreground">{i.rarity}</td>
                <td className="p-2 text-right tabular-nums">{i.circulation.toLocaleString()}</td>
                <td className="p-2 text-right tabular-nums">{percent(i.circulation)}</td>
                <td className="p-2 text-right tabular-nums">{usd(i.rap)}</td>
                <td className="p-2 text-right tabular-nums">{usd(i.rap * i.circulation)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
