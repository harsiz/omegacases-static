// Data already loaded is reused between pages. It is dropped as soon as anything changes: after our own
// writes, and on every live event (the server announces other people's changes too).
// Reads with side effects (messages, support, notifications) and time-based ones are never reused.
const REUSABLE = /^\/api\/(admin\/(items|settings)|items\/|inventory\/|listings|sales|leaderboard|stats|portfolio|battles|trades|users|search|rolls|cases\/prices|banner|site)/
const cache = new Map<string, { at: number; res: Promise<Response> }>()
let offline = false

export const clearCache = () => cache.clear()
/** Without the live connection we would miss changes, so nothing is reused until it is back */
export function setOffline(value: boolean) {
  offline = value
  cache.clear()
}

/** fetch() for our own API: adds the session token */
export function api(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = localStorage.getItem("oc_session_token")
  if (token) headers.set("Authorization", `Bearer ${token}`)
  const send = () => fetch(url, { ...init, headers })

  if (init.method && init.method !== "GET") {
    clearCache()
    return send().finally(clearCache)
  }
  if (offline || init.signal || !REUSABLE.test(url)) return send()

  const key = `${token} ${url}`
  let hit = cache.get(key)
  if (!hit || Date.now() - hit.at > 5 * 60_000) {
    const entry = { at: Date.now(), res: send() }
    cache.set(key, (hit = entry))
    const drop = () => { if (cache.get(key) === entry) cache.delete(key) }
    entry.res.then((r) => { if (!r.ok) drop() }, drop)
  }
  return hit.res.then((r) => r.clone())
}

/** Shrink a picture in the browser before uploading (GIFs are left alone to keep animation) */
export async function shrinkImage(file: File, size = 384): Promise<File> {
  if (file.type === "image/gif") return file
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.85))
  return blob ? new File([blob], `image.${blob.type.split("/")[1]}`, { type: blob.type }) : file
}
