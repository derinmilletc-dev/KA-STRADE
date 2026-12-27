import {useEffect, useRef, useState} from 'react'
import {CandlestickSeries, ColorType, createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp} from 'lightweight-charts'
import {currentLang} from './i18n'
import {API_BASE} from './api'
import {fetchPublicMarketData} from './master-trade-request'
import * as va from './wallet-account'
import WalletPicker from './WalletPicker'
import {endWalletConnect} from './wallet-connect'
import './wallet-trade.css'

const FRAMES = ['15m', '1h', '4h', '1d']
const FIRST = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT']
const AMOUNTS = [50, 100, 500, 1000]
type Candle = {time: number; open: number; high: number; low: number; close: number}
const num = (text: string) => { const n = Number(text.replace(',', '.')); return text.trim() && Number.isFinite(n) ? n : null }
const pair = (symbol: string) => symbol.replace(/USDT$/, '/USDT')

/** Sanal Hesap: gerçek piyasa fiyatlarıyla, sanal parayla işlem. Cüzdan yalnız isteğe bağlı bir bağlantıdır. */
export default function WalletTrade() {
  const en = currentLang() === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const fmt = (n: number, digits = 2) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: digits})
  const px = (n: number) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumSignificantDigits: 6})
  const signed = (n: number) => `${n >= 0 ? '+' : '−'}$${fmt(Math.abs(n))}`

  const [list, setList] = useState<string[]>(FIRST)
  const [symbol, setSymbol] = useState('BTCUSDT')
  const [frame, setFrame] = useState('15m')
  const [account, setAccount] = useState<va.Account | null>(null)
  const [price, setPrice] = useState(0)
  const [state, setState] = useState<'ok' | 'missing' | 'offline'>('ok')
  const [linked, setLinked] = useState(va.linkedWallet)
  const [picking, setPicking] = useState(false)
  const [margin, setMargin] = useState('100')
  const [leverage, setLeverage] = useState(3)
  const [stop, setStop] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [all, setAll] = useState(false)
  const [message, setMessage] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)
  const wanted = useRef(symbol)
  wanted.current = symbol
  const version = useRef(0)   // işlemden önce istenen eski yanıt, yeni durumun üstüne yazılmasın

  useEffect(() => { va.startPractice() }, [])
  useEffect(() => { const update = () => setLinked(va.linkedWallet()); window.addEventListener(va.WALLET_EVENT, update); return () => window.removeEventListener(va.WALLET_EVENT, update) }, [])
  useEffect(() => { va.symbols().then(names => setList([...FIRST.filter(item => names.includes(item)), ...names.filter(item => !FIRST.includes(item))])).catch(() => undefined) }, [])
  const refresh = () => {
    const asked = symbol, mine = version.current
    va.account(asked).then(value => {
      if (mine !== version.current) return
      setAccount(value); setState('ok')
      if (wanted.current === asked) setPrice(value.price ?? 0)
    }).catch(error => setState(error instanceof va.VirtualError && error.status === 404 ? 'missing' : 'offline'))
  }
  useEffect(() => { setPrice(0); refresh(); const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh() }, 4000); return () => window.clearInterval(timer) }, [symbol])

  // Grafik
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<IPriceLine[]>([])
  useEffect(() => {
    if (!box.current) return
    chart.current = createChart(box.current, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: 'transparent'}, textColor: '#748496', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {color: 'rgba(255,255,255,.04)'}, horzLines: {color: 'rgba(255,255,255,.04)'}},
      rightPriceScale: {borderVisible: false}, timeScale: {borderVisible: false, timeVisible: true},
    })
    series.current = chart.current.addSeries(CandlestickSeries, {upColor: '#2ebd85', downColor: '#f6465d', borderVisible: false, wickUpColor: '#2ebd85', wickDownColor: '#f6465d'})
    return () => { chart.current?.remove(); chart.current = null; series.current = null; lines.current = [] }
  }, [])
  useEffect(() => {
    let live = true, first = true
    series.current?.setData([])
    const load = () => fetchPublicMarketData(`${API_BASE}/klines/${symbol}?interval=${frame}&limit=200`, {}, 20000).then(response => response.json()).then((rows: Candle[]) => {
      if (!live || !series.current || !Array.isArray(rows)) return
      const last = rows.length ? rows[rows.length - 1].close : 1
      const digits = last >= 1000 ? 1 : last >= 1 ? 3 : 6
      series.current.applyOptions({priceFormat: {type: 'price', precision: digits, minMove: 10 ** -digits}})
      series.current.setData(rows.map(row => ({time: row.time as UTCTimestamp, open: row.open, high: row.high, low: row.low, close: row.close})))
      if (first) { chart.current?.timeScale().fitContent(); first = false }
    }).catch(() => undefined)
    load()
    const timer = window.setInterval(load, 15000)
    return () => { live = false; window.clearInterval(timer) }
  }, [symbol, frame])
  // MT5'teki gibi giriş, stop, hedef ve tasfiye çizgileri
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    const add = (value: number, color: string, title: string) => target.createPriceLine({price: value, color, title, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true})
    lines.current = (account?.positions.filter(p => p.symbol === symbol) ?? []).flatMap(p => [
      add(p.entry, '#8ab4f8', p.side === 'long' ? L('Al', 'Buy') : L('Sat', 'Sell')),
      ...(p.stop !== null ? [add(p.stop, '#f6465d', 'Stop')] : []),
      ...(p.target !== null ? [add(p.target, '#2ebd85', L('Hedef', 'Target'))] : []),
      ...(p.leverage > 1 ? [add(p.liquidation, '#e7c25a', L('Tasfiye', 'Liquidation'))] : []),
    ])
  }, [account, symbol])

  const run = async (action: () => Promise<va.Account>, done: string) => {
    setBusy(true); setMessage(null); setSure(false); version.current++
    try { setAccount(await action()); setMessage({tone: 'ok', text: done}) }
    catch (error) {
      const known = error instanceof va.VirtualError && error.message && !en ? error.message : ''
      setMessage({tone: 'bad', text: known || L('İşlem yapılamadı. Tekrar dene.', 'The action failed. Please try again.')})
    } finally { setBusy(false); version.current++; refresh() }
  }
  const press = (side: 'long' | 'short') => {
    const amount = num(margin) ?? 0, low = num(stop), high = num(target), up = side === 'long' ? 1 : -1
    const problem = !(amount > 0) ? L('Tutar yaz.', 'Enter an amount.')
      : amount * leverage < (account?.rules.min_size ?? 10) ? L('İşlem büyüklüğü en az $10 olmalı.', 'Position size must be at least $10.')
      : !(price > 0) ? L('Fiyat henüz gelmedi.', 'The price has not loaded yet.')
      : account && amount * (1 + leverage * account.rules.fee_rate) > account.available ? L('Sanal bakiye yetmiyor. Tutarı küçült.', 'Not enough virtual balance. Lower the amount.')
      : low !== null && (price - low) * up <= 0 ? (side === 'long' ? L('Al işleminde stop fiyatın altında olmalı.', 'For a buy, the stop must be below the price.') : L('Sat işleminde stop fiyatın üstünde olmalı.', 'For a sell, the stop must be above the price.'))
      : high !== null && (high - price) * up <= 0 ? (side === 'long' ? L('Al işleminde hedef fiyatın üstünde olmalı.', 'For a buy, the target must be above the price.') : L('Sat işleminde hedef fiyatın altında olmalı.', 'For a sell, the target must be below the price.'))
      : ''
    if (problem) { setMessage({tone: 'bad', text: problem}); return }
    void run(async () => { const value = await va.open({symbol, side, margin: amount, leverage, stop: low, target: high}); setStop(''); setTarget(''); return value },
      `${pair(symbol)} · ${side === 'long' ? L('Al işlemi açıldı.', 'Buy opened.') : L('Sat işlemi açıldı.', 'Sell opened.')}`)
  }
  const leave = () => { if (linked?.wc !== undefined) endWalletConnect(); va.linkWallet(null) }
  const reason = {manual: L('Elle', 'Manual'), stop: 'Stop', target: L('Hedef', 'Target'), liquidation: L('Tasfiye', 'Liquidation')}
  const history = account?.history ?? []

  return <section className="wt" data-i18n-skip>
    <p className="wtTest"><b>{L('Sanal Hesap', 'Virtual account')}</b> {L('Fiyatlar gerçek, para sanal. Gerçek para kullanılmaz.', 'Real prices, virtual money. No real money is used.')}</p>
    {state === 'missing' && <p className="wtTest" role="status">{L('Sanal hesap hazırlanıyor. Biraz sonra tekrar dene.', 'The virtual account is being set up. Please try again shortly.')}</p>}
    {state === 'offline' && <p className="wtTest" role="status">{L('Bağlantı kurulamadı, yeniden deneniyor…', 'Could not connect, retrying…')}</p>}

    <dl className="wtStats wtBox">
      <div><dt>{L('Bakiye', 'Balance')}</dt><dd>{account ? `$${fmt(account.balance)}` : '—'}</dd></div>
      <div><dt>{L('Kullanılabilir', 'Available')}</dt><dd>{account ? `$${fmt(account.available)}` : '—'}</dd></div>
      <div><dt>{L('Açık K/Z', 'Open P/L')}</dt><dd data-tone={!account || !account.open_pnl ? undefined : account.open_pnl > 0 ? 'up' : 'down'}>{account ? signed(account.open_pnl) : '—'}</dd></div>
    </dl>

    <div className="wtMain">
      <div className="wtBox wtChartBox">
        <div className="wtTop">
          <select value={symbol} aria-label="Coin" onChange={event => { setSymbol(event.target.value); setStop(''); setTarget(''); setMessage(null) }}>
            {list.map(item => <option key={item} value={item}>{pair(item)}</option>)}
          </select>
          <b>{price ? px(price) : '—'}</b>
        </div>
        <div className="wtFrames" role="group" aria-label={L('Zaman dilimi', 'Timeframe')}>{FRAMES.map(value => <button type="button" key={value} aria-pressed={frame === value} onClick={() => setFrame(value)}>{value}</button>)}</div>
        <div className="wtChart" ref={box}/>
      </div>

      <div className="wtBox wtTicket">
        <label><span>{L('Tutar ($)', 'Amount ($)')}</span><input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value)}/></label>
        <div className="wtFrames wtAmounts" role="group" aria-label={L('Hazır tutarlar', 'Quick amounts')}>{AMOUNTS.map(value => <button type="button" key={value} aria-pressed={num(margin) === value} onClick={() => setMargin(String(value))}>${fmt(value)}</button>)}</div>
        <label><span>{L('Kaldıraç', 'Leverage')}: {leverage}x {(num(margin) ?? 0) > 0 && <em>{L('Büyüklük', 'Size')}: ${fmt((num(margin) ?? 0) * leverage)}</em>}</span><input type="range" min={1} max={account?.rules.max_leverage ?? 10} value={leverage} onChange={event => setLeverage(Number(event.target.value))}/></label>
        <div className="wtTwo">
          <label><span>Stop</span><input inputMode="decimal" value={stop} placeholder={L('isteğe bağlı', 'optional')} onChange={event => setStop(event.target.value)}/></label>
          <label><span>{L('Hedef', 'Target')}</span><input inputMode="decimal" value={target} placeholder={L('isteğe bağlı', 'optional')} onChange={event => setTarget(event.target.value)}/></label>
        </div>
        <div className="wtTwo">
          <button type="button" className="wtBuy" disabled={busy || !account} onClick={() => press('long')}>{L('Al', 'Buy')}</button>
          <button type="button" className="wtSell" disabled={busy || !account} onClick={() => press('short')}>{L('Sat', 'Sell')}</button>
        </div>
        {message && <p className={`wtNote ${message.tone}`} role="status">{message.text}</p>}
        <p className="wtRow">{linked
          ? <><span>{linked.name} · {linked.address.slice(0, 6)}…{linked.address.slice(-4)}</span><button type="button" className="wtLink" onClick={leave}>{L('Cüzdanı çıkar', 'Remove wallet')}</button></>
          : <><span>{L('Cüzdan bağlı değil', 'No wallet connected')}</span><button type="button" className="wtLink" onClick={() => setPicking(true)}>{L('Cüzdan bağla', 'Connect wallet')}</button></>}</p>
      </div>
    </div>

    {account && account.positions.length > 0 && <div className="wtBox wtList">
      <h2>{L('Açık işlemler', 'Open trades')}</h2>
      {account.positions.map(p => <div className="wtItem" key={p.id}>
        <span><b>{pair(p.symbol)} · {p.side === 'long' ? L('Al', 'Buy') : L('Sat', 'Sell')} {p.leverage}x</b><small>${fmt(p.margin)} · {L('giriş', 'entry')} {px(p.entry)}{p.stop !== null && ` · stop ${px(p.stop)}`}{p.target !== null && ` · ${L('hedef', 'target')} ${px(p.target)}`}</small></span>
        <em data-down={p.pnl < 0 || undefined}>{signed(p.pnl)}</em>
        <button type="button" disabled={busy} onClick={() => void run(() => va.close(p.id), L('İşlem kapatıldı.', 'Position closed.'))}>{L('Kapat', 'Close')}</button>
      </div>)}
    </div>}

    {account && <div className="wtBox wtList">
      <h2>{L('Geçmiş', 'History')}</h2>
      {history.length === 0 ? <p>{L('Henüz kapanan işlem yok.', 'No closed trades yet.')}</p> : <>
        <dl className="wtStats">
          <div><dt>{L('İşlem', 'Trades')}</dt><dd>{account.stats.closed}</dd></div>
          <div><dt>{L('Kazanma', 'Win rate')}</dt><dd>%{fmt(account.stats.win_rate, 0)}</dd></div>
          <div><dt>{L('Net sonuç', 'Net result')}</dt><dd data-tone={account.stats.net >= 0 ? 'up' : 'down'}>{signed(account.stats.net)}</dd></div>
        </dl>
        {history.slice(0, all ? history.length : 8).map(t => <div className="wtItem wtDone" key={t.id}>
          <span><b>{pair(t.symbol)} · {t.side === 'long' ? L('Al', 'Buy') : L('Sat', 'Sell')} {t.leverage}x</b><small>{new Date(t.closed_at).toLocaleString(en ? 'en-US' : 'tr-TR', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})} · {reason[t.reason]} · {px(t.entry)} → {px(t.exit)}</small></span>
          <em data-down={t.pnl < 0 || undefined}>{signed(t.pnl)}</em>
        </div>)}
        {history.length > 8 && <button type="button" className="wtLink" onClick={() => setAll(!all)}>{all ? L('Daha az göster', 'Show less') : L('Tümünü göster', 'Show all')}</button>}
      </>}
      <button type="button" className="wtLink" disabled={busy} onClick={() => { if (!sure) { setSure(true); return } void run(() => va.reset(), L('Hesap $10.000 ile yeniden başladı.', 'The account restarted with $10,000.')) }}>
        {sure ? L('Emin misin? Tüm işlemler silinir. Onayla', 'Are you sure? All trades are deleted. Confirm') : L('Sanal hesabı sıfırla', 'Reset virtual account')}</button>
    </div>}
    {picking && <WalletPicker onClose={() => setPicking(false)}/>}
  </section>
}
