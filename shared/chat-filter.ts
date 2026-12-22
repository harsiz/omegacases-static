/**
 * Public chat word filter.
 * Each matched character is replaced with "#" (Roblox-style).
 * Add more words to BLOCKED_WORDS — the user promised a full list later.
 * Words are matched case-insensitively and catch substrings
 * (e.g. "fuck" catches "fucking", "fucker", etc.).
 */

export const BLOCKED_WORDS: string[] = [
  // ── core ──────────────────────────────────────────────────────────────────
  "fuck", "fucking", "fucker", "fucked", "fucks", "mfucker",
  "motherfucker", "motherfucking",
  "shit", "shitting", "shitter", "shitted", "shits",
  "bitch", "bitches", "bitching", "bitchy", "cum", "cumming", "bust",
  "cunt", "cunts",
  "cock", "cocks", "hentai", "orgasm", "orgy", "",
  "dick", "dicks",
  "pussy", "pussies", "clit", "bbl", 
  "asshole", "assholes", "arsehole", "arseholes",
  "bastard", "bastards",
  "whore", "whores",
  "slut", "sluts",
  "prick", "pricks", "n1gg", "ngg",
  "faggot", "faggots", "fag", "fags", "cûm", "black people", "cotton pick", "cotton field", "",
  // ── slurs ─────────────────────────────────────────────────────────────────
  "nigger", "niggers", "nigga", "niggas", "niggà", "n1gg", "nga", "nigg", "negro", "neg", "anal", "erect", "erection",
  "chink", "chinks", "paki", "gipsy", "cracked", "crack", "pegged", "peg", "rape", "cp", "child porn", "porn", "🅱️🅱️🤙",
  "spic", "spics",
  "kike", "kikes", "pedo", "pdfile",
  "wetback", "11/9/2001", "9/11/2001", "🍑", "🍒", "fufu muncher", "buttcrack", "curry muncher", "backshots", "tits",
  "tranny", "trannies", "wing wong", "🍆💦", "9/11", "9 11", "september 11", "11 september", "11th september",
  // ── misc ──────────────────────────────────────────────────────────────────
  "retard", "retarded", "retards", "卍",
  // ── names ─────────────────────────────────────────────────────────────────
  "hitler", "nazi", "diddy", "adolf", "epstein", "stalin", "bin laden", "osama", "taliban",
  // -- PHRASES
  "i like little kids",
]

/** A filter for any word list (the admin can edit it). Longer phrases match before shorter ones. */
export function makeFilter(words: string[]) {
  const list = words.map((w) => w.trim()).filter(Boolean).sort((a, b) => b.length - a.length)
  if (!list.length) return (content: string) => content
  const re = new RegExp(list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi")
  return (content: string) => content.replace(re, (match) => "#".repeat(match.length))
}

export const filterChat = makeFilter(BLOCKED_WORDS)
