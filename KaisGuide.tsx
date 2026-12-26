import {ChevronDown} from 'lucide-react'

type Step = {title: string; lines: string[]}

/** "Nasıl alınır?" rehberi. Cüzdanı olmayan biri baştan sona yapabilsin diye ayrıntılı, ama varsayılan kapalı. */
export default function KaisGuide({en, open}: {en: boolean; open: boolean}) {
  const L = (tr: string, english: string) => en ? english : tr
  const phone = /Android|iPhone|iPad/i.test(navigator.userAgent)
  const steps: Step[] = [
    {
      title: L('Cüzdan kur', 'Set up a wallet'),
      lines: [
        phone
          ? L('Uygulama mağazasından Phantom veya Solflare uygulamasını kur.', 'Install the Phantom or Solflare app from your app store.')
          : L('Tarayıcına Phantom veya Solflare eklentisini kur.', 'Install the Phantom or Solflare extension in your browser.'),
        L('Yeni cüzdan oluştur. Sana 12 kelimelik bir kurtarma cümlesi verir.', 'Create a new wallet. It gives you a 12-word recovery phrase.'),
        L('Bu kelimeleri kâğıda yaz ve sakla. Ekran görüntüsü alma, kimseye gösterme. Kaybedersen cüzdana bir daha giremezsin, biri öğrenirse paran gider.', 'Write these words on paper and keep them safe. Do not screenshot them or show anyone. If you lose them you cannot get back in; if someone learns them your money is gone.'),
        L('KaisTrade dahil kimse bu kelimeleri senden istemez. İsteyen dolandırıcıdır.', 'Nobody, KaisTrade included, will ever ask for these words. Anyone who does is a scammer.'),
      ],
    },
    {
      title: L('SOL satın al ve cüzdanına gönder', 'Buy SOL and send it to your wallet'),
      lines: [
        L('KAIS, SOL ile alınır. Ayrıca her işlemde küçük bir ağ ücreti için biraz SOL kalması gerekir (yaklaşık 0.005 SOL).', 'KAIS is bought with SOL. A little SOL must also stay for the small network fee on each swap (about 0.005 SOL).'),
        L('Binance’te SOL satın al. Sonra Çekim (Withdraw) bölümüne gir, SOL’u seç.', 'Buy SOL on Binance. Then open Withdraw and choose SOL.'),
        L('Ağ olarak mutlaka “Solana (SOL)” seç. Yanlış ağ seçersen para kaybolur.', 'Choose “Solana (SOL)” as the network. A wrong network means the money is lost.'),
        L('Adres kutusuna cüzdanındaki SOL adresini yapıştır (cüzdanda “Al” veya “Receive” bölümünden kopyalarsın).', 'Paste your wallet’s SOL address into the address box (copy it from “Receive” in your wallet).'),
        L('İlk seferde önce küçük bir tutar gönder. Geldiğini görünce gerisini gönder. Birkaç dakika sürebilir.', 'The first time, send a small amount first. When it arrives, send the rest. It can take a few minutes.'),
      ],
    },
    {
      title: L('Cüzdanı bağla', 'Connect your wallet'),
      lines: phone
        ? [
            L('“Cüzdan bağla”ya bas ve listeden cüzdanını seç, “Aç” de.', 'Tap “Connect wallet”, pick your wallet and tap “Open”.'),
            L('Sayfa cüzdanın kendi tarayıcısında açılır. KaisTrade’e bir kez daha giriş yap ve bu sayfaya gel.', 'The page opens inside your wallet’s own browser. Sign in to KaisTrade once more and come back to this page.'),
            L('Tekrar “Cüzdan bağla” de, cüzdanın sorarsa onayla.', 'Tap “Connect wallet” again and approve if your wallet asks.'),
          ]
        : [
            L('“Cüzdan bağla”ya bas ve listeden cüzdanını seç.', 'Press “Connect wallet” and pick your wallet from the list.'),
            L('Cüzdanda açılan pencerede “Bağlan”ı onayla.', 'Approve “Connect” in the window your wallet opens.'),
          ],
    },
    {
      title: L('Tutarı seç ve KAIS al', 'Choose an amount and buy KAIS'),
      lines: [
        L('“Vereceğin” kutusuna SOL miktarını yaz ya da hazır tutarlardan birini seç.', 'Type the SOL amount in “You pay” or pick one of the quick amounts.'),
        L('“Alacağın” ve “En az alacağın” satırlarına bak.', 'Check the “You get” and “Minimum received” lines.'),
        L('“Fiyata etkin” yüksekse tutarı küçült. Havuz küçük olduğu için büyük alım fiyatı oynatır ve paranın bir kısmı bu farka gider.', 'If “Price impact” is high, lower the amount. The pool is small, so a big buy moves the price and part of your money is lost to the gap.'),
        L('Alttaki risk kutusunu oku, işaretle ve “KAIS al”a bas. Cüzdanın onay ister, onayla.', 'Read the risk box below, tick it and press “Buy KAIS”. Your wallet asks for approval; approve it.'),
        L('Birkaç saniye içinde “İşlem tamamlandı” yazar. Bakiyen kutuda güncellenir.', 'Within a few seconds it says “Swap completed”. Your balance updates in the box.'),
      ],
    },
    {
      title: L('Sonrası', 'Afterwards'),
      lines: [
        L('Satmak için aynı kutuda “Sat”a geç. İşlemler geri alınamaz.', 'To sell, switch to “Sell” in the same box. Swaps cannot be reversed.'),
        L('KAIS cüzdanında hemen görünmezse biraz bekle. Yine görünmezse aşağıdaki Coin adresini kopyalayıp cüzdanda “token ekle” ile ekle.', 'If KAIS does not show in your wallet right away, wait a little. If it still does not, copy the token address below and add it in your wallet with “add token”.'),
      ],
    },
  ]
  const problems: [string, string][] = [
    [L('“Yetersiz SOL” yazıyor', '“Not enough SOL” shows'), L('Ağ ücreti için biraz SOL daha gerekir. Cüzdana biraz daha gönder.', 'You need a little more SOL for the network fee. Send a bit more to your wallet.')],
    [L('“Tutar çok büyük” yazıyor', '“Amount too large” shows'), L('Havuz küçük. Daha küçük bir tutarla dene.', 'The pool is small. Try a smaller amount.')],
    [L('“İşlem gerçekleşmedi” yazıyor', '“The swap did not go through” shows'), L('Cüzdanındaki geçmişe bak. Paran kesilmediyse tekrar dene.', 'Check your wallet history. If no money was taken, try again.')],
    [L('Cüzdanım listede yok', 'My wallet is not in the list'), L('Bilgisayarda eklentinin kurulu ve açık olduğundan emin ol, sayfayı yenile.', 'On a computer, make sure the extension is installed and unlocked, then refresh the page.')],
  ]
  return <details className="kcCard kcGuide" open={open}>
    <summary><span><b>{L('Nasıl alınır?', 'How to buy')}</b><small>{L('5 adımda, cüzdan kurmaktan başlayarak', '5 steps, starting from creating a wallet')}</small></span><ChevronDown aria-hidden="true"/></summary>
    <ol>{steps.map(step => <li key={step.title}><b>{step.title}</b><ul>{step.lines.map(line => <li key={line}>{line}</li>)}</ul></li>)}</ol>
    <h4>{L('Sık karşılaşılan sorunlar', 'Common problems')}</h4>
    <dl>{problems.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
    <p>{L('Yatırım tavsiyesi değildir. Havuz çok küçük; paranın tamamını kaybedebilirsin.', 'Not investment advice. The pool is very small; you can lose all your money.')}</p>
  </details>
}
