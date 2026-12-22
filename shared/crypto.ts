/** Basic shape checks so a typo'd address is caught before money is sent to it */
const ADDRESS: Record<string, RegExp> = {
  BTC: /^(bc1[a-z0-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/,
  LTC: /^(ltc1[a-z0-9]{25,87}|[LM3][a-km-zA-HJ-NP-Z1-9]{26,33})$/,
  BCH: /^((bitcoincash:)?[qp][a-z0-9]{41}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/,
  SOL: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
}
export const validAddress = (coin: string, address: string) => !!ADDRESS[coin]?.test(address)
export const knownCoin = (coin: string) => Object.hasOwn(ADDRESS, coin)
