import {openPositionsRiskToStop} from './frontend/src/gridPortfolio'

// Ana sayfa önerileri: cihazda ölçülen bugünkü kullanım süresi + hesabın o anki durumu. Uydurma veri yok.
const KEY = 'kt_use_today'
const today = () => new Date().toLocaleDateString('en-CA')
function read(): number {
  try { const saved = JSON.parse(localStorage.getItem(KEY) || '{}') as {day?: string; min?: number}; return saved.day === today() ? Number(saved.min) || 0 : 0 } catch { return 0 }
}
// Uygulama ekranda görünür olduğu her dakika sayılır.
if (typeof window !== 'undefined') window.setInterval(() => {
  if (document.visibilityState !== 'visible') return
  try { localStorage.setItem(KEY, JSON.stringify({day: today(), min: read() + 1})) } catch { /* depolama kapalı */ }
}, 60_000)

type Row = Record<string, unknown>
export type TipContext = {
  positions: Row[]
  /** Borsadaki açık emirler; okunamadıysa null (o zaman "stop yok" denmez). */
  orders: Row[] | null
  balance: number
  available: number | null
  demo: boolean
  coins: {display: string; change: number; direction: string; score: number | null}[]
  event: {name: string; minutes: number} | null
  trialDays: number | null
}

const num = (value: unknown) => { const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN; return Number.isFinite(n) ? n : NaN }

/** Sıra önemlidir: önce acil olanlar. Her cümle iki satıra sığacak kadar kısa tutulur. */
export function homeTips(lang: 'tr' | 'en', context: TipContext, minutes = read(), now = new Date()): string[] {
  const {positions, orders, balance, available, demo, coins, event, trialDays} = context
  const en = lang === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const amount = (value: number) => value.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: 2})
  const pct = (value: number) => { const text = Math.abs(value).toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: 1}); return en ? `${text}%` : `%${text}` }
  const rows = positions.map(row => {
    const mark = num(row.mark_price), liquidation = num(row.liquidation_price)
    const side = String(row.direction || row.side || '').toUpperCase()
    return {name: String(row.symbol || '').replace(/USD[TC]$/, ''), symbol: String(row.symbol || ''), side, pnl: num(row.unrealized_pnl), leverage: num(row.leverage),
      gap: mark > 0 && liquidation > 0 ? Math.abs(mark - liquidation) / mark * 100 : NaN}
  }).filter(row => row.name)
  const tips: string[] = []
  const add = (when: unknown, tr: string, english: string) => { if (when) tips.push(L(tr, english)) }

  const near = rows.filter(row => row.gap < 8).sort((a, b) => a.gap - b.gap)[0]
  if (near) add(true, `${near.name} tasfiyeye ${pct(near.gap)} uzakta. Küçültmeyi düşün.`, `${near.name} is ${pct(near.gap)} from liquidation. Consider reducing.`)

  if (orders) {
    const stopless = openPositionsRiskToStop(positions, orders).items.filter(item => item.reason === 'Koruyucu stop bulunamadı')
    const first = stopless[0]?.symbol.replace(/USD[TC]$/, '')
    add(stopless.length === 1, `${first} işleminde stop görünmüyor. Bir stop koy.`, `No stop found on ${first}. Add one.`)
    add(stopless.length > 1, `${stopless.length} işleminde stop görünmüyor. Stop ekle.`, `No stop found on ${stopless.length} trades. Add stops.`)
  }

  const worst = rows.filter(row => row.pnl < 0).sort((a, b) => a.pnl - b.pnl)[0]
  const best = rows.filter(row => row.pnl > 0).sort((a, b) => b.pnl - a.pnl)[0]
  const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.pnl) ? row.pnl : 0), 0)
  const share = balance > 0 && rows.length ? total / balance * 100 : 0
  add(share <= -5, `Açık zararın bakiyenin ${pct(share)} kadarı. Yeni işlem açma.`, `Open loss is ${pct(share)} of balance. Don’t add trades.`)
  if (worst) add(true, `${worst.name} ${amount(worst.pnl)} USDT ekside. Stopu uzaklaştırma.`, `${worst.name} is down ${amount(-worst.pnl)} USDT. Don’t widen the stop.`)
  if (best) add(true, `${best.name} +${amount(best.pnl)} USDT. Stopu girişe çekmeyi düşün.`, `${best.name} is up ${amount(best.pnl)} USDT. Move the stop to entry?`)

  const heavy = rows.filter(row => row.leverage >= 15).sort((a, b) => b.leverage - a.leverage)[0]
  if (heavy) add(true, `${heavy.name} ${heavy.leverage}x: fiyatta %1, marjında %${heavy.leverage} demek.`, `${heavy.name} at ${heavy.leverage}x: a 1% move is ${heavy.leverage}% of margin.`)

  const longs = rows.filter(row => row.side === 'LONG').length, shorts = rows.filter(row => row.side === 'SHORT').length
  add(rows.length >= 3 && (longs === rows.length || shorts === rows.length), `${rows.length} işlemin de aynı yönde. Tek hareket hepsini vurur.`, `All ${rows.length} trades face the same way. One move hits all.`)
  add(rows.length >= 4, `${rows.length} işlemin açık. Hepsini takip edebiliyor musun?`, `${rows.length} trades open. Can you follow all of them?`)
  add(balance > 0 && available !== null && available / balance < 0.2 && rows.length, 'Bakiyenin çoğu kullanımda. Biraz boşta bırak.', 'Most of your balance is in use. Keep some free.')

  const btc = coins.find(coin => coin.display.startsWith('BTC/'))
  if (btc) {
    const move = pct(btc.change)
    add(btc.change <= -3 && longs, `BTC bugün ${move} düştü. Long işlemlerine dikkat.`, `BTC is down ${move} today. Watch your longs.`)
    add(btc.change >= 3 && shorts, `BTC bugün ${move} yükseldi. Short işlemlerine dikkat.`, `BTC is up ${move} today. Watch your shorts.`)
    add(btc.change >= 4 && !rows.length, `BTC bugün ${move} yükseldi. Peşinden koşma, bekle.`, `BTC is up ${move} today. Don’t chase it.`)
    add(btc.change <= -4 && !rows.length, `BTC bugün ${move} düştü. Dip tahmini yerine dönüşü bekle.`, `BTC is down ${move} today. Wait for a turn.`)
  }
  if (event && event.minutes > 0 && event.minutes <= 48 * 60) {
    const hours = Math.max(1, Math.round(event.minutes / 60))
    add(true, `${hours} saat sonra ${event.name}. Sert hareket olabilir.`, `${event.name} in ${hours}h. Expect sharp moves.`)
  }

  add(balance <= 0 && !demo, 'Bakiyen boş. Planını önce demo hesapta dene.', 'Balance is empty. Try your plan in demo first.')
  add(demo && !rows.length, 'Demodasın. Gerçekte kullanacağın tutarla dene.', 'You’re in demo. Practise with your real size.')
  if (!rows.length && balance > 0) {
    add(true, `Bakiyenin %1’i ${amount(balance / 100)} USDT. Tek işlem riskin bu olsun.`, `1% of your balance is ${amount(balance / 100)} USDT. Risk that per trade.`)
    const strong = coins.filter(coin => coin.score !== null && coin.score >= 80 && (coin.direction === 'LONG' || coin.direction === 'SHORT'))[0]
    if (strong) { const name = strong.display.replace('/USDT', ''), side = strong.direction === 'LONG' ? 'Long' : 'Short'
      add(true, `${name} 15 dk’da ${side} ${Math.round(strong.score as number)}/100. Girmeden grafiğe bak.`, `${name} shows ${side} ${Math.round(strong.score as number)}/100 on 15m. Check the chart.`) }
  }

  add(trialDays !== null && trialDays <= 3, `Deneme süren ${trialDays} gün sonra bitiyor.`, `Your trial ends in ${trialDays} days.`)
  add(minutes >= 60, `Bugün ${Math.floor(minutes / 60)} saati geçtin. Kısa bir ara ver.`, `Over ${Math.floor(minutes / 60)}h on screen today. Take a short break.`)
  add(now.getHours() >= 23 || now.getHours() < 6, 'Geç oldu. Yorgun karar pahalıya patlar.', 'It’s late. Tired decisions cost money.')
  add(now.getDay() === 0 || now.getDay() === 6, 'Hafta sonu hacim düşük. Tutarı küçük tut.', 'Weekend volume is thin. Keep size small.')

  // Kişiye özel az ise genel öneriler de döner; her gün başka bir yerden başlar.
  const general = [
    L('Giriş, stop ve hedefi işlemden önce belirle.', 'Set entry, stop and target before you trade.'),
    L('Kaybı hemen geri almaya çalışmak kaybı büyütür.', 'Chasing a loss usually makes it bigger.'),
    L('Hedefin, stop mesafenin en az iki katı olsun.', 'Aim for a target twice your stop distance.'),
    L('Net sinyal yoksa beklemek de bir karardır.', 'When the signal is unclear, waiting is fine.'),
    L('Altcoin açmadan önce BTC’nin yönüne bak.', 'Check BTC’s direction before buying alts.'),
    L('Sert yükselen coine sonradan atlamak risklidir.', 'Jumping in after a sharp run is risky.'),
    L('Sık işlem yapmak komisyonla kârı yer.', 'Frequent trading lets fees eat profit.'),
    L('Uzun tutacağın işlemde fonlama ücretine bak.', 'Holding long? Check the funding fee.'),
    L('Her işlemin nedenini not al; hatanı görürsün.', 'Note why you entered. Mistakes show up.'),
    L('Kaldıracı düşük tutmak seni oyunda tutar.', 'Low leverage keeps you in the game.'),
  ]
  const start = now.getDate() % general.length
  const rotated = [...general.slice(start), ...general.slice(0, start)]
  return [...tips, ...rotated.slice(0, tips.length >= 4 ? 2 : tips.length ? 4 : general.length)]
}
