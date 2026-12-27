// Premium (sunucu) sesi. Sunucuda anahtar yoksa ya da herhangi bir şey ters giderse false döner; çağıran cihaz sesine geçer.
import {API_BASE} from './api'

let context: AudioContext | null = null
let source: AudioBufferSourceNode | null = null
let request: AbortController | null = null
let generation = 0
let offUntil = 0

/** Kullanıcı dokunuşu sırasında çağrılır: iPhone Safari sesi yalnız böyle açar. */
export function unlockPremiumVoice() {
  try {
    const Ctx = window.AudioContext || (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext
    if (!Ctx) return
    context ??= new Ctx()
    void context.resume().catch(() => undefined)
  } catch { /* cihaz sesi kullanılır */ }
}

export function stopPremiumVoice() {
  generation += 1
  request?.abort(); request = null
  const current = source; source = null
  if (current) { current.onended = null; try { current.stop() } catch { /* zaten durmuş */ } }
}

export async function playPremiumVoice(text: string, language: string, rate: number, onStart: () => void, onEnd: () => void): Promise<boolean> {
  stopPremiumVoice()
  const own = generation
  const audio = context
  if (!audio || Date.now() < offUntil) return false
  const controller = new AbortController()
  request = controller
  const timer = window.setTimeout(() => controller.abort(), 6000)
  try {
    const response = await fetch(`${API_BASE}/assistant/speech`, {
      method: 'POST', signal: controller.signal, headers: {'Content-Type': 'application/json'},
      // Cihaz sesinde "Normal" 1.15; premium seste karşılığı %0.
      body: JSON.stringify({text, language, rate: Math.max(-35, Math.min(35, Math.round((rate - 1.15) * 100)))}),
    })
    if (!response.ok) {
      offUntil = Date.now() + 5 * 60_000  // kapalı ya da kota dolu: bir süre yeniden deneme
      return false
    }
    const buffer = await audio.decodeAudioData(await response.arrayBuffer())
    if (audio.state !== 'running') await Promise.race([audio.resume(), new Promise(resolve => window.setTimeout(resolve, 500))])
    if (own !== generation || audio.state !== 'running') return false
    const node = audio.createBufferSource()
    node.buffer = buffer
    node.connect(audio.destination)
    node.onended = () => { if (own === generation) { source = null; onEnd() } }
    source = node
    node.start()
    onStart()
    return true
  } catch { return false } finally { window.clearTimeout(timer) }
}
