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

export type TipContext = {open: number; pnl: number; balance: number; emptyBalance: boolean; longPct: number | null}

export function homeTips(lang: 'tr' | 'en', {open, pnl, balance, emptyBalance, longPct}: TipContext, minutes = read(), hour = new Date().getHours(), day = new Date().getDay()): string[] {
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const hours = Math.floor(minutes / 60)
  // Açık işlemlerin kâr/zararı bakiyenin yüzde kaçı.
  const share = open > 0 && balance > 0 ? pnl / balance * 100 : 0
  const pct = lang === 'en' ? `${Math.floor(Math.abs(share))}%` : `%${Math.floor(Math.abs(share))}`
  const personal = [
    share <= -5 && L(`Açık zararın bakiyenin ${pct} kadarını geçti. Yeni işlem açmadan önce bunu küçültmeyi düşün.`, `Your open loss is over ${pct} of your balance. Consider cutting it before opening anything new.`),
    share >= 5 && L(`Açık kârın bakiyenin ${pct} kadarını geçti. Stopu girişe çekersen bu işlem zarara dönmekten korunur.`, `Your open profit is over ${pct} of your balance. Moving the stop to entry helps keep this trade from turning into a loss.`),
    minutes >= 60 && L(`Bugün ${hours} saatten fazladır ekrandasın. Kısa bir ara vermeye ne dersin?`, `You've been on screen for over ${hours} ${hours === 1 ? 'hour' : 'hours'} today. How about a short break?`),
    open > 0 && pnl > 0 && L('Kârdasın. Bir kısmını zamanında almazsan geri verebilirsin.', 'You are in profit. If you never take any, you can give it all back.'),
    open > 0 && pnl < 0 && L('Zarardaki işlemde stop seviyeni kontrol et; umutla beklemek plan değildir.', 'Check the stop on your losing trade; hoping is not a plan.'),
    open >= 4 && L(`${open} işlemin açık. Hepsini takip edebildiğinden emin ol.`, `You have ${open} trades open. Make sure you can follow all of them.`),
    (hour >= 23 || hour < 6) && L('Geç saat. Yorgunken verilen kararlar pahalıya patlayabilir.', 'It is late. Tired decisions can get expensive.'),
    (day === 0 || day === 6) && L('Hafta sonu hacim düşer, ani iğneler artar. Tutarı küçük tut.', 'Weekend volume is thin and spikes are common. Keep your size small.'),
    longPct !== null && longPct > 40 && longPct < 60 && L('Piyasa kararsız: long ve short yakın. Kırılım görmeden acele etme.', 'The market is split between long and short. Wait for a breakout.'),
    longPct !== null && longPct >= 60 && longPct < 75 && L('Yön yukarı ağırlıklı. Short açacaksan güçlü bir nedenin olsun.', 'The market leans up. Have a strong reason before you short.'),
    longPct !== null && longPct <= 40 && longPct > 25 && L('Yön aşağı ağırlıklı. Long açacaksan güçlü bir nedenin olsun.', 'The market leans down. Have a strong reason before you go long.'),
    open === 0 && !emptyBalance && L('Açık işlemin yok. Girmeden önce Analist’te coinin puanına bak.', 'No open trades. Check the coin’s score in Analyst before you enter.'),
    emptyBalance && L('Para yatırmadan önce demo hesapta planını deneyebilirsin.', 'Before depositing, you can try your plan on the demo account.'),
    longPct !== null && (longPct >= 75 || longPct <= 25) && L('Piyasa tek yöne yığılmış. Ani ters harekete karşı dikkatli ol.', 'The market is crowded on one side. Watch for a sharp reversal.'),
  ].filter((tip): tip is string => Boolean(tip))
  return [...personal,
    L('Planlı ilerlemek her zaman daha iyidir: giriş, stop ve hedefi baştan belirle.', 'A plan always helps: set entry, stop and target before you start.'),
    L('Tek işlemde kaybetmeyi göze aldığından fazlasını riske atma.', 'Never risk more on one trade than you can afford to lose.'),
    L('Kaybı hemen geri almaya çalışmak çoğu zaman kaybı büyütür.', 'Chasing a loss right away usually makes it bigger.'),
    L('Kaldıraç kazancı da kaybı da büyütür. Düşük tutmak seni oyunda tutar.', 'Leverage grows losses as fast as gains. Keeping it low keeps you in the game.'),
    L('İşlem yapmamak da bir karardır. Net sinyal yoksa bekle.', 'Not trading is also a decision. Wait when the signal is unclear.'),
    L('Tek işlemde bakiyenin yüzde 1-2’sinden fazlasını riske atmamak sık kullanılan bir kuraldır.', 'A common rule: risk no more than 1-2% of your balance on a single trade.'),
    L('Hedefin, stop mesafenin en az iki katı olsun; o zaman her işlemi bilmen gerekmez.', 'Aim for a target at least twice your stop distance, so you need not win every trade.'),
    L('Stopu zarar büyüdükçe uzaklaştırma. Baştaki planına sadık kal.', 'Don’t push your stop further away as the loss grows. Stick to the plan.'),
    L('BTC sert hareket ederken altcoinler genelde peşinden gider. Önce BTC’ye bak.', 'Alts usually follow sharp BTC moves. Check BTC first.'),
    L('Hızla yükselmiş coine sonradan atlamak risklidir. Geri çekilmeyi bekle.', 'Jumping into a coin after a sharp run is risky. Wait for a pullback.'),
    L('Aynı yönde birçok altcoin açmak, tek büyük işlem açmaya benzer.', 'Several alts in the same direction behave like one big trade.'),
    L('Büyük haber saatlerinde fiyat iki yöne de sert gidebilir. Takvime göz at.', 'Price can whip both ways around big news. Check the calendar.'),
    L('Pozisyonu uzun tutacaksan fonlama ücretini hesaba kat.', 'If you hold a position for long, count the funding fee.'),
    L('Komisyon küçük görünür ama sık işlemde kârı yer.', 'Fees look small, but frequent trading lets them eat your profit.'),
    L('Her işlemin neden açtığını not al. Tekrar eden hatanı en hızlı böyle görürsün.', 'Note why you opened each trade. It shows your repeated mistakes fastest.'),
  ]
}
