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

export type TipContext = {open: number; pnl: number; emptyBalance: boolean; longPct: number | null}

export function homeTips(lang: 'tr' | 'en', {open, pnl, emptyBalance, longPct}: TipContext, minutes = read(), hour = new Date().getHours()): string[] {
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const hours = Math.floor(minutes / 60)
  const personal = [
    minutes >= 60 && L(`Bugün ${hours} saatten fazladır ekrandasın. Kısa bir ara vermeye ne dersin?`, `You've been on screen for over ${hours} ${hours === 1 ? 'hour' : 'hours'} today. How about a short break?`),
    open > 0 && pnl > 0 && L('Kârdasın. Bir kısmını zamanında almazsan geri verebilirsin.', 'You are in profit. If you never take any, you can give it all back.'),
    open > 0 && pnl < 0 && L('Zarardaki işlemde stop seviyeni kontrol et; umutla beklemek plan değildir.', 'Check the stop on your losing trade; hoping is not a plan.'),
    open >= 4 && L(`${open} işlemin açık. Hepsini takip edebildiğinden emin ol.`, `You have ${open} trades open. Make sure you can follow all of them.`),
    (hour >= 23 || hour < 6) && L('Geç saat. Yorgunken verilen kararlar pahalıya patlayabilir.', 'It is late. Tired decisions can get expensive.'),
    emptyBalance && L('Para yatırmadan önce demo hesapta planını deneyebilirsin.', 'Before depositing, you can try your plan on the demo account.'),
    longPct !== null && (longPct >= 75 || longPct <= 25) && L('Piyasa tek yöne yığılmış. Ani ters harekete karşı dikkatli ol.', 'The market is crowded on one side. Watch for a sharp reversal.'),
  ].filter((tip): tip is string => Boolean(tip))
  return [...personal,
    L('Planlı ilerlemek her zaman daha iyidir: giriş, stop ve hedefi baştan belirle.', 'A plan always helps: set entry, stop and target before you start.'),
    L('Tek işlemde kaybetmeyi göze aldığından fazlasını riske atma.', 'Never risk more on one trade than you can afford to lose.'),
    L('Kaybı hemen geri almaya çalışmak çoğu zaman kaybı büyütür.', 'Chasing a loss right away usually makes it bigger.'),
    L('Kaldıraç kazancı da kaybı da büyütür. Düşük tutmak seni oyunda tutar.', 'Leverage grows losses as fast as gains. Keeping it low keeps you in the game.'),
    L('İşlem yapmamak da bir karardır. Net sinyal yoksa bekle.', 'Not trading is also a decision. Wait when the signal is unclear.'),
  ]
}
