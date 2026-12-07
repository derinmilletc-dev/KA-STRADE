// Site turu: saf yardımcılar (React/DOM yok, birim testli). Tur içeriği burada; görünüm SiteTour.tsx'te.

export const TOUR_START_EVENT = 'kais-site-tour:start'
/** Profil gibi tur bileşeninin olmadığı sayfalardan "Turu tekrar başlat": ana sayfaya geçilir, tur orada açılır. */
export const TOUR_PENDING_KEY = 'kais-site-tour:pending'
export const TOUR_WAIT_DAYS = 2
export const TOUR_OPEN_ATTRIBUTE = 'data-kt-tour'

export type TourView = 'dashboard' | 'analyst' | 'master-trade' | 'performance' | 'billing'
export type TourStep = {
  id: string
  kicker: string
  title: string
  body: string
  bullets?: string[]
  /** Kartın üstünde küçük canlı önizleme. */
  hero?: 'studio' | 'trade'
  /** Madde listesi yerine ikonlu küçük kutular. */
  feats?: Array<{icon: string; text: string; wide?: boolean}>
  /** Sarı uyarı şeridi. */
  note?: string
  view?: TourView
  /** Vurgulanacak öğe: ilk görünür eşleşme alınır; bulunamazsa vurgu olmadan, ortada gösterilir. */
  targets?: string[]
  /** Kullanıcı bu Master Trade sekmesine dokunana kadar "İleri" kapalı kalır. */
  press?: 'canli'
  /** Adımın gösterilmesi için Master Trade'de bu sekmede olunmalı. */
  need?: 'canli' | 'analiz'
  extra?: 'plans' | 'voice'
  /** "Sen dene" adımı: bu öğelerden birine dokunulursa adım kendiliğinden tamamlanır. "İleri" hiçbir zaman kilitlenmez. */
  tap?: string[]
  tapNudge?: string
  tapDone?: string
  /** Telefonda vurgulanan yerin altında çıkan kısa etiket: "Burası: …". */
  pin?: string
}

const TAB_CANLI = ['#master-tab-canli', '#masterTradeTab-canli']
const NAV = '.v26MobileBottomNav'

/** Telefon düzeni (alt menü, Menü tuşu) ile bilgisayar düzeni (ana sayfada kartlar, üstte Kais gözü) farklıdır; tur ikisine de doğru anlatır. */
export const PHONE_QUERY = '(max-width: 700px)'
const CARDS = '.v26DashboardChoices'

export function buildTourSteps(premium: boolean, phone = false): TourStep[] {
  const steps: TourStep[] = [
    {id: 'home', pin: 'ana sayfa', kicker: 'ANA SAYFA', title: 'Her şey buradan başlar',
      body: phone
        ? 'Ana sayfada bakiyeni, günün özetini ve piyasanın durumunu görürsün. Diğer sayfalara alttaki menüden geçersin; sağdaki Menü tuşunda Tarama, Performans, Destek gibi sayfalar var.'
        : 'Ana sayfada çalışma alanlarını kartlar halinde görürsün: İşlem, Master Trade, Analist, Tarama, Performans, Destek ve diğerleri. Bir karta tıklayınca o sayfa açılır; geri dönmek için sayfadaki Geri tuşunu kullanırsın. En altta Piyasa Nabzı canlı fiyatları gösterir.',
      view: 'dashboard', targets: phone ? [`${NAV} button:first-child`] : [CARDS]},
    {id: 'analysis', kicker: 'ANALİST VE TARAMA', title: 'Coini sen seç, Kais sadeleştirsin',
      body: `Analist, seçtiğin coin için yönü, güven puanını ve olası hedefleri sade bir dille gösterir. Tarama, piyasadaki fırsatları senin yerine süzer. ${phone ? 'İkisini de alttaki Menü tuşundan açarsın.' : 'İkisi de ana sayfadaki kartlarda.'}`,
      feats: [{icon: '✦', text: 'Kais özeti: büyük trend, RSI, hacim ve analist puanı tek bakışta'}, {icon: '★', text: 'Yıldıza bas, coin takip listene girsin'}, {icon: '✔', text: 'Sinyal karnesi: bu coinde geçmiş sinyallerin kaçı tuttu'}, {icon: '⇄', text: '“Coinleri karşılaştır”: en çok üç coin yan yana'}, {icon: '?', text: 'Skorların yanındaki soru işareti ne demek olduğunu anlatır', wide: true}],
      note: 'Skorlar analiz çıktısıdır; kazanç garantisi değildir.', view: 'analyst', targets: ['.coinSnapshot', '.coinAnalysisToolbar']},
    {id: 'alerts-digest', kicker: 'TAKİP VE ALARM', title: 'Sen bakmasan da Kais izlesin',
      body: 'Takip listene eklediğin coinleri her sabah özetleyebilir, istediğin RSI ya da hacim koşulunda da haber verebilir. Telefon bildirimini açtıysan bunlar site kapalıyken de gelir.',
      feats: [{icon: '☀', text: 'Sabah özeti: takip listendeki coinlerin kısa durumu, seçtiğin saatte'}, {icon: '🔔', text: 'Akıllı alarm: “RSI 70’i geçince” ya da “hacim 3 katına çıkınca” (Master Trade grafiğinde)'}, {icon: '📲', text: 'Bildirim izni açıksa telefona düşer', wide: true}],
      note: 'Bunlar işlem sinyali değildir; yalnız bilgi verir ve emir göndermez.', view: 'analyst', targets: ['.watchlist', '.coinAnalysisToolbar']},
  ]
  if (premium) {
    steps.push(
      {id: 'pick-coin', pin: 'coin listesi', kicker: 'SEN DENE', title: 'Bir coin seç',
        body: 'Listeden bir coine dokun: grafik ve analiz o coine geçer. Denemek istemezsen İleri ile devam edebilirsin; hiçbir şey kaydedilmez ve işlem açılmaz.',
        view: 'master-trade', targets: ['.refMarketRow:not(.selected)', '.refMarketRow'], need: 'analiz', tap: ['.refMarketRow'],
        tapNudge: 'Parlayan satıra dokunmayı dene.', tapDone: 'Harika! Grafik seçtiğin coine geçti.'},
      {id: 'studio', pin: 'tam ekran grafik', kicker: 'ANALİZ STÜDYOSU', title: 'Grafik tam ekranda',
        body: phone
          ? '“Analysis Studio” düğmesi grafiği yatay tam ekranda açar. Düğmeye bas, telefonu yan çevir; kapatınca kaldığın yere dönersin.'
          : '“Analysis Studio” düğmesi grafiği tek tıkla tam ekranda açar. Kapatınca kaldığın yere dönersin.',
        hero: 'studio',
        feats: [{icon: '✎', text: 'Çizim araçları: çizgi, trend, alarm'}, {icon: '🔎', text: 'Coin seçici, zaman dilimi, göstergeler'}, {icon: '✦', text: '“Kais AI’a Sor” grafiği yorumlar'}, {icon: '▤', text: 'Analiz paneli: giriş, stop, hedefler'}],
        note: 'Seviyeler analiz çıktısıdır; kazanç garantisi değildir.',
        view: 'master-trade', targets: ['.kfsStudioBtn'], need: 'analiz'},
      {id: 'studio-trade', pin: 'işlem aç', kicker: 'ANALİZ STÜDYOSU', title: 'İşlem aç ve canlı takip',
        body: '“İşlem aç” Manuel işlem panelini o coinle açar. Emir yine aynı güvenlik adımlarından geçer; Kais senin yerine emir göndermez.',
        hero: 'trade',
        feats: [{icon: '🛡', text: 'Dry-run, ARM kilidi ve yazı onayı aynı'}, {icon: '📈', text: 'Emir sonrası grafikte canlı takip'}, {icon: '💹', text: 'Açık pozisyonda giriş, stop ve hedef çizgileri ile anlık kâr/zarar kartı görünür. Kart yalnız gösterir; pozisyonu kapatmaz.', wide: true}],
        view: 'master-trade', targets: phone ? ['.refTradeCta'] : ['.refTradeBtn'], need: 'analiz'},
      {id: 'plan-preview', pin: 'plan önizleme', kicker: 'MASTER TRADE', title: 'Planı önce kâğıtta dene',
        body: 'Grafiğin altındaki “Plan önizleme” giriş, stop ve hedef çizgilerini koyar. Çizgileri sürükle ya da yaz; risk/ödül, olası kâr ve zarar anında görünür. Emir göndermez.',
        feats: [{icon: '🎯', text: 'Çizgileri sürükleyerek riski ayarla'}, {icon: '🧠', text: '“AI seviyelerini çiz”: Kais’in söylediği destek ve dirençler'}, {icon: '▦', text: 'Çoklu bakış: 2 ya da 4 coin yan yana'}, {icon: '➜', text: 'Analizden “Planı Master Trade’e taşı” ile hazır gelir'}],
        note: 'Önizleme yalnız hesap yapar; işlemi sen ayrıca onaylarsın.',
        view: 'master-trade', targets: ['.refPlanBtn'], need: 'analiz'},
      {id: 'master-press', pin: 'Canlı İşlem', kicker: 'MASTER TRADE', title: 'Canlı İşlem sekmesine dokun',
        body: 'Master Trade, canlı işlem alanındır. Parlayan “Canlı İşlem” sekmesine dokunarak devam edelim; sen dokunana kadar bekliyorum.',
        view: 'master-trade', targets: TAB_CANLI, press: 'canli'},
      {id: 'master-guide', pin: 'Kais Rehber', kicker: 'MASTER TRADE', title: 'Kais Rehber seninle',
        body: 'Rehber; risk, günlük sınır, teminat ve izinleri adım adım hazırlar. Her adımı sen onaylarsın, Kais senin yerine işlem açmaz.',
        bullets: ['Pozisyonlar sekmesinde açık işlemlerini ve kâr/zararını görürsün.', 'Bağlantı sekmesinde Binance anahtarını kaydedersin; para çekme iznini açma.'],
        targets: ['[data-testid="live-guide"]', '#master-panel-canli'], need: 'canli'},
    )
  } else {
    steps.push({id: 'master-locked', pin: 'Master Trade', kicker: 'MASTER TRADE', title: 'Canlı işlem alanı Premium’da',
      body: 'Master Trade canlı işlem alanıdır ve Master Mode (Premium) üyelere açıktır. İçindeki Kais Rehber; risk, günlük sınır ve izinleri adım adım hazırlar, her adımı sen onaylarsın.',
      view: 'dashboard', targets: phone ? [`${NAV} button:nth-child(4)`] : [`${CARDS} button:nth-child(2)`]})
  }
  steps.push(
    {id: 'risk', kicker: 'RİSK VE PERFORMANS', title: 'Sınırlarını ve geçmişini izle',
      body: `Risk sayfası pozisyon kontrollerini ve sınırlarını, Performans geçmiş sonuçlarını gösterir. ${phone ? 'İkisi de Menü tuşunun içinde.' : 'İkisi de ana sayfadaki kartlarda.'} Geçmiş sonuç, gelecek için garanti değildir.`,
      view: 'performance'},
    {id: 'plans', kicker: 'PAKETLER', title: premium ? 'Master Mode açık' : 'Ücretsiz mi, Premium mu?',
      body: premium ? 'Premium üyeliğin aktif. Paketler sayfasından planını ve faturalarını yönetebilirsin.' : 'İkisiyle de Kais’i kullanırsın. Fark, ne kadar ve ne derinlikte baktığında:',
      view: 'billing', extra: 'plans'},
    {id: 'kais', pin: 'Kais AI', kicker: 'KAIS AI', title: 'Sorularını Kais’e sor',
      body: `Kais; analizleri, piyasayı ve (izin verdiysen) kendi hesabını okuyup sade bir dille anlatır. ${phone ? 'Gözü alttaki menünün ortasında bulursun.' : 'Gözü sayfanın sağ üstünde bulursun.'} Yalnız okur: emir açamaz, kapatamaz, ayar değiştiremez.`,
      bullets: ['“Bu hafta nasıl gitti?”', '“Neden işlem açmadın?”', '“BTC mi ETH mi?”'], view: 'dashboard',
      targets: phone ? ['.v26NavAssistantHost button', '.v26NavAssistantHost'] : ['.v26HeaderActions .assistantLauncher', '.assistantLauncher']},
    {id: 'voice', kicker: 'SON ADIM', title: 'Takılırsan Hey Kais de',
      body: phone
        ? 'Bir sorun olursa ya da merak edersen her zaman sorabilirsin. Uygulama açıkken “Hey Kais” demen yeter. Ana ekrana eklediysen ikona basılı tutup “Kais’e sor”u da seçebilirsin.'
        : 'Bir sorun olursa ya da merak edersen her zaman sorabilirsin. Sayfa açıkken “Hey Kais” demen yeter; tarayıcı mikrofon izni sorarsa izin ver.',
      extra: 'voice'},
  )
  return steps
}

/** Hafıza: 'never' (kapattı ya da bitirdi) bir daha sorulmaz; 'later' TOUR_WAIT_DAYS gün sorulmaz. */
export type TourMemory = 'never' | 'later'
export const tourMemoryKey = (userId: string) => `kais-site-tour:v1:${userId}`

export function parseTourMemory(raw: string | null | undefined): {kind: TourMemory; at: number} | null {
  const [kind, at] = String(raw ?? '').split('|')
  return kind === 'never' || kind === 'later' ? {kind, at: Number(at) || 0} : null
}

export function shouldOfferTour(raw: string | null | undefined, now: number): boolean {
  const memory = parseTourMemory(raw)
  if (!memory) return true
  if (memory.kind === 'never') return false
  return !(now - memory.at < TOUR_WAIT_DAYS * 86_400_000 && now >= memory.at)
}

export function firstName(displayName: string | null | undefined): string {
  return String(displayName ?? '').trim().split(/\s+/)[0] ?? ''
}

export const TOUR_VOICE_KEY = 'kais-site-tour:voice'
/** Sesli anlatımda okunacak metin: başlık ve açıklama (madde listeleri ve uyarılar yazıda kalır). */
export function tourSpeech(step: Pick<TourStep, 'title' | 'body'>): string {
  return `${step.title}. ${step.body}`
}
