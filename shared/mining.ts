import { sha256Hex } from "./fair"

// ─── Zites reward schedule ─────────────────────────────────────────────────
export const ZITES_REWARD_GENESIS = 128     // Zites paid for the first block
export const ZITES_HALVING_INTERVAL = 200   // blocks between Zites reward halvings

export function zitesRewardAtHeight(height: number): number {
  const halvings = Math.floor(height / ZITES_HALVING_INTERVAL)
  return ZITES_REWARD_GENESIS / Math.pow(2, halvings)
}

// ─── Difficulty retarget ───────────────────────────────────────────────────
export const TARGET_BLOCK_TIME_MS = 6 * 60 * 1000 // 6 minutes
export const DIFFICULTY_ADJUSTMENT_INTERVAL = 10  // adjust every N blocks
export const MIN_ADJUSTMENT_FACTOR = 0.5
export const MAX_ADJUSTMENT_FACTOR = 3.0

// Default starting target: ~16 leading hex zeros, reasonably easy for first miners
export const DEFAULT_TARGET = "00000fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

const MAX_TARGET = BigInt("0x00ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff")
const MIN_TARGET = BigInt("0x0000000000000001000000000000000000000000000000000000000000000000")

/** Normalize any hex target to exactly 64 chars.
 *  Short strings are right-padded with 'f' (preserves difficulty intent).
 *  Long strings are truncated on the right. */
export function normalizeTarget(hex: string): string {
  const cleaned = (hex ?? "").toLowerCase().replace(/[^0-9a-f]/g, "")
  return cleaned.padEnd(64, "f").slice(0, 64)
}

/** Parse a 64-char hex target into a BigInt */
export function targetToBigInt(hex: string): bigint {
  return BigInt("0x" + normalizeTarget(hex))
}

/** Encode a BigInt back to a zero-padded 64-char hex string */
export function bigIntToTarget(n: bigint): string {
  return n.toString(16).padStart(64, "0").slice(0, 64)
}

/** Clamp a value to [min, max] */
export function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

/**
 * Build the proof-of-work preimage. Solo miners use their own user id;
 * pool-submitted blocks use the pool's id in its place (many people contribute
 * to a pool block, so there is no single miner id to hash).
 */
export function buildPreimage(previousHash: string, minerOrPoolId: string, nonce: number | string): string {
  const idNoDashes = minerOrPoolId.replace(/-/g, "")
  return `${previousHash}${idNoDashes}${nonce}`
}

/** Verify a submitted hash against the expected preimage and current target. */
export function verifyProofOfWork(opts: {
  previousHash: string
  minerOrPoolId: string
  nonce: number | string
  hash: string
  target: string
}): { ok: true } | { ok: false; error: string; debug?: any } {
  const preimage = buildPreimage(opts.previousHash, opts.minerOrPoolId, opts.nonce)
  const expectedHash = sha256Hex(preimage)

  if (expectedHash !== opts.hash.toLowerCase()) {
    return {
      ok: false,
      error: "Hash verification failed",
      debug: {
        preimage,
        server_hash: expectedHash,
        submitted_hash: opts.hash.toLowerCase(),
        note: "preimage = previous_hash + id_no_dashes + nonce (plain integer string, no separators)",
      },
    }
  }

  const hashInt = targetToBigInt(opts.hash)
  const targetInt = targetToBigInt(opts.target)
  if (hashInt >= targetInt) {
    return { ok: false, error: "Hash does not meet target difficulty" }
  }

  return { ok: true }
}

/** New target after a retarget window that took `actualMs`. Faster blocks shrink the target (harder). */
export function retarget(currentTarget: string, actualMs: number): string {
  const expectedMs = (DIFFICULTY_ADJUSTMENT_INTERVAL - 1) * TARGET_BLOCK_TIME_MS
  const factor = clamp(actualMs / expectedMs, MIN_ADJUSTMENT_FACTOR, MAX_ADJUSTMENT_FACTOR)
  const scaled = (targetToBigInt(currentTarget) * BigInt(Math.round(factor * 1_000_000))) / BigInt(1_000_000)
  return bigIntToTarget(scaled > MAX_TARGET ? MAX_TARGET : scaled < MIN_TARGET ? MIN_TARGET : scaled)
}
