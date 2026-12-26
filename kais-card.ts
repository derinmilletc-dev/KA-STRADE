// Paylaşılabilir "başarı kartı": tarayıcıda çizilir, sunucuya bir şey gönderilmez. Kâr ya da getiri yazmaz.
export type CardInfo = {en: boolean; name: string; wallet: string; minKais: number; discount: number}

export async function cardBlob({en, name, wallet, minKais, discount}: CardInfo): Promise<Blob> {
  const W = 1080, H = 1350
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')!
  const green = '#2ebd85', font = (size: number, weight = 600) => `${weight} ${size}px Inter, system-ui, -apple-system, sans-serif`
  const text = (value: string, y: number, size: number, color: string, weight = 600) => {
    g.font = font(size, weight); g.fillStyle = color; g.textAlign = 'center'; g.fillText(value, W / 2, y, W - 180)
  }
  g.fillStyle = '#07090d'; g.fillRect(0, 0, W, H)
  const glow = g.createRadialGradient(W / 2, 180, 20, W / 2, 180, 760)
  glow.addColorStop(0, 'rgba(46,189,133,.28)'); glow.addColorStop(1, 'rgba(46,189,133,0)')
  g.fillStyle = glow; g.fillRect(0, 0, W, H)
  g.strokeStyle = 'rgba(46,189,133,.55)'; g.lineWidth = 3; g.strokeRect(48, 48, W - 96, H - 96)
  g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = 1; g.strokeRect(68, 68, W - 136, H - 136)
  // Logo: yeşil halka ve beyaz nabız çizgisi.
  g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round'
  g.strokeStyle = green; g.beginPath(); g.arc(W / 2, 220, 68, 0, Math.PI * 2); g.stroke()
  g.strokeStyle = '#fff'; g.beginPath()
  for (const [i, [x, y]] of [[-42, 0], [-20, 0], [-6, -30], [10, 30], [23, 0], [42, 0]].entries()) i ? g.lineTo(W / 2 + x, 220 + y) : g.moveTo(W / 2 + x, 220 + y)
  g.stroke()
  g.font = font(46, 700); g.textAlign = 'left'
  const left = W / 2 - g.measureText('kaistrade').width / 2
  g.fillStyle = '#fff'; g.fillText('kais', left, 360)
  g.fillStyle = green; g.fillText('trade', left + g.measureText('kais').width, 360)

  text(en ? 'CERTIFICATE OF ACHIEVEMENT' : 'BAŞARI KARTI', 500, 34, '#8b98a8')
  text(en ? 'KAIS Holder' : 'KAIS Üyesi', 610, 92, '#fff', 800)
  g.fillStyle = green; g.fillRect(W / 2 - 60, 655, 120, 5)
  text(name || `${wallet.slice(0, 4)}…${wallet.slice(-4)}`, 770, 60, '#e8edf3', 700)
  text(en ? `holds ${minKais.toLocaleString('en-US')}+ KAIS` : `${minKais.toLocaleString('tr-TR')}+ KAIS tutuyor`, 835, 32, '#8b98a8', 500)
  text(en ? `${discount}%` : `%${discount}`, 1030, 150, green, 800)
  text(en ? 'subscription discount' : 'abonelik indirimi', 1095, 36, '#e8edf3')
  text(new Date().toLocaleDateString(en ? 'en-GB' : 'tr-TR', {day: 'numeric', month: 'long', year: 'numeric'}), 1200, 30, '#8b98a8', 500)
  text('kaistrade.com', 1245, 28, '#5d6979', 500)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('card')), 'image/png'))
}
