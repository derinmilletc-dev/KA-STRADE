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
      title: L('Cüzdanına SOL koy (iki yoldan biri)', 'Put SOL in your wallet (either way)'),
      lines: [
        L('KAIS’i SOL, USDC ya da USDT ile alabilirsin. Hangisiyle ödersen öde, işlem ücreti için cüzdanda biraz SOL olmalı (yaklaşık 0.005 SOL).', 'You can buy KAIS with SOL, USDC or USDT. Whichever you pay with, keep a little SOL for network fees (about 0.005 SOL).'),
        L('Kolay yol, kartla: cüzdan uygulamasında “Al” (Buy) düğmesine bas, SOL’u seç, banka kartı ya da uygulamanın gösterdiği başka bir yöntemle öde. SOL doğrudan cüzdanına gelir.', 'Easiest, by card: tap “Buy” in your wallet app, choose SOL and pay by debit card or another method it offers. The SOL arrives in your wallet.'),
        L('Bu satışı cüzdanın anlaştığı ayrı bir şirket yapar; kimlik isteyebilir, ücret alır ve her ülkede ya da her bankada çalışmayabilir.', 'A separate company handles that purchase. It may ask for ID, charges a fee and may not work in every country or with every bank.'),
        L('Borsadan: Binance ya da kullandığın borsada SOL al, “Çekim” de, ağ olarak “Solana (SOL)” seç ve cüzdanındaki “Al / Receive” adresine gönder.', 'From an exchange: buy SOL on Binance or your own exchange, choose “Withdraw”, pick the “Solana (SOL)” network and send it to the “Receive” address in your wallet.'),
        L('Yanlış ağ ya da yanlış adres paranı geri gelmeyecek şekilde kaybettirir. İlk seferde küçük bir tutar dene.', 'A wrong network or address loses the money for good. Try a small amount the first time.'),
        L('Cüzdanında zaten USDC ya da USDT varsa çevirmene gerek yok; al kutusunda onu seç.', 'If your wallet already holds USDC or USDT, just choose it in the buy box; no need to convert.'),
      ],
    },
    {
      title: L('Cüzdanı bağla', 'Connect your wallet'),
      lines: phone
        ? [
            L('En kısa yol: “Phantom’da KAIS al”a bas; bağlanmaya gerek yok. Sitede almak için “Başka cüzdan ya da tutarı burada seç”e dokun.', 'Shortest way: tap “Buy KAIS in Phantom”; no connecting needed. To buy on this site, tap “Another wallet, or set the amount here”.'),
            L('Sayfa cüzdanın kendi tarayıcısında açılır. Alım için giriş gerekmez.', 'The page opens inside your wallet’s own browser. No sign-in is needed to buy.'),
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
        L('SOL, USDC ya da USDT’yi seç, “Vereceğin” kutusuna tutarı yaz ya da hazır tutarlardan birini kullan.', 'Pick SOL, USDC or USDT, then type the amount in “You pay” or use a quick amount.'),
        L('“Alacağın” ve “En az alacağın” satırlarına bak.', 'Check the “You get” and “Minimum received” lines.'),
        L('“Fiyata etkin” yüksekse tutarı küçült. Havuz küçük olduğu için büyük alım fiyatı oynatır ve paranın bir kısmı bu farka gider.', 'If “Price impact” is high, lower the amount. The pool is small, so a big buy moves the price and part of your money is lost to the gap.'),
        L('“KAIS al”a bas. Cüzdanın onay ister, onayla.', 'Press “Buy KAIS”. Your wallet asks for approval; approve it.'),
        L('Birkaç saniye içinde “İşlem tamamlandı” yazar. Bakiyen kutuda güncellenir.', 'Within a few seconds it says “Swap completed”. Your balance updates in the box.'),
        L('İstersen siteye bağlanmadan, cüzdanın kendi “Takas” (Swap) bölümünden de alabilirsin: aşağıdaki coin adresini yapıştır, KAIS’i seç. Aynı adres olduğunu kontrol et.', 'You can also buy inside your wallet without connecting here: open its “Swap”, paste the token address below and pick KAIS. Check the address matches.'),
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
    [L('Kartla alım olmuyor', 'Card purchase fails'), L('Bankan kripto alımını engelliyor olabilir ya da hizmet ülkende yoktur. Borsadan alıp cüzdanına gönder.', 'Your bank may block crypto purchases or the service is not offered in your country. Buy on an exchange and send it to your wallet.')],
    [L('“Tutar çok büyük” yazıyor', '“Amount too large” shows'), L('Havuz küçük. Daha küçük bir tutarla dene.', 'The pool is small. Try a smaller amount.')],
    [L('“İşlem gerçekleşmedi” yazıyor', '“The swap did not go through” shows'), L('Cüzdanındaki geçmişe bak. Paran kesilmediyse tekrar dene.', 'Check your wallet history. If no money was taken, try again.')],
    [L('Cüzdanım listede yok', 'My wallet is not in the list'), L('Bilgisayarda eklentinin kurulu ve açık olduğundan emin ol, sayfayı yenile.', 'On a computer, make sure the extension is installed and unlocked, then refresh the page.')],
  ]
  return <details className="kcCard kcGuide" open={open}>
    <summary><span><b>{L('Nasıl alınır?', 'How to buy')}</b><small>{L('Kartla ya da borsadan, adım adım', 'By card or from an exchange, step by step')}</small></span><ChevronDown aria-hidden="true"/></summary>
    <ol>{steps.map(step => <li key={step.title}><b>{step.title}</b><ul>{step.lines.map(line => <li key={line}>{line}</li>)}</ul></li>)}</ol>
    <h4>{L('Sık karşılaşılan sorunlar', 'Common problems')}</h4>
    <dl>{problems.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
    <p>{L('Yatırım tavsiyesi değildir. Havuz çok küçük; paranın tamamını kaybedebilirsin.', 'Not investment advice. The pool is very small; you can lose all your money.')}</p>
  </details>
}
