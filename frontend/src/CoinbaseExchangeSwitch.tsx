import './coinbase-switch.css'
import {isGuest, requireLogin} from '../../guest-mode'

export type Exchange = 'binance' | 'coinbase' | 'wallet'

const OPTIONS: {id: Exchange; name: string; note: string}[] = [
  {id: 'binance', name: 'Binance', note: 'USDT-M Futures'},
  {id: 'coinbase', name: 'Coinbase', note: 'Futures · manuel'},
  {id: 'wallet', name: 'Cüzdan', note: 'Hyperliquid'},
]

/** Borsa seçici: aynı ekranlar, hangi borsanın arka planda çalışacağını seçer. Master Trade sekme çubuğuyla aynı görünüm. */
export default function CoinbaseExchangeSwitch({value, onChange, compact = false, coinbase = true, wallet = false}: {value: Exchange; onChange: (next: Exchange) => void; compact?: boolean; coinbase?: boolean; wallet?: boolean}) {
  const shown = OPTIONS.filter(option => option.id === 'binance' || (option.id === 'coinbase' ? coinbase : wallet))
  // Dar satırda (Manuel/Otomatik'in yanında) ikinci bir düğme şeridi karışıyordu: tek açılır seçim.
  if (compact && isGuest()) return <button type="button" className="exPick exPickGuest" aria-label="Borsa seçimi" onClick={requireLogin}><i aria-hidden="true"/><span>Binance</span></button>
  if (compact) return <label className="exPick">
    <i aria-hidden="true"/>
    <select aria-label="Borsa seçimi" value={value} onChange={event => onChange(event.target.value as Exchange)}>
      {shown.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  </label>
  return <div className="exSwitch" role="radiogroup" aria-label="Borsa seçimi">
    {shown.map(option => <button key={option.id} type="button" role="radio" aria-checked={value === option.id} data-exchange={option.id}
      onClick={() => onChange(option.id)}>
      <i aria-hidden="true"/>
      <span><b>{option.name}</b><small>{option.note}</small></span>
    </button>)}
  </div>
}
