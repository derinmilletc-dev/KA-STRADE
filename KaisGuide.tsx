/** "Nasıl alınır?": üç adım, ekrandaki düğmelerle birebir aynı adlar. */
export default function KaisGuide({en, direct}: {en: boolean; direct: boolean}) {
  const L = (tr: string, english: string) => en ? english : tr
  const phone = /Android|iPhone|iPad/i.test(navigator.userAgent)
  const steps: [string, string][] = [
    [
      L('Phantom’u kur', 'Install Phantom'),
      phone
        ? L('Cüzdan oluştur. Kurtarma kelimelerini kâğıda yaz, kimseye verme.', 'Create a wallet. Write the recovery words on paper and share them with no one.')
        : L('Tarayıcı eklentisini ekle, cüzdan oluştur. Kurtarma kelimelerini kâğıda yaz, kimseye verme.', 'Add the browser extension and create a wallet. Write the recovery words on paper and share them with no one.'),
    ],
    [
      L('SOL yükle', 'Add SOL'),
      L('Phantom’da “Buy” ile kartla al (her ülkede yok) ya da borsadan Solana ağıyla gönder.', 'Use “Buy” in Phantom to pay by card (not in every country), or send from an exchange on the Solana network.'),
    ],
    direct
      ? [L('KAIS al', 'Buy KAIS'), L('Düğmeye dokun, tutarı yaz, onayla. Ücret için biraz SOL bırak. “Doğrulanmamış” uyarısında adresi kontrol et.', 'Tap the button, enter the amount, confirm. Leave some SOL for fees. If it says “unverified”, check the address.')]
      : [L('Bağlan ve KAIS al', 'Connect and buy KAIS'), L(`“Cüzdan bağla”ya bas${phone ? ' (ya da “Phantom ile aç”)' : ''}, tutarı yaz, “KAIS al”a bas ve cüzdanında onayla.`, `Press “Connect wallet”${phone ? ' (or “Open in Phantom”)' : ''}, enter the amount, press “Buy KAIS” and approve in your wallet.`)],
  ]
  return <section className="kcCard kcHow" aria-labelledby="kc-how">
    <h2 id="kc-how">{L('Nasıl alınır?', 'How to buy')}</h2>
    <ol>{steps.map(([title, text], index) => <li key={title}><i aria-hidden="true">{index + 1}</i><div><b>{title}</b><p>{text}</p></div></li>)}</ol>
  </section>
}
