import { useEffect, useState } from "react"
import { api } from "@/lib/api"
import { DEFAULTS, brandParts } from "../../shared/settings"

export type Site = typeof DEFAULTS
let current: Site = { ...DEFAULTS }
try { Object.assign(current, JSON.parse(localStorage.getItem("oc_site") ?? "{}")) } catch { /* first visit */ }
const listeners = new Set<(s: Site) => void>()

/** Colours, title and tab icon follow the settings */
function apply(s: Site) {
  const root = document.documentElement
  if (s.accent_color) {
    root.style.setProperty("--primary", s.accent_color)
    root.style.setProperty("--ring", s.accent_color)
  } else {
    root.style.removeProperty("--primary")
    root.style.removeProperty("--ring")
  }
  document.title = s.site_tagline ? `${s.site_name} - ${s.site_tagline}` : s.site_name
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((l) => { l.href = s.logo_url })
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", s.site_name)
}

export function setSite(values: Partial<Site>) {
  current = { ...current, ...values }
  try { localStorage.setItem("oc_site", JSON.stringify(current)) } catch { /* private mode */ }
  apply(current)
  listeners.forEach((l) => l(current))
}

let loaded: Promise<void> | null = null
/** Loads the settings once (and again whenever the admin changes them) */
export function loadSite(force = false) {
  if (!loaded || force) {
    loaded = api("/api/site").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setSite(d) }).catch(() => {})
  }
  return loaded
}

export function useSite(): Site {
  const [site, set] = useState(current)
  useEffect(() => {
    listeners.add(set)
    loadSite()
    set(current)
    return () => { listeners.delete(set) }
  }, [])
  return site
}

/** The site name with its second half coloured, e.g. Omega + Cases */
export function BrandName({ name }: { name: string }) {
  const [a, b] = brandParts(name)
  return <>{a}{b && <span className="text-primary">{b}</span>}</>
}
