import './coinbase-switch.css'

export type Exchange = 'binance' | 'coinbase' | 'wallet'

const OPTIONS: {id: Exchange; name: string; note: string}[] = [
  {id: 'binance', name: 'Binance', note: 'USDT-M Futures'},
  {id: 'coinbase', name: 'Coinbase', note: 'Futures · manuel'},
  {id: 'wallet', name: 'Cüzdan', note: 'Hyperliquid'},
]

/** Borsa seçici: aynı ekranlar, hangi borsanın arka planda çalışacağını seçer. Master Trade sekme çubuğuyla aynı görünüm. */
export default function CoinbaseExchangeSwitch({value, onChange, compact = false, coinbase = true, wallet = false}: {value: Exchange; onChange: (next: Exchange) => void; compact?: boolean; coinbase?: boolean; wallet?: boolean}) {
  return <div className={compact ? 'exSwitch exSwitchCompact' : 'exSwitch'} role="radiogroup" aria-label="Borsa seçimi">
    {OPTIONS.filter(option => option.id === 'binance' || (option.id === 'coinbase' ? coinbase : wallet)).map(option => <button key={option.id} type="button" role="radio" aria-checked={value === option.id} data-exchange={option.id}
      onClick={() => onChange(option.id)}>
      <i aria-hidden="true"/>
      <span><b>{option.name}</b>{!compact && <small>{option.note}</small>}</span>
    </button>)}
  </div>
}
