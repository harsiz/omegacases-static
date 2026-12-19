import { useEffect, useState } from "react"
import { api } from "@/lib/api"
import { DEFAULT_PROTECTION } from "../../shared/fees"

let cached: { at: number; value: Promise<number> } | null = null

/** The buyer protection percentage the admin has set */
export function useProtection() {
  const [percent, setPercent] = useState(DEFAULT_PROTECTION)
  useEffect(() => {
    if (!cached || Date.now() - cached.at > 60_000) {
      cached = {
        at: Date.now(),
        value: api("/api/admin/settings").then((r) => r.json()).then((d) => Number(d.buyer_protection ?? DEFAULT_PROTECTION)).catch(() => DEFAULT_PROTECTION),
      }
    }
    cached.value.then(setPercent)
  }, [])
  return percent
}
