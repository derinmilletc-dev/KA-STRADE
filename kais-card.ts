// Paylaşılabilir "başarı kartı": tarayıcıda çizilir, sunucuya bir şey gönderilmez. Kâr ya da getiri yazmaz.
export type CardInfo = {en: boolean; name: string; wallet: string; balance: number; discount: number}

// https://kaistrade.com/kais karekodu (sabit adres olduğu için hazır tutulur).
const QR = ['1111111001111100001111111','1000001000010111101000001','1011101011111001101011101','1011101010100111001011101','1011101011001000101011101','1000001011000101001000001','1111111010101010101111111','0000000011000011100000000','1011111001000111001111100','1100100011110100100100010','1011111011110111101111011','1000010101000011011010001','1100011111111111011010111','1110010110101100100101010','1010011111000011000111011','1000110100111010011110001','1001001110000101111110100','0000000011110100100011000','1111111000000110101010111','1000001011001010100011000','1011101011011111111110100','1011101011010101011011111','1011101011100100010001101','1000001000101010101111001','1111111011001110010111111']

export async function cardBlob({en, name, wallet, balance, discount}: CardInfo): Promise<Blob> {
  const W = 1200, H = 1120, X = 110
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')!
  const green = '#35d39a', gold = '#f2cf86', sans = 'Inter, system-ui, -apple-system, sans-serif'
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 600, max = W - 2 * X, align: CanvasTextAlign = 'left') => {
    g.font = `${weight} ${size}px ${sans}`; g.fillStyle = color; g.textAlign = align; g.fillText(value, x, y, max)
  }
  g.fillStyle = '#0a0b0f'; g.fillRect(0, 0, W, H)
  // Alt panel ve sağa doğru çapraz inen şerit.
  g.fillStyle = '#111318'; g.fillRect(0, 440, W, H - 440)
  const band = g.createLinearGradient(760, 440, W, 540)
  band.addColorStop(0, '#0c2420'); band.addColorStop(1, '#2a9c78')
  g.fillStyle = band
  g.beginPath(); g.moveTo(780, 440); g.lineTo(W, 440); g.lineTo(W, 540); g.lineTo(890, 540); g.closePath(); g.fill()
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2
  g.beginPath(); g.moveTo(0, 440); g.lineTo(780, 440); g.lineTo(890, 540); g.lineTo(W, 540); g.stroke()

  // Logo: yeşil halka, beyaz nabız çizgisi ve yazı.
  g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 7
  g.strokeStyle = green; g.beginPath(); g.arc(X + 34, 112, 33, 0, Math.PI * 2); g.stroke()
  g.strokeStyle = '#fff'; g.beginPath()
  for (const [i, [x, y]] of [[-20, 0], [-10, 0], [-3, -15], [5, 15], [11, 0], [20, 0]].entries()) i ? g.lineTo(X + 34 + x, 112 + y) : g.moveTo(X + 34 + x, 112 + y)
  g.stroke()
  text('kais', X + 90, 130, 52, '#fff', 700)
  text('trade', X + 90 + g.measureText('kais').width, 130, 52, green, 700)

  // Uzun dar büyük başlık.
  g.save(); g.translate(X, 340); g.scale(.68, 1)
  text(en ? 'KAIS HOLDER' : 'KAIS ÜYESİ', 0, 0, 178, '#fff', 900, (W - 2 * X) / .68)
  g.restore()

  text(en ? 'Proudly presented to:' : 'Bu kart gururla sunulur:', X, 570, 34, '#fff', 500, 640)
  text(name || `${wallet.slice(0, 4)}…${wallet.slice(-4)}`, X, 645, 56, gold, 700, 660)
  text(en ? 'Verified balance' : 'Doğrulanmış bakiye', X, 738, 34, '#fff', 500, 640)
  text(`${Math.floor(balance).toLocaleString(en ? 'en-US' : 'tr-TR')} KAIS`, X, 848, 96, green, 800, 700)
  text(en ? `${discount}% subscription discount` : `%${discount} abonelik indirimi`, X, 908, 32, '#8b98a8', 600, 660)

  // Karekod.
  const box = 250, left = W - X - box, top = 625, cell = 214 / QR.length
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(left, top, box, box, 16); g.fill()
  g.fillStyle = '#000'
  QR.forEach((row, r) => [...row].forEach((bit, c) => { if (bit === '1') g.fillRect(left + 18 + c * cell, top + 18 + r * cell, cell + .5, cell + .5) }))

  // Tarih ve imza çizgileri.
  g.fillStyle = 'rgba(255,255,255,.6)'; g.fillRect(X, 1022, 400, 2); g.fillRect(W - X - 400, 1022, 400, 2)
  text(new Date().toLocaleDateString(en ? 'en-GB' : 'tr-TR', {day: 'numeric', month: 'long', year: 'numeric'}), X + 200, 998, 34, '#fff', 600, 400, 'center')
  g.font = `italic 56px "Snell Roundhand", "Segoe Script", "Dancing Script", cursive`; g.fillStyle = '#fff'; g.textAlign = 'center'
  g.fillText('KaisTrade', W - X - 200, 998, 400)
  text(en ? 'Date' : 'Tarih', X + 200, 1062, 24, '#8b98a8', 600, 400, 'center')
  text('kaistrade.com', W - X - 200, 1062, 24, '#8b98a8', 600, 400, 'center')
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('card')), 'image/png'))
}
