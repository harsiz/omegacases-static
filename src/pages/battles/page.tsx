"use client"
import { api } from "@/lib/api"

import { useState, useEffect, useCallback, useRef } from "react"
import { Link as NextLink } from "@/lib/router"
import { useRouter } from "@/lib/router"
import { Swords, Users, Plus, Loader2, ChevronRight, Crown, ArrowLeft, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useAuth } from "@/lib/auth-context"
import { useLive } from "@/lib/live"

interface BattleUser {
  id: string
  username: string
  profile_picture: string | null
  plus: boolean
}

interface Battle {
  id: string
  creator_id: string
  case_count: number
  exclusive: boolean
  max_players: number
  status: string
  created_at: string
  creator: BattleUser | null
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return "just now"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  return `${Math.floor(diff / 3_600_000)}h ago`
}

export default function BattlesPage() {
  const { user } = useAuth()
  const router = useRouter()
  const [battles, setBattles] = useState<Battle[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [joining, setJoining] = useState<string | null>(null)
  const [selectedCount, setSelectedCount] = useState(1)
  const [customMode, setCustomMode] = useState(false)
  const [customInput, setCustomInput] = useState("")
  const [exclusive, setExclusive] = useState(false)
  const [maxPlayers, setMaxPlayers] = useState<2 | 3 | 4>(2)
  const customInputRef = useRef<HTMLInputElement>(null)
  const [joinError, setJoinError] = useState<string | null>(null)

  const effectiveCount = customMode
    ? Math.max(1, Math.min(50, parseInt(customInput, 10) || 1))
    : selectedCount
  const caseCost = effectiveCount * (exclusive ? 100 : 1)

  const fetchBattles = useCallback(async () => {
    try {
      const res = await api("/api/battles")
      const data = res.ok ? await res.json() : {}
      setBattles(Array.isArray(data.battles) ? data.battles : [])
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchBattles()
  }, [fetchBattles])

  useLive("battle", () => fetchBattles())

  const createBattle = async () => {
    if (!user || creating) return
    setCreating(true)
    try {
      const res = await api("/api/battles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: user.id, case_count: effectiveCount, exclusive, max_players: maxPlayers as number }),
      })
      const data = res.ok ? await res.json() : null
      if (data?.battle?.id) {
        router.push(`/battles/${data.battle.id}`)
      } else {
        setJoinError(data?.error ?? "Failed to create battle")
      }
    } finally {
      setCreating(false)
    }
  }

  const joinBattle = async (battleId: string) => {
    if (!user || joining) return
    setJoinError(null)
    setJoining(battleId)
    try {
      const res = await api(`/api/battles/${battleId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: user.id }),
      })
      if (res.ok) {
        router.push(`/battles/${battleId}`)
      } else {
        const data = await res.json()
        setJoinError(data?.error ?? "Failed to join")
      }
    } finally {
      setJoining(null)
    }
  }

  const casesAvailable = user?.cases_remaining ?? 0
  const hasEnough = casesAvailable >= caseCost && effectiveCount >= 1

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" asChild>
          <NextLink href="/open"><ArrowLeft size={15} /></NextLink>
        </Button>
        <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
          <Swords size={18} className="text-primary" />
        </div>
        <div>
          <h1 className="text-lg font-bold leading-tight">Case Battles</h1>
          <p className="text-xs text-muted-foreground">Challenge opponents to head-to-head case duels</p>
        </div>
      </div>

      {joinError && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-xl px-4 py-3 text-sm text-destructive">
          {joinError}
        </div>
      )}

      <div className="grid md:grid-cols-[280px_1fr] gap-4 items-start">
        {/* Create Battle Card */}
        <div className="bg-card border border-border/60 rounded-xl p-4 space-y-4">
          <h2 className="text-sm font-bold">Create Battle</h2>
          {user ? (
            <>
              <div>
                <p className="text-xs text-muted-foreground mb-2">Cases per player</p>
                <div className="flex gap-2">
                  {[1, 3, 5].map((n) => (
                    <button
                      key={n}
                      onClick={() => { setSelectedCount(n); setCustomMode(false) }}
                      className={`flex-1 py-2 rounded-lg text-sm font-bold border transition-colors ${
                        !customMode && selectedCount === n
                          ? "bg-primary text-primary-foreground border-primary"
                          : "border-border/60 hover:border-primary/40 text-muted-foreground"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setCustomMode(true)
                      setCustomInput(String(selectedCount))
                      setTimeout(() => customInputRef.current?.select(), 0)
                    }}
                    className={`flex-1 py-2 rounded-lg text-sm font-bold border transition-colors flex items-center justify-center gap-1 ${
                      customMode
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-border/60 hover:border-primary/40 text-muted-foreground"
                    }`}
                  >
                    <Pencil size={11} />
                  </button>
                </div>
                {customMode && (
                  <input
                    ref={customInputRef}
                    type="number"
                    min={1}
                    max={50}
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    placeholder="e.g. 10"
                    className="mt-2 w-full bg-muted/60 border border-primary/40 rounded-lg px-3 py-1.5 text-sm text-center font-bold outline-none focus:border-primary transition-colors"
                  />
                )}
              </div>

              {/* Mode: 1v1 / 1v1v1 / 1v1v1v1 */}
              <div>
                <p className="text-xs text-muted-foreground mb-2">Battle mode</p>
                <div className="flex gap-2">
                  {([2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      onClick={() => setMaxPlayers(n)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                        maxPlayers === n
                          ? "bg-primary text-primary-foreground border-primary"
                          : "border-border/60 hover:border-primary/40 text-muted-foreground"
                      }`}
                    >
                      {n === 2 ? "1v1" : n === 3 ? "1v1v1" : "1v1v1v1"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Exclusives toggle */}
              <button
                onClick={() => setExclusive((e) => !e)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 transition-colors text-left ${
                  exclusive
                    ? "border-amber-500/60 bg-amber-500/10"
                    : "border-border/60 hover:border-amber-500/30"
                }`}
              >
                <span className="text-base">👑</span>
                <div className="flex-1 min-w-0">
                  <p className={`text-xs font-bold ${exclusive ? "text-amber-400" : "text-muted-foreground"}`}>
                    Exclusives Mode
                  </p>
                  <p className="text-[0.6rem] text-muted-foreground leading-tight">
                    Only Legendaries &amp; Omegas · 100 cases per round
                  </p>
                </div>
                <div className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                  exclusive ? "border-amber-500 bg-amber-500" : "border-border/60"
                }`}>
                  {exclusive && <div className="w-2 h-2 rounded-full bg-white" />}
                </div>
              </button>

              <div className="bg-muted/40 rounded-lg p-3 space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Cases needed</span>
                  <span className="font-semibold">
                    {caseCost}
                    {exclusive && caseCost !== effectiveCount && (
                      <span className="text-muted-foreground font-normal"> ({effectiveCount}×100)</span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Your cases</span>
                  <span className={`font-semibold ${hasEnough ? "text-green-400" : "text-destructive"}`}>
                    {casesAvailable}
                  </span>
                </div>
              </div>

              <Button className="w-full" onClick={createBattle} disabled={!hasEnough || creating}>
                {creating
                  ? <Loader2 size={14} className="animate-spin mr-2" />
                  : <Plus size={14} className="mr-2" />
                }
                Create Battle
              </Button>

              {!hasEnough && (
                <p className="text-xs text-muted-foreground text-center">
                  Need {caseCost} cases.{" "}
                  <NextLink href="/open" className="text-primary hover:underline">Get more</NextLink>
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              <NextLink href="/login" className="text-primary hover:underline">Sign in</NextLink> to create or join battles
            </p>
          )}
        </div>

        {/* Open Battles List */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">Open Battles</h2>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Users size={11} />
              {battles.length} waiting
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 size={20} className="animate-spin text-muted-foreground" />
            </div>
          ) : battles.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 bg-muted/20 rounded-xl border border-border/40">
              <Swords size={28} className="text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">No open battles — be the first!</p>
            </div>
          ) : (
            battles.map((battle) => {
              const isOwn = user?.id === battle.creator_id
              const joinCost = battle.case_count * (battle.exclusive ? 100 : 1)
              const canJoin = user && !isOwn && casesAvailable >= joinCost
              return (
                <div
                  key={battle.id}
                  className="flex items-center gap-3 bg-card border border-border/60 rounded-xl px-4 py-3 hover:border-primary/30 transition-colors"
                >
                  <Avatar className="w-8 h-8 shrink-0">
                    {battle.creator?.profile_picture && <AvatarImage src={battle.creator.profile_picture} />}
                    <AvatarFallback className="bg-primary/20 text-primary text-xs font-bold">
                      {battle.creator?.username?.[0]?.toUpperCase() ?? "?"}
                    </AvatarFallback>
                  </Avatar>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold truncate">{battle.creator?.username}</span>
                      {battle.creator?.plus && <Crown size={9} className="text-amber-400 shrink-0" />}
                      {isOwn && <span className="text-[0.6rem] bg-primary/10 text-primary px-1.5 py-0.5 rounded font-bold">You</span>}
                    </div>
                    <p className="text-xs text-muted-foreground">{timeAgo(battle.created_at)}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(battle.max_players ?? 2) > 2 && (
                      <span className="text-[0.6rem] font-bold px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-400">
                        {battle.max_players === 3 ? "1v1v1" : "1v1v1v1"}
                      </span>
                    )}
                    <div className={`flex items-center gap-1 rounded-lg px-2.5 py-1 ${battle.exclusive ? "bg-amber-500/10 border border-amber-500/30" : "bg-muted/60"}`}>
                      {battle.exclusive && <span className="text-[0.6rem]">👑</span>}
                      <Swords size={10} className={battle.exclusive ? "text-amber-400" : "text-muted-foreground"} />
                      <span className={`text-xs font-bold ${battle.exclusive ? "text-amber-400" : ""}`}>{battle.case_count}</span>
                    </div>
                    {isOwn ? (
                      <NextLink href={`/battles/${battle.id}`}>
                        <Button size="sm" variant="outline" className="h-7 px-3 text-xs">View</Button>
                      </NextLink>
                    ) : user ? (
                      <Button
                        size="sm"
                        className="h-7 px-3 text-xs"
                        onClick={() => joinBattle(battle.id)}
                        disabled={!canJoin || joining === battle.id}
                        title={!canJoin ? `Need ${joinCost} cases to join` : undefined}
                      >
                        {joining === battle.id
                          ? <Loader2 size={11} className="animate-spin" />
                          : <>Join <ChevronRight size={11} /></>
                        }
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
