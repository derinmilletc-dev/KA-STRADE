// Cüzdan hesabının okunması (Hyperliquid DENEME AĞI). Canlı işlem ekranının cüzdan seçeneği kullanır.
export const API = 'https://api.hyperliquid-testnet.xyz'

export type Position = {coin: string; size: number; entry: number; pnl: number; leverage: number; mark: number; liquidation: number}
export type OpenOrder = {coin: string; oid: number; isBuy: boolean; price: number; size: number; kind: 'sl' | 'tp' | 'limit'}
export type Account = {value: number; free: number; spot: number; positions: Position[]; orders: OpenOrder[]}

export async function info<T>(body: object): Promise<T> {
  const response = await fetch(`${API}/info`, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  if (!response.ok) throw new Error('network')
  return response.json() as Promise<T>
}

export async function account(user: string): Promise<Account> {
  const [state, orders, spot] = await Promise.all([
    info<any>({type: 'clearinghouseState', user}),
    info<any[]>({type: 'frontendOpenOrders', user}),
    info<any>({type: 'spotClearinghouseState', user}),
  ])
  return {
    value: Number(state.marginSummary?.accountValue ?? 0),
    free: Number(state.withdrawable ?? 0),
    spot: Number(spot.balances?.find((item: any) => item.coin === 'USDC')?.total ?? 0),
    positions: (state.assetPositions ?? []).map((item: any) => item.position).filter((p: any) => Number(p.szi) !== 0)
      .map((p: any) => ({coin: p.coin, size: Number(p.szi), entry: Number(p.entryPx), pnl: Number(p.unrealizedPnl), leverage: p.leverage?.value ?? 1,
        mark: Math.abs(Number(p.positionValue) / Number(p.szi)), liquidation: Number(p.liquidationPx ?? 0)})),
    orders: orders.map(o => ({coin: o.coin, oid: o.oid, isBuy: o.side === 'B', size: Number(o.sz),
      price: Number(o.isTrigger ? o.triggerPx : o.limitPx), kind: !o.isTrigger ? 'limit' as const : String(o.orderType).startsWith('Stop') ? 'sl' as const : 'tp' as const})),
  }
}
