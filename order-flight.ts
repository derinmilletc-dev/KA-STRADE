/** Yoldaki emirler. Kapatma, aynı coin/yöndeki yoldaki emirler sonuçlanmadan gönderilmez ve sırada bekleyenleri düşürür:
 *  aksi halde kapatmadan SONRA ulaşan emir "kendiliğinden" yeni işlem açar. */
const flying = new Map<string, Set<Promise<unknown>>>()
const closed = new Map<string, number>()
let tick = 0

const key = (symbol: string, side: string) => `${symbol.toUpperCase()}/${side.toUpperCase().includes('SHORT') ? 'SHORT' : 'LONG'}`

export const orderStamp = (): number => ++tick
export const droppedByClose = (symbol: string, side: string, stamp: number): boolean => (closed.get(key(symbol, side)) ?? 0) > stamp

export function trackOrder<T>(symbol: string, side: string, run: Promise<T>): Promise<T> {
  const lane = key(symbol, side)
  const set = flying.get(lane) ?? new Set<Promise<unknown>>()
  flying.set(lane, set)
  const settled: Promise<unknown> = run.then(() => undefined, () => undefined).then(() => { set.delete(settled) })
  set.add(settled)
  return run
}

/** Kapatmadan önce çağrılır. Kapatma güvenlik işlemidir: takılan bir emir onu en fazla `limitMs` bekletir. */
export async function beforeClose(symbol: string, side: string, limitMs = 20000): Promise<void> {
  const lane = key(symbol, side)
  closed.set(lane, ++tick)
  const waiting = [...(flying.get(lane) ?? [])]
  if (!waiting.length) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.all(waiting), new Promise(resolve => { timer = setTimeout(resolve, limitMs) })])
  clearTimeout(timer)
}

/** "Tümünü kapat": henüz pozisyonu görünmeyen coinlerdeki yoldaki emirler de beklenir. Bir şey beklendiyse true. */
export async function settleAllOrders(limitMs = 20000): Promise<boolean> {
  const lanes = [...flying.entries()].filter(([, set]) => set.size)
  if (!lanes.length) return false
  await Promise.all(lanes.map(([lane]) => { const [symbol, side] = lane.split('/'); return beforeClose(symbol, side, limitMs) }))
  return true
}
