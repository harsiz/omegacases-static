import { createHash, createHmac, randomBytes } from "node:crypto"

export const randomHex = (bytes: number) => randomBytes(bytes).toString("hex")
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex")

/** Provably fair float in [0,1): HMAC-SHA256(serverSeed, clientSeed:nonce:0) */
export function fairFloat(serverSeed: string, clientSeed: string, nonce: number): number {
  const hex = createHmac("sha256", serverSeed).update(`${clientSeed}:${nonce}:0`).digest("hex")
  return parseInt(hex.slice(0, 8), 16) / 0x100000000
}

/** Map a [0,1) float to an item using weighted likelihoods */
export function rollItem<T extends { likelihood: number }>(items: T[], float: number): T {
  let threshold = float * items.reduce((s, i) => s + Number(i.likelihood), 0)
  for (const item of items) {
    threshold -= Number(item.likelihood)
    if (threshold <= 0) return item
  }
  return items[items.length - 1]
}
