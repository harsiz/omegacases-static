export const DEFAULT_PROTECTION = 5

/** Buyer protection in dollars: a percentage of the price, rounded up to the next cent */
export function protectionFee(price: number, percent: number): number {
  return Math.max(0, Math.ceil(price * percent - 1e-9)) / 100
}

export const withProtection = (price: number, percent: number) =>
  Math.round((price + protectionFee(price, percent)) * 100) / 100
