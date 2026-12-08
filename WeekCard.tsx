import {useEffect, useState, type CSSProperties} from 'react'
import {CalendarRange, Share2} from 'lucide-react'
import {currentLang} from './i18n'
import {digestSymbols} from './morning-digest'
import {buildWeekCard, fetchWeekCard, shareWeekCard, type WeekCoin} from './week-card'
import './week-card.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr

/** Haftalık kart: takip listendeki coinlerin son 7 günü, en iyiden en zayıfa. Resim olarak paylaşılır. */
export default function WeekCard({favorites, signedIn}: {favorites: string[]; signedIn: boolean}) {
  const wanted = digestSymbols(favorites)
  const key = wanted.join(',')
  const [coins, setCoins] = useState<WeekCoin[] | 'denied' | null | 'loading'>('loading')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  useEffect(() => {
    if (!signedIn || !key) return
    const controller = new AbortController()
    setCoins('loading')
    void fetchWeekCard(key.split(','), controller.signal).then(result => { if (!controller.signal.aborted) setCoins(result) })
    return () => controller.abort()
  }, [key, signedIn])
  if (!signedIn || coins === 'denied') return null
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const model = Array.isArray(coins) && coins.length ? buildWeekCard(coins, lang) : null
  const share = async () => {
    if (!model) return
    setState('busy')
    const result = await shareWeekCard(model)
    setState(result === 'failed' ? 'failed' : result === 'cancelled' ? 'idle' : 'done')
    if (result !== 'failed') window.setTimeout(() => setState('idle'), 3000)
  }
  return <section className="weekCard" aria-label={L('Haftalık kart', 'Weekly card')}>
    <header>
      <span className="wkIcon"><CalendarRange aria-hidden="true"/></span>
      <div><strong>{L('Haftam', 'My week')}</strong><small>{L('Takip listenin son 7 günü · resim olarak paylaşabilirsin', 'Your watchlist over the last 7 days · share it as an image')}</small></div>
    </header>
    {!key && <p className="wkEmpty">{L('Takip listen boş. Bir coini yıldızlayınca haftası burada görünür.', 'Your watchlist is empty. Star a coin and its week shows up here.')}</p>}
    {key && coins === 'loading' && <p className="wkEmpty">{L('Yükleniyor…', 'Loading…')}</p>}
    {key && coins === null && <p className="wkEmpty">{L('Haftalık veri şu an alınamadı.', 'Weekly data is unavailable right now.')}</p>}
    {model && <>
      <ul className="wkRows">
        {model.rows.map(row => <li key={row.name} data-tone={row.tone} style={{'--share': row.share.toFixed(2)} as CSSProperties}>
          <b>{row.name}</b><span>{row.price}</span><em>{row.change}</em><i aria-hidden="true"/>
        </li>)}
      </ul>
      <p className="wkMood">{model.mood}</p>
      <button type="button" className="wkShare" disabled={state === 'busy'} onClick={() => void share()}><Share2 aria-hidden="true"/>{state === 'busy' ? L('Hazırlanıyor…', 'Preparing…') : L('Kart olarak paylaş', 'Share as a card')}</button>
      {state === 'done' && <p className="wkNote" role="status">{L('Kart hazır.', 'Card ready.')}</p>}
      {state === 'failed' && <p className="wkNote" data-tone="error" role="status">{L('Kart hazırlanamadı.', 'Could not make the card.')}</p>}
      <p className="wkFoot">{L('Yalnız bilgi amaçlıdır. Yatırım tavsiyesi değildir.', 'For information only. Not investment advice.')}</p>
    </>}
  </section>
}
