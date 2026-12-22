import { DEFAULTS, FIELDS, checkField } from "../shared/settings"
import { all } from "./lib"

export type Config = typeof DEFAULTS

/** All admin-editable settings: what is saved, with the defaults filling the gaps */
export async function config(db: D1Database): Promise<Config> {
  const keys = FIELDS.filter((f) => f.type !== "secret").map((f) => f.key)
  const rows = await all(db, "SELECT key, value FROM game_settings WHERE key IN (SELECT value FROM json_each(?))", JSON.stringify(keys))
  const out: Config = { ...DEFAULTS }
  for (const row of rows) {
    const field = FIELDS.find((f) => f.key === row.key)!
    try {
      const checked = checkField(field, JSON.parse(row.value))
      if (checked.error === undefined) out[row.key] = checked.value
    } catch { /* a damaged value falls back to the default */ }
  }
  return out
}

/** What every visitor may see */
export const publicConfig = (cfg: Config) =>
  Object.fromEntries(FIELDS.filter((f) => f.public).map((f) => [f.key, cfg[f.key]]))
