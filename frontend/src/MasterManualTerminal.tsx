import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {CandlestickSeries, ColorType, createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {ChevronDown, Search, X} from 'lucide-react'
import {API_BASE} from './api'
import {fetchWithTimeout} from '../../master-trade-request'
import {useLiveCandles} from '../../useLiveCandles'
import {STOP_CHOICES, TARGET_CHOICES, buildDraft, checkTicket, conflictNote, formatPx, formatUsd, lossAtStop, readPositions, type OpenPosition, type Side} from './master-manual-math'
import './master-manual-terminal.css'

// Master > Canlı İşlem > Manuel: tek ekranda coin listesi, grafik, Al/Sat ve açık pozisyonlar.
// Bu bileşen emir göndermez; emri ve kapatmayı üst bileşen (LiveTradingPanel) sunucuya iletir, sunucu kuralları aynen geçerlidir.

export type CoinRow = {symbol: string; display: string; price: number; change: number; volume: number}
export type ManualOrder = {
  symbol: string; direction: Side; order_type: 'MARKET'; margin_usdt: number; leverage: number; limit_price: null
  stop_loss: number | null; no_stop?: true; tp1: number; tp2: number; tp3: number; tp_split: '60-20-20'; limit_expiry_minutes: null; intent_id: string
}
type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}
type Props = {
  rows: CoinRow[]; initialSymbol: string; livePrice: (symbol: string) => number | null
  positions: Array<Record<string, unknown>>; available: number | null
  ready: boolean; blocker: string; autoRunning: boolean
  oneClick: boolean; onOneClick: (value: boolean) => Promise<void>
  // confirmed=true: kullanıcı az önce onay kutusunda onayladı. false: "tek tıkla" ayarına güvenilir (sunucu ayarı doğrular).
  onOrder: (order: ManualOrder, confirmed: boolean) => Promise<void>
  onClose: (symbol: string, side: Side, confirmed: boolean) => Promise<void>
}

const INTERVALS = ['1m', '5m', '15m', '1h', '4h'] as const
const MARGINS = [10, 25, 50, 100]
const LEVERAGES = [1, 3, 5, 10, 20]
const parse = (rows: unknown): Candle[] => (Array.isArray(rows) ? rows : []).map(row => {
  const item = row as Record<string, unknown>
  return {time: Number(item.time), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close), volume: Number(item.volume ?? 0)}
}).filter(candle => [candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite))
const errorText = (error: unknown) => error instanceof Error && error.message ? error.message : 'İşlem tamamlanamadı. Tekrar dene.'

type Ask = {kind: 'order'; side: Side} | {kind: 'close'; position: OpenPosition}

export default function MasterManualTerminal({rows, initialSymbol, livePrice, positions, available, ready, blocker, autoRunning, oneClick, onOneClick, onOrder, onClose}: Props) {
  const [symbol, setSymbol] = useState(initialSymbol || 'BTCUSDT')
  const [interval, setIntervalValue] = useState<(typeof INTERVALS)[number]>('15m')
  const [margin, setMargin] = useState('25')
  const [leverage, setLeverage] = useState('5')
  const [stopPct, setStopPct] = useState<number>(0)
  const [targetSet, setTargetSet] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [ask, setAsk] = useState<Ask | null>(null)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)
  const [base, setBase] = useState<{key: string; candles: Candle[]; error: boolean} | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<IPriceLine[]>([])
  const key = `${symbol}|${interval}`

  const open = useMemo(() => readPositions(positions), [positions])
  const mine = open.filter(item => item.symbol === symbol)
  const row = rows.find(item => item.symbol === symbol)
  const marginValue = Number(margin)
  const leverageValue = Number(leverage)
  const check = checkTicket(marginValue, leverageValue, available)
  const conflict = conflictNote(symbol, open, autoRunning)
  const loss = lossAtStop(marginValue, leverageValue, stopPct)

  useEffect(() => { if (initialSymbol && rows.some(item => item.symbol === initialSymbol)) setSymbol(initialSymbol) }, [initialSymbol])  // eslint-disable-line react-hooks/exhaustive-deps

  // Geçmiş mumlar (REST) + canlı akan son mum.
  useEffect(() => {
    const controller = new AbortController()
    setBase(null)
    void fetchWithTimeout(`${API_BASE}/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=160`, {cache: 'no-store', signal: controller.signal}).then(async response => {
      if (!response.ok) throw new Error('klines')
      const candles = parse(await response.json())
      if (candles.length < 2) throw new Error('empty')
      if (!controller.signal.aborted) setBase({key, candles, error: false})
    }).catch(failure => { if (failure?.name !== 'AbortError' && !controller.signal.aborted) setBase({key, candles: [], error: true}) })
    return () => controller.abort()
  }, [symbol, interval])  // eslint-disable-line react-hooks/exhaustive-deps
  const live = useLiveCandles(symbol, interval, base && base.key === key ? base.candles : [])
  // Fiyat: canlı akan son mum; yoksa panelin canlı fiyatı; o da yoksa liste fiyatı.
  const lastClose = live.candles.length ? live.candles[live.candles.length - 1].close : NaN
  const price = Number.isFinite(lastClose) ? lastClose : livePrice(symbol) ?? (row && Number.isFinite(row.price) ? row.price : NaN)

  // Grafik bir kez kurulur; veri ve çizgiler aşağıda güncellenir.
  useEffect(() => {
    if (!box.current) return
    const instance = createChart(box.current, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: 'transparent'}, textColor: '#6b7280', fontSize: 11},
      grid: {vertLines: {color: 'rgba(120,120,120,.08)'}, horzLines: {color: 'rgba(120,120,120,.08)'}},
      rightPriceScale: {borderVisible: false}, timeScale: {borderVisible: false, timeVisible: true},
      crosshair: {horzLine: {labelVisible: true}, vertLine: {labelVisible: true}},
    })
    series.current = instance.addSeries(CandlestickSeries, {upColor: '#16a34a', downColor: '#dc2626', wickUpColor: '#16a34a', wickDownColor: '#dc2626', borderVisible: false})
    chart.current = instance
    return () => { instance.remove(); chart.current = null; series.current = null; lines.current = [] }
  }, [])
  useEffect(() => {
    if (!series.current || !live.candles.length) return
    series.current.setData(live.candles.map(item => ({time: item.time as never, open: item.open, high: item.high, low: item.low, close: item.close})))
  }, [live.candles])
  const firstFit = useRef('')
  useEffect(() => { if (base && base.key === key && base.candles.length && firstFit.current !== key) { firstFit.current = key; chart.current?.timeScale().fitContent() } }, [base, key])

  // Grafikte yalnız açık pozisyonun giriş çizgisi görünür; ekran sade kalır.
  const draftLong = buildDraft(price, 'LONG', stopPct, TARGET_CHOICES[targetSet])
  const draftShort = buildDraft(price, 'SHORT', stopPct, TARGET_CHOICES[targetSet])
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    lines.current = []
    const add = (value: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Dashed) => {
      if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return
      lines.current.push(target.createPriceLine({price: value, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title}))
    }
    mine.forEach(item => add(item.entry, item.side === 'LONG' ? '#16a34a' : '#dc2626', `${item.side === 'LONG' ? 'Long' : 'Short'} giriş`, LineStyle.Solid))
  }, [mine.map(item => item.planKey + item.entry).join(','), symbol])  // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase().replace('/', '')
    const list = q ? rows.filter(item => item.symbol.includes(q) || (item.display || '').toUpperCase().replace('/', '').includes(q)) : rows
    return list.slice(0, 60)
  }, [rows, query])

  const send = useCallback(async (side: Side, confirmed: boolean) => {
    const draft = side === 'LONG' ? draftLong : draftShort
    if (!draft) { setNote({tone: 'bad', text: 'Fiyat henüz gelmedi. Birkaç saniye sonra tekrar dene.'}); return }
    const order: ManualOrder = {
      symbol, direction: side, order_type: 'MARKET', margin_usdt: marginValue, leverage: leverageValue, limit_price: null,
      stop_loss: draft.stop, ...(draft.stop === null ? {no_stop: true as const} : {}),
      tp1: draft.targets[0], tp2: draft.targets[1], tp3: draft.targets[2], tp_split: '60-20-20', limit_expiry_minutes: null,
      intent_id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    }
    setBusy(true); setNote(null)
    try {
      await onOrder(order, confirmed)
      setNote({tone: 'ok', text: `${symbol.replace('USDT', '')} ${side === 'LONG' ? 'Long' : 'Short'} emri gönderildi.`})
    } catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [draftLong, draftShort, symbol, marginValue, leverageValue, onOrder])

  const closeOne = useCallback(async (item: OpenPosition, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try { await onClose(item.symbol, item.side, confirmed); setNote({tone: 'ok', text: `${item.symbol.replace('USDT', '')} kapatma emri gönderildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onClose])

  const press = (side: Side) => {
    if (busy) return
    if (!ready) return  // sebep ekranın üstündeki uyarıda yazıyor
    if (!check.ok) { setNote({tone: 'bad', text: check.reason}); return }
    // Tek tıkla açıksa ve çakışma yoksa doğrudan gider; ilk kez ya da çakışma varsa önce sorar.
    if (oneClick && !conflict) void send(side, false); else { setRemember(false); setAsk({kind: 'order', side}) }
  }
  const pressClose = (item: OpenPosition) => { if (busy) return; if (oneClick) void closeOne(item, false); else { setRemember(false); setAsk({kind: 'close', position: item}) } }
  const confirmAsk = async () => {
    const current = ask
    if (!current) return
    setAsk(null)
    if (remember && !oneClick) { try { await onOneClick(true) } catch (failure) { setNote({tone: 'bad', text: `Tek tıkla ayarı kaydedilemedi. ${errorText(failure)}`}) } }
    if (current.kind === 'order') await send(current.side, true); else await closeOne(current.position, true)
  }

  const sideWord = (side: Side) => side === 'LONG' ? 'Long' : 'Short'

  return <section className="mmt" aria-label="Manuel işlem">
    <header className="mmtBar">
      <button type="button" className="mmtCoin" aria-haspopup="listbox" aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}>
        <b>{symbol.replace('USDT', '')}<small>/USDT</small></b>
        <span className="mmtPrice">{formatPx(price)}</span>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toFixed(2)}%</em>}
        <ChevronDown aria-hidden="true"/>
      </button>
      <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
        {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
      </div>
    </header>

    {!ready && <p className="mmtWarn" role="status">{blocker || 'Canlı işlem şu an hazır değil.'}</p>}

    {pickerOpen && <div className="mmtPicker" role="listbox" aria-label="Coin seç">
      <label className="mmtSearch"><Search aria-hidden="true"/><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="BTC, ETH, SOL…" aria-label="Coin ara"/></label>
      <ul>{matches.map(item => <li key={item.symbol}><button type="button" role="option" aria-selected={item.symbol === symbol} onClick={() => { setSymbol(item.symbol); setPickerOpen(false); setQuery('') }}>
        <b>{item.symbol.replace('USDT', '')}</b><span>{formatPx(livePrice(item.symbol) ?? item.price)}</span>
        <em data-tone={item.change >= 0 ? 'up' : 'down'}>{item.change >= 0 ? '+' : ''}{Number(item.change).toFixed(2)}%</em>
      </button></li>)}{matches.length === 0 && <li className="mmtEmpty">Eşleşen coin yok.</li>}</ul>
    </div>}

    <div className="mmtChartWrap">
      <div ref={box} className="mmtChart" aria-label={`${symbol} mum grafiği`}/>
      {base?.error && <p className="mmtChartNote">Grafik verisi alınamadı.</p>}
      <div className="mmtTrade" role="group" aria-label="Al ve sat">
        <button type="button" className="sell" onClick={() => press('SHORT')} disabled={busy}><span>Sat</span><small>{formatPx(price)}</small></button>
        <div className="mmtSize"><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>USDT · {Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></div>
        <button type="button" className="buy" onClick={() => press('LONG')} disabled={busy}><span>Al</span><small>{formatPx(price)}</small></button>
      </div>
    </div>

    <div className="mmtTicket">
      <div className="mmtRow"><span>Marjin</span><div className="mmtChips">
        {MARGINS.map(value => <button type="button" key={value} aria-pressed={margin === String(value)} onClick={() => setMargin(String(value))}>{value}</button>)}
        <input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value.replace(',', '.'))} aria-label="Marjin (USDT)"/>
      </div></div>
      <div className="mmtRow"><span>Kaldıraç</span><div className="mmtChips">
        {LEVERAGES.map(value => <button type="button" key={value} aria-pressed={leverage === String(value)} onClick={() => setLeverage(String(value))}>{value}x</button>)}
        <input inputMode="numeric" value={leverage} onChange={event => setLeverage(event.target.value.replace(/\D/g, ''))} aria-label="Kaldıraç"/>
      </div></div>
      <div className="mmtRow"><span>Stop</span><div className="mmtChips">
        {STOP_CHOICES.map(value => <button type="button" key={value} aria-pressed={stopPct === value} onClick={() => setStopPct(value)}>{value === 0 ? 'Yok' : `%${value}`}</button>)}
      </div></div>
      <div className="mmtRow"><span>Hedef</span><div className="mmtChips">
        {TARGET_CHOICES.map((set, index) => <button type="button" key={set.join('-')} aria-pressed={targetSet === index} onClick={() => setTargetSet(index)}>{set.join(' · ')}%</button>)}
      </div></div>
      <p className="mmtHint">{loss !== null ? `Stopta yaklaşık ${formatUsd(loss)} USDT kaybedersin.` : 'Stop yok: zarar sınırı olmaz. İstersen stop seç.'}</p>
      {conflict && <p className="mmtWarn" role="status">{conflict}</p>}
      {note && <p className="mmtNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
    </div>

    <div className="mmtPositions">
      <div className="mmtPosHead"><h3>Açık pozisyonlar</h3>
        <label className="mmtOneClick"><input type="checkbox" checked={oneClick} onChange={event => { void onOneClick(event.target.checked).catch(failure => setNote({tone: 'bad', text: errorText(failure)})) }}/><span>Tek tıkla</span></label>
      </div>
      {open.length === 0 ? <p className="mmtEmpty">Açık pozisyon yok.</p> : <ul>{open.map(item => <li key={item.planKey}>
        <button type="button" className="mmtPosMain" onClick={() => setSymbol(item.symbol)}>
          <b>{item.symbol.replace('USDT', '')}</b><i data-side={item.side}>{sideWord(item.side)}{item.leverage ? ` ${item.leverage}x` : ''}</i>
          <small>{formatPx(item.entry)} → {formatPx(item.mark)}</small>
        </button>
        <strong data-tone={item.pnl >= 0 ? 'up' : 'down'}>{item.pnl >= 0 ? '+' : ''}{formatUsd(item.pnl)}</strong>
        <button type="button" className="mmtX" aria-label={`${item.symbol.replace('USDT', '')} pozisyonunu kapat`} onClick={() => pressClose(item)} disabled={busy}><X aria-hidden="true"/></button>
      </li>)}</ul>}
    </div>

    {ask && <div className="mmtAsk" role="dialog" aria-modal="true" aria-labelledby="mmt-ask-title">
      <div className="mmtAskCard">
        <h3 id="mmt-ask-title">Emin misin?</h3>
        {ask.kind === 'order'
          ? <p>{symbol.replace('USDT', '')} · {sideWord(ask.side)} · {margin} USDT · {leverage}x · {stopPct > 0 ? `stop %${stopPct}` : 'stop yok'}</p>
          : <p>{ask.position.symbol.replace('USDT', '')} {sideWord(ask.position.side)} pozisyonu kapatılacak.</p>}
        {conflict && ask.kind === 'order' && <p className="mmtWarn">{conflict}</p>}
        <p className="mmtReal">Gerçek para kullanılır.</p>
        {!oneClick && <label className="mmtRemember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/> Bundan sonra sorma, tek tıkla aç</label>}
        <div className="mmtAskBtns"><button type="button" onClick={() => setAsk(null)}>Vazgeç</button><button type="button" className="go" onClick={() => void confirmAsk()}>{ask.kind === 'order' ? 'Onayla ve aç' : 'Onayla ve kapat'}</button></div>
      </div>
    </div>}
  </section>
}
