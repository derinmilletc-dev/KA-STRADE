import {useEffect, useState} from 'react'
import {Newspaper, Share2} from 'lucide-react'
import {currentLang} from './i18n'
import {buildMarketCard, fetchMarketCard, shareMarketCard, type MarketCardData} from './market-card'
import './market-card.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr

/** Günlük piyasa kartı: BTC, ETH, günün yükseleni/düşeni. Tek dokunuşla resim olarak paylaşılır. */
export default function MarketCard() {
  const [data, setData] = useState<MarketCardData | 'denied' | null | 'loading'>('loading')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchMarketCard(controller.signal).then(result => { if (!controller.signal.aborted) setData(result) })
    load()
    const timer = window.setInterval(load, 180_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  if (data === 'denied') return null
  const model = data && data !== 'loading' ? buildMarketCard(data, currentLang() === 'en' ? 'en' : 'tr') : null
  const share = async () => {
    if (!model) return
    setState('busy')
    const result = await shareMarketCard(model)
    setState(result === 'failed' ? 'failed' : result === 'cancelled' ? 'idle' : 'done')
    if (result !== 'failed') window.setTimeout(() => setState('idle'), 3000)
  }
  return <section className="marketCard" aria-label={L('Günlük piyasa kartı', 'Daily market card')}>
    <header>
      <span className="mkIcon"><Newspaper aria-hidden="true"/></span>
      <div><strong>{L('Bugün piyasa', 'Market today')}</strong><small>{L('Son 24 saat · resim olarak paylaşabilirsin', 'Last 24 hours · share it as an image')}</small></div>
    </header>
    {data === 'loading' && <p className="mkEmpty">{L('Yükleniyor…', 'Loading…')}</p>}
    {data === null && <p className="mkEmpty">{L('Piyasa verisi şu an alınamadı.', 'Market data is unavailable right now.')}</p>}
    {model && <>
      <ul className="mkRows">
        {model.rows.map(row => <li key={row.label} data-tone={row.tone}>
          <small>{row.label}</small><b>{row.name}</b><em>{row.change}</em><span>{row.price}</span>
        </li>)}
      </ul>
      <p className="mkMood">{model.mood}</p>
      <button type="button" className="mkShare" disabled={state === 'busy'} onClick={() => void share()}><Share2 aria-hidden="true"/>{state === 'busy' ? L('Hazırlanıyor…', 'Preparing…') : L('Kart olarak paylaş', 'Share as a card')}</button>
      {state === 'done' && <p className="mkNote" role="status">{L('Kart hazır.', 'Card ready.')}</p>}
      {state === 'failed' && <p className="mkNote" data-tone="error" role="status">{L('Kart hazırlanamadı.', 'Could not make the card.')}</p>}
      <p className="mkFoot">{L('Yalnız bilgi amaçlıdır. Yatırım tavsiyesi değildir.', 'For information only. Not investment advice.')}</p>
    </>}
  </section>
}
