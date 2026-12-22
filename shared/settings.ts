// Every setting an admin can change from the website. The server enforces these and the pages read them,
// so adding a field here is all it takes to add a setting.
import { BLOCKED_WORDS } from "./chat-filter"

export type FieldType = "text" | "textarea" | "number" | "bool" | "color" | "image" | "secret" | "words" | "numbers"
export type Field = {
  key: string
  label: string
  help?: string
  type: FieldType
  default: unknown
  section: string
  /** number: smallest/largest allowed. text: max length */
  min?: number
  max?: number
  step?: number
  optional?: boolean
  /** readable by every visitor (the pages need it) */
  public?: boolean
}

export const SECTIONS = [
  { id: "brand", title: "Branding", help: "Your site's name, look and wording." },
  { id: "access", title: "Access", help: "Who can join." },
  { id: "money", title: "Money rules", help: "Prices, limits and fees." },
  { id: "withdraw", title: "Withdrawal methods", help: "Choose how players can cash out." },
  { id: "chat", title: "Chat", help: "Words that get hidden in public chat." },
  { id: "alerts", title: "Alerts", help: "Get a message when something needs you." },
]

const DEFAULT_LOGO = "https://hebbkx1anhila5yf.public.blob.vercel-storage.com/omegacrate_logo-tJzRwAfwpZAQEkJOSjQGI93l5hRU06.png"
export const DEFAULT_WORDS = [...new Set(BLOCKED_WORDS.map((w) => w.trim().toLowerCase()).filter(Boolean))]

const pub = true
export const FIELDS: Field[] = [
  { section: "brand", key: "site_name", label: "Site name", type: "text", default: "OmegaCases", max: 30, public: pub },
  { section: "brand", key: "site_tagline", label: "Tagline", type: "text", default: "Trade. Profit. Repeat.", max: 60, optional: true, public: pub },
  { section: "brand", key: "site_description", label: "Home page description", type: "textarea", max: 300, public: pub,
    default: "A case-opening website where you try your luck, open cases, and trade them between players." },
  { section: "brand", key: "logo_url", label: "Logo", help: "Upload a square picture, or paste an image link.", type: "image", default: DEFAULT_LOGO, public: pub },
  { section: "brand", key: "accent_color", label: "Accent colour", help: "Buttons and highlights. Leave empty for the original blue.", type: "color", default: "", optional: true, public: pub },

  { section: "access", key: "registration_open", label: "Allow new sign-ups", help: "Turn off to stop new accounts. Existing players are not affected.", type: "bool", default: true, public: pub },

  { section: "money", key: "deposit_min", label: "Minimum deposit ($)", type: "number", default: 1, min: 0.5, max: 1000, step: 0.5, public: pub },
  { section: "money", key: "withdrawal_min", label: "Minimum crypto withdrawal ($)", type: "number", default: 3, min: 0.5, max: 10000, step: 0.5, public: pub },
  { section: "money", key: "withdrawal_fee_pct", label: "Crypto withdrawal fee (%)", type: "number", default: 5, min: 0, max: 50, step: 0.5, public: pub },
  { section: "money", key: "plus_price", label: "Plus price ($)", type: "number", default: 2.99, min: 0.5, max: 1000, step: 0.01, public: pub },
  { section: "money", key: "plus_bonus_cases", label: "Free cases with Plus", type: "number", default: 250, min: 0, max: 100000, step: 1, public: pub },
  { section: "money", key: "trade_cash_limit", label: "Most cash allowed in one trade ($)", type: "number", default: 50, min: 0, max: 100000, step: 1, public: pub },
  { section: "money", key: "listing_cooldown_s", label: "Seconds before a listing can be edited", type: "number", default: 60, min: 0, max: 3600, step: 1, public: pub },

  { section: "withdraw", key: "withdraw_crypto", label: "Crypto", type: "bool", default: true, public: pub },
  { section: "withdraw", key: "withdraw_giftcard", label: "Gift cards", type: "bool", default: true, public: pub },
  { section: "withdraw", key: "giftcard_amounts", label: "Gift card amounts ($)", help: "Separate with commas.", type: "numbers", default: [10, 20], public: pub },
  { section: "withdraw", key: "withdraw_paypal", label: "PayPal (Plus members)", type: "bool", default: true, public: pub },
  { section: "withdraw", key: "paypal_min", label: "Minimum PayPal withdrawal ($)", type: "number", default: 10, min: 1, max: 10000, step: 1, public: pub },
  { section: "withdraw", key: "withdraw_xbox", label: "Xbox cards (Plus members)", type: "bool", default: true, public: pub },
  { section: "withdraw", key: "withdraw_playstation", label: "PlayStation cards (Plus members)", type: "bool", default: true, public: pub },
  { section: "withdraw", key: "console_amounts", label: "Xbox and PlayStation amounts ($)", help: "Separate with commas.", type: "numbers", default: [25, 50], public: pub },

  { section: "chat", key: "blocked_words", label: "Hidden words", help: "One per line. Anything containing one of these is replaced with # in public chat.", type: "words", default: DEFAULT_WORDS },

  { section: "alerts", key: "discord_webhook_url", label: "Discord webhook link", help: "Get a message for deposits and withdrawal requests. Stored on the server and never shown again.", type: "secret", default: "" },
]

export const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f])) as Record<string, Field>
export const DEFAULTS = Object.fromEntries(FIELDS.filter((f) => f.type !== "secret").map((f) => [f.key, f.default])) as Record<string, any>

export type Checked = { value: any; error?: undefined } | { error: string; value?: undefined }

/** Turns what an admin typed into a stored value, or says what is wrong with it */
export function checkField(f: Field, raw: unknown): Checked {
  const bad = (error: string): Checked => ({ error: `${f.label}: ${error}` })
  switch (f.type) {
    case "text":
    case "textarea": {
      const s = String(raw ?? "").trim()
      if (!s && !f.optional) return bad("can't be empty")
      if (s.length > (f.max ?? 200)) return bad(`at most ${f.max ?? 200} characters`)
      return { value: s }
    }
    case "number": {
      const n = Number(raw)
      if (raw === "" || raw === null || !Number.isFinite(n)) return bad("enter a number")
      if (n < (f.min ?? 0) || n > (f.max ?? 1e9)) return bad(`between ${f.min ?? 0} and ${f.max ?? 1e9}`)
      return { value: n }
    }
    case "bool":
      return typeof raw === "boolean" ? { value: raw } : bad("must be on or off")
    case "color": {
      const s = String(raw ?? "").trim()
      return s === "" || /^#[0-9a-fA-F]{6}$/.test(s) ? { value: s.toLowerCase() } : bad("pick a colour like #5865f2")
    }
    case "image": {
      const s = String(raw ?? "").trim()
      return s.length <= 500 && /^(\/files\/[\w-]+|https:\/\/\S+)$/.test(s) ? { value: s } : bad("use an uploaded picture or an https:// link")
    }
    case "words": {
      if (!Array.isArray(raw)) return bad("must be a list")
      const words = [...new Set(raw.map((w) => String(w).trim().toLowerCase()).filter(Boolean))]
      if (words.length > 2000 || words.some((w) => w.length > 40)) return bad("at most 2000 words, 40 characters each")
      return { value: words }
    }
    case "numbers": {
      if (!Array.isArray(raw)) return bad("must be a list")
      const nums = [...new Set(raw.map(Number))].sort((a, b) => a - b)
      if (!nums.length || nums.length > 10 || nums.some((n) => !Number.isFinite(n) || n <= 0 || n > 100000)) return bad("1 to 10 amounts above 0")
      return { value: nums }
    }
    case "secret": {
      const s = String(raw ?? "").trim()
      return s === "" || /^https:\/\/\S{8,300}$/.test(s) ? { value: s } : bad("paste the full https:// link")
    }
  }
}

/** "OmegaCases" shows as Omega + Cases (second half coloured); other names stay in one piece */
export function brandParts(name: string): [string, string] {
  const m = name.match(/^(.+?)([A-Z][a-z0-9]+)$/)
  return m ? [m[1], m[2]] : [name, ""]
}
