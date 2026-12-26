// Paylaşılabilir üyelik belgesi: tarayıcıda çizilir, sunucuya bir şey gönderilmez. Kâr ya da getiri yazmaz.
export type CardInfo = {en: boolean; name: string; wallet: string; balance: number; discount: number}

// https://kaistrade.com/kais karekodu (sabit adres olduğu için hazır tutulur).
const QR = ['1111111001111100001111111','1000001000010111101000001','1011101011111001101011101','1011101010100111001011101','1011101011001000101011101','1000001011000101001000001','1111111010101010101111111','0000000011000011100000000','1011111001000111001111100','1100100011110100100100010','1011111011110111101111011','1000010101000011011010001','1100011111111111011010111','1110010110101100100101010','1010011111000011000111011','1000110100111010011110001','1001001110000101111110100','0000000011110100100011000','1111111000000110101010111','1000001011001010100011000','1011101011011111111110100','1011101011010101011011111','1011101011100100010001101','1000001000101010101111001','1111111011001110010111111']

export async function cardBlob({en, name, wallet, balance, discount}: CardInfo): Promise<Blob> {
  const W = 1080, H = 1350, X = 120, MID = W / 2
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')!
  const green = '#1f7a55', white = '#f4f6f8', grey = '#8b8f8d', line = 'rgba(255,255,255,.12)', sans = 'Inter, system-ui, -apple-system, sans-serif'
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 500, align: CanvasTextAlign = 'center', max = W - 2 * X) => {
    g.font = `${weight} ${size}px ${sans}`; g.fillStyle = color; g.textAlign = align; g.fillText(value, x, y, max)
  }
  const rule = (y: number) => { g.fillStyle = line; g.fillRect(X, y, W - 2 * X, 1) }
  g.fillStyle = '#050505'; g.fillRect(0, 0, W, H)
  g.fillStyle = green; g.fillRect(0, 0, W, 8)
  g.strokeStyle = line; g.lineWidth = 1; g.strokeRect(56.5, 64.5, W - 113, H - 121)

  // Logo (ortalı).
  g.font = `700 42px ${sans}`
  const word = g.measureText('kaistrade').width, start = MID - (word + 72) / 2
  g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 5
  g.strokeStyle = green; g.beginPath(); g.arc(start + 27, 176, 26, 0, Math.PI * 2); g.stroke()
  g.strokeStyle = white; g.beginPath()
  for (const [i, [x, y]] of [[-16, 0], [-8, 0], [-3, -12], [4, 12], [9, 0], [16, 0]].entries()) i ? g.lineTo(start + 27 + x, 176 + y) : g.moveTo(start + 27 + x, 176 + y)
  g.stroke()
  text('kais', start + 72, 190, 42, white, 700, 'left')
  text('trade', start + 72 + g.measureText('kais').width, 190, 42, green, 700, 'left')

  text(en ? 'MEMBERSHIP CERTIFICATE' : 'ÜYELİK BELGESİ', MID, 312, 26, grey, 600)
  g.fillStyle = green; g.fillRect(MID - 32, 344, 64, 3)
  text(name || `${wallet.slice(0, 4)}…${wallet.slice(-4)}`, MID, 484, 66, white, 700)
  text(en ? 'is a verified KAIS holder of KaisTrade.' : 'KaisTrade doğrulanmış KAIS üyesidir.', MID, 548, 30, grey)

  const row = (label: string, value: string, y: number, color = white) => {
    text(label, X, y, 28, grey, 500, 'left', 380)
    text(value, W - X, y, 32, color, 600, 'right', 440)
    rule(y + 36)
  }
  rule(630)
  row(en ? 'KAIS balance' : 'KAIS bakiyesi', `${Math.floor(balance).toLocaleString(en ? 'en-US' : 'tr-TR')} KAIS`, 696)
  row(en ? 'Subscription discount' : 'Abonelik indirimi', en ? `${discount}%` : `%${discount}`, 800, green)
  row(en ? 'Member no.' : 'Üye no', `KS-${wallet.slice(0, 6).toUpperCase()}`, 904)
  row(en ? 'Date' : 'Tarih', new Date().toLocaleDateString(en ? 'en-GB' : 'tr-TR', {day: 'numeric', month: 'long', year: 'numeric'}), 1008)

  const box = 150, left = MID - box / 2, top = 1076, cell = 130 / QR.length
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(left, top, box, box, 10); g.fill()
  g.fillStyle = '#050505'
  QR.forEach((bits, r) => [...bits].forEach((bit, c) => { if (bit === '1') g.fillRect(left + 10 + c * cell, top + 10 + r * cell, cell + .4, cell + .4) }))
  text('kaistrade.com', MID, 1264, 24, grey)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('card')), 'image/png'))
}
