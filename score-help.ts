// Skor ve gösterge açıklamaları: her etiketin yanındaki "?" simgesinde tek cümle olarak gösterilir.
// Hepsi aynı çerçeveyi taşır: durumu anlatır, tahmin ya da kâr garantisi değildir.
import {currentLang} from './i18n'

type Pair = readonly [string, string]
const HELP: Record<string, Pair> = {
  'TEKNİK SKOR': ['Göstergelerin o anki durumunu özetler. Gelecekteki fiyatı tahmin etmez, kazanma olasılığı değildir.', 'Summarizes the current state of the indicators. It does not predict price and is not a win probability.'],
  'TECHNICAL SCORE': ['Göstergelerin o anki durumunu özetler. Gelecekteki fiyatı tahmin etmez, kazanma olasılığı değildir.', 'Summarizes the current state of the indicators. It does not predict price and is not a win probability.'],
  'FIRSAT': ['Coinleri birbiriyle kıyaslamak için sıralama puanıdır. Emir izni ya da kâr beklentisi değildir.', 'A ranking score to compare coins with each other. Not an order permission or a profit expectation.'],
  'TREND': ['Fiyatın ortalamalara göre genel yönü. Tek başına işlem sinyali değildir.', 'The overall direction of price relative to its averages. Not a trade signal by itself.'],
  'MOMENTUM': ['Hareketin hız ve gücü. Güçlü momentum trendin sürdüğünü, zayıflaması yavaşlamayı gösterir.', 'The speed and strength of the move. Fading momentum can mean the move is slowing.'],
  'RSI': ['Son hareketin aşırı olup olmadığını ölçer (sıfırdan yüze). Yüksek değer hızlı yükselişi, düşük değer hızlı düşüşü gösterir; tek başına al-sat işareti değildir.', 'Measures whether the recent move was stretched (zero to one hundred). High means a fast rise, low a fast fall; not a buy or sell sign by itself.'],
  'MACD': ['İki ortalamanın arasındaki farkla trendin gücünü ve dönüşünü izler.', 'Tracks trend strength and turns using the gap between two averages.'],
  'HACİM': ['Son işlem hacminin olağan hacme oranı. Yüksek hacim, hareketin daha çok katılımla geldiğini gösterir.', 'Recent trading volume compared with normal volume. High volume means more participation behind a move.'],
  'ANALİST PUANI': ['Önümüzdeki bir saat için eğilimin ne kadar belirgin olduğunu gösterir. Kazanma olasılığı ya da kâr garantisi değildir.', 'Shows how pronounced the tendency is for the next hour. Not a win probability or a profit guarantee.'],
  'UYUM': ['Üç zaman diliminden (on beş dakika, bir saat, dört saat) kaçının aynı yöne baktığı.', 'How many of the three timeframes (fifteen minutes, one hour, four hours) point the same way.'],
  'BÜYÜK TREND': ['Bir saatlik ve dört saatlik grafiklerin ortak yönü. Kısa vadeli dalgalanmalar bunu tek başına bozmaz.', 'The shared direction of the one-hour and four-hour charts. Short moves alone do not break it.'],
  'KISA VADE': ['On beş dakikalık grafiğin yönü. Büyük trendin tersindeyse çoğu zaman geri çekilmedir.', 'The direction of the fifteen-minute chart. Against the big trend it is often only a pullback.'],
  'ENTRY': ['Analizin önerdiği giriş seviyesi. Borsada emir kurulduğu anlamına gelmez.', 'The entry level suggested by the analysis. It does not mean an order exists on the exchange.'],
  'STOP': ['Fiyat bu seviyeye gelirse zararı sınırlamak için çıkılan seviye.', 'The level where you exit to limit the loss if price reaches it.'],
  'RISK/ÖDÜL': ['Hedefe olan uzaklığın stop mesafesine oranı. Gerçekleşmiş getiri değildir.', 'Distance to target divided by distance to stop. Not a realized return.'],
}

export const helpFor = (label: string): string | null => {
  const entry = HELP[label.trim().toLocaleUpperCase('tr-TR')] ?? HELP[label.trim().toUpperCase()]
  return entry ? entry[currentLang() === 'en' ? 1 : 0] : null
}
export const helpKeys = () => Object.keys(HELP)
