// Paylaşılabilir "nabız kartı": logodaki nabız çizgisi cüzdan adresinden üretilir, her üyede farklıdır. Tarayıcıda çizilir, sunucuya bir şey gönderilmez. Kâr ya da getiri yazmaz.
export type CardInfo = {en: boolean; name: string; wallet: string; balance: number; discount: number}

// https://kaistrade.com/kais karekodu (sabit adres olduğu için hazır tutulur).
const QR = ['1111111001111100001111111','1000001000010111101000001','1011101011111001101011101','1011101010100111001011101','1011101011001000101011101','1000001011000101001000001','1111111010101010101111111','0000000011000011100000000','1011111001000111001111100','1100100011110100100100010','1011111011110111101111011','1000010101000011011010001','1100011111111111011010111','1110010110101100100101010','1010011111000011000111011','1000110100111010011110001','1001001110000101111110100','0000000011110100100011000','1111111000000110101010111','1000001011001010100011000','1011101011011111111110100','1011101011010101011011111','1011101011100100010001101','1000001000101010101111001','1111111011001110010111111']

export async function cardBlob({en, name, wallet, balance, discount}: CardInfo): Promise<Blob> {
  const W = 1080, H = 1350, X = 84, STUB = 990
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')!
  const green = '#2ee6a0', ink = '#06110d', sans = 'Inter, system-ui, -apple-system, sans-serif'
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 600, max = W - 2 * X, align: CanvasTextAlign = 'left') => {
    g.font = `${weight} ${size}px ${sans}`; g.fillStyle = color; g.textAlign = align; g.fillText(value, x, y, max)
  }
  g.fillStyle = '#050807'; g.fillRect(0, 0, W, H)
  // Grafik ızgarası.
  g.strokeStyle = 'rgba(46,230,160,.07)'; g.lineWidth = 1
  for (let x = 0; x <= W; x += 90) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, STUB); g.stroke() }
  for (let y = 0; y < STUB; y += 90) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke() }

  // Logo.
  g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 6
  g.strokeStyle = green; g.beginPath(); g.arc(X + 30, 108, 29, 0, Math.PI * 2); g.stroke()
  g.strokeStyle = '#fff'; g.beginPath()
  for (const [i, [x, y]] of [[-18, 0], [-9, 0], [-3, -13], [5, 13], [10, 0], [18, 0]].entries()) i ? g.lineTo(X + 30 + x, 108 + y) : g.moveTo(X + 30 + x, 108 + y)
  g.stroke()
  text('kais', X + 78, 123, 44, '#fff', 700)
  text('trade', X + 78 + g.measureText('kais').width, 123, 44, green, 700)
  text(`#${wallet.slice(0, 4).toUpperCase()}`, W - X, 120, 30, '#6f817a', 600, 200, 'right')

  text(en ? 'KAIS MEMBER' : 'KAIS ÜYESİ', X, 260, 30, green, 700)
  text(name || `${wallet.slice(0, 4)}…${wallet.slice(-4)}`, X, 355, 84, '#fff', 800)

  // Üyenin nabzı: adresin harflerinden üretilen çizgi.
  let seed = [...wallet].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)
  const next = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296
  const points: [number, number][] = [[-20, 610], [150, 610]]
  // Kalp atışı gibi: küçük dalgaların arasında birkaç büyük vuruş.
  let x = 160
  while (x < 870) {
    const big = next() > .55, height = big ? 110 + next() * 80 : 18 + next() * 45, step = big ? 30 : 20
    points.push([x, 610], [x + step, 610 - height], [x + step * 2.2, 610 + height * (.3 + next() * .4)], [x + step * 3, 610])
    x += step * 3 + 14 + next() * 50
  }
  points.push([1000, 610])
  const trace = () => { g.beginPath(); points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke() }
  g.strokeStyle = green; g.shadowColor = green
  g.lineWidth = 12; g.shadowBlur = 45; trace()
  g.lineWidth = 6; g.shadowBlur = 0; trace()
  g.fillStyle = '#fff'; g.shadowBlur = 30; g.beginPath(); g.arc(1000, 610, 13, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0

  text(Math.floor(balance).toLocaleString(en ? 'en-US' : 'tr-TR'), X, 870, 150, '#fff', 800)
  text(en ? 'KAIS  ·  verified wallet' : 'KAIS  ·  doğrulanmış cüzdan', X, 930, 34, '#8fa39b', 500)

  // Yeşil indirim bileti: yırtma çizgisi ve yan çentikler.
  g.fillStyle = green; g.fillRect(0, STUB, W, H - STUB)
  g.fillStyle = '#050807'
  for (const x of [0, W]) { g.beginPath(); g.arc(x, STUB, 34, 0, Math.PI * 2); g.fill() }
  g.strokeStyle = '#050807'; g.lineWidth = 6; g.setLineDash([4, 22]); g.beginPath(); g.moveTo(60, STUB); g.lineTo(W - 60, STUB); g.stroke(); g.setLineDash([])
  text(en ? `${discount}%` : `%${discount}`, X, 1180, 150, ink, 900, 420)
  text(en ? 'subscription discount' : 'abonelik indirimi', X, 1240, 36, ink, 700, 600)
  text(new Date().toLocaleDateString(en ? 'en-GB' : 'tr-TR', {day: 'numeric', month: 'long', year: 'numeric'}), X, 1290, 28, '#14503a', 600, 600)

  const box = 244, left = W - X - box, top = 1048, cell = 208 / QR.length
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(left, top, box, box, 18); g.fill()
  g.fillStyle = ink
  QR.forEach((row, r) => [...row].forEach((bit, c) => { if (bit === '1') g.fillRect(left + 18 + c * cell, top + 18 + r * cell, cell + .5, cell + .5) }))
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('card')), 'image/png'))
}
