import {useEffect, useRef, useState} from 'react'
import {CandlestickSeries, ColorType, createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp} from 'lightweight-charts'
import {currentLang} from './i18n'
import * as hl from './wallet-trade'
import WalletPicker from './WalletPicker'
import {endWalletConnect, onPhone, walletAppLink, walletConnectWallet} from './wallet-connect'
import './wallet-trade.css'

const FRAMES: [string, number][] = [['15m', 900], ['1h', 3600], ['4h', 14400], ['1d', 86400]]
const num = (text: string) => { const n = Number(text.replace(',', '.')); return text.trim() && Number.isFinite(n) ? n : null }

export default function WalletTrade() {
  const en = currentLang() === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const fmt = (n: number, digits = 2) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: digits})
  const px = (n: number) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumSignificantDigits: 6})

  const [list, setList] = useState<hl.Coin[]>([])
  const [name, setName] = useState('BTC')
  const [frame, setFrame] = useState('15m')
  const [prices, setPrices] = useState<Record<string, number>>({})
  const [wallets, setWallets] = useState<hl.EvmWallet[] | null>(null)
  const [wallet, setWallet] = useState<hl.EvmWallet | null>(null)
  const [user, setUser] = useState<`0x${string}` | ''>(() => hl.linkedWallet()?.address ?? '')
  const [picking, setPicking] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const [account, setAccount] = useState<hl.Account | null>(null)
  const [margin, setMargin] = useState('')
  const [leverage, setLeverage] = useState(3)
  const [stop, setStop] = useState('')
  const [target, setTarget] = useState('')
  const [ask, setAsk] = useState<'buy' | 'sell' | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)

  const coin = list.find(item => item.name === name) ?? null
  const price = prices[name] ?? 0
  const cap = Math.min(hl.MAX_LEVERAGE, coin?.maxLeverage ?? hl.MAX_LEVERAGE)
  const lev = Math.min(leverage, cap)

  useEffect(() => hl.watchEvmWallets(setWallets), [])
  // Daha önce bağlanan cüzdan hatırlanır; işlem anahtarı kayıtlıysa yeniden onay istenmez.
  useEffect(() => { if (user) hl.authorized(user).then(setAllowed).catch(() => undefined) }, [user])
  useEffect(() => {
    if (!user || wallet) return
    const saved = hl.linkedWallet()
    if (saved?.wc !== undefined) { setWallet(walletConnectWallet(saved.wc, saved.name)); return }
    if (!wallets) return
    const name = saved?.name
    const match = wallets.find(item => item.name === name) ?? wallets[0]
    if (match) setWallet(match)
  }, [user, wallet, wallets])
  useEffect(() => { hl.coins().then(setList).catch(() => setMessage({tone: 'bad', text: L('Borsaya ulaşılamadı. Sayfayı yenile.', 'Could not reach the exchange. Refresh the page.')})) }, [])
  const refresh = () => {
    hl.mids().then(setPrices).catch(() => undefined)
    if (user) hl.account(user).then(setAccount).catch(() => undefined)
  }
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 4000); return () => window.clearInterval(timer) }, [user])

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
    const load = () => hl.candles(name, frame, FRAMES.find(item => item[0] === frame)![1]).then(rows => {
      if (!live || !series.current) return
      const last = rows.length ? rows[rows.length - 1].close : 1
      const digits = last >= 1000 ? 1 : last >= 1 ? 3 : 6
      series.current.applyOptions({priceFormat: {type: 'price', precision: digits, minMove: 10 ** -digits}})
      series.current.setData(rows.map(row => ({...row, time: row.time as UTCTimestamp})))
      if (first) { chart.current?.timeScale().fitContent(); first = false }
    }).catch(() => undefined)
    load()
    const timer = window.setInterval(load, 15000)
    return () => { live = false; window.clearInterval(timer) }
  }, [name, frame])
  // MT5'teki gibi giriş, stop ve hedef çizgileri
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    const add = (value: number, color: string, title: string) => target.createPriceLine({price: value, color, title, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true})
    lines.current = [
      ...(account?.positions.filter(p => p.coin === name).map(p => add(p.entry, '#8ab4f8', p.size > 0 ? L('Al', 'Buy') : L('Sat', 'Sell'))) ?? []),
      ...(account?.orders.filter(o => o.coin === name).map(o => add(o.price, o.kind === 'sl' ? '#f6465d' : '#2ebd85', o.kind === 'sl' ? 'Stop' : o.kind === 'tp' ? L('Hedef', 'Target') : 'Limit')) ?? []),
    ]
  }, [account, name])

  // Telefonda imza beklenirken cüzdan uygulaması kendiliğinden açılmazsa elle açılacak bağlantı.
  const [appLink, setAppLink] = useState('')
  useEffect(() => { if (wallet?.wc !== undefined && onPhone()) walletAppLink(wallet.wc).then(setAppLink).catch(() => undefined); else setAppLink('') }, [wallet])

  const errorText = (error: unknown) => {
    const text = error instanceof Error ? `${error.message} ${error.cause ?? ''}` : String((error as {message?: string})?.message ?? error)
    if (/wc-session|session topic|no matching key/i.test(text)) return L('Cüzdan bağlantısı kapanmış. “Değiştir”e basıp yeniden bağla.', 'The wallet connection has closed. Tap “Change” and connect again.')
    if (/reject|denied|cancel/i.test(text)) return L('Cüzdanda onaylamadın.', 'You did not approve it in your wallet.')
    if (/does not exist|must deposit/i.test(text)) return L('Bu cüzdanın deneme hesabında para yok. Önce deneme parası al.', 'This wallet has no funds on the test exchange. Get test money first.')
    if (/insufficient margin/i.test(text)) return L('Bakiye yetmiyor. Tutarı ya da kaldıracı küçült.', 'Not enough balance. Lower the amount or leverage.')
    if (/could not immediately match/i.test(text)) return L('Deneme borsasında bu fiyattan karşı emir yok. Başka coin dene.', 'No matching order on the test exchange at this price. Try another coin.')
    return L('İşlem yapılamadı: ', 'The action failed: ') + text.slice(0, 160)
  }
  const run = async (action: () => Promise<void>, done?: string) => {
    setBusy(true); setMessage(null); setAsk(null)
    try { await action(); if (done) setMessage({tone: 'ok', text: done}) }
    catch (error) { setMessage({tone: 'bad', text: errorText(error)}) }
    finally { setBusy(false); refresh() }
  }
  const linked = (item: hl.EvmWallet, address: `0x${string}`) => { setWallet(item); setUser(address); setAccount(null); setAllowed(false); setMessage(null) }
  const allow = () => run(async () => {
    if (!wallet) { setPicking(true); throw new Error('wallet') }
    // Cüzdanda hesap değişmiş olabilir; imza o anki hesaptan istenir.
    const address = await hl.connect(wallet)
    if (address !== user) { hl.linkWallet({address, name: wallet.name, wc: wallet.wc}); setUser(address) }
    await hl.authorize(wallet, address); setAllowed(true) }, L('İşlem yetkisi verildi.', 'Trading permission granted.'))
  const leave = () => { if (wallet?.wc !== undefined) endWalletConnect(); hl.linkWallet(null); setWallet(null); setUser(''); setAccount(null); setAllowed(false); setMessage(null) }

  const ticket = (side: 'buy' | 'sell') => ({isBuy: side === 'buy', margin: num(margin) ?? 0, leverage: lev, price, stop: num(stop), target: num(target)})
  const press = (side: 'buy' | 'sell') => {
    const problem = hl.ticketProblem(ticket(side))
    if (problem) {
      setAsk(null)
      setMessage({tone: 'bad', text: {
        amount: L('Tutar yaz.', 'Enter an amount.'),
        min: L(`İşlem büyüklüğü en az ${hl.MIN_ORDER} USDC olmalı.`, `Position size must be at least ${hl.MIN_ORDER} USDC.`),
        price: L('Fiyat henüz gelmedi.', 'The price has not loaded yet.'),
        stop: side === 'buy' ? L('Al işleminde stop fiyatın altında olmalı.', 'For a buy, the stop must be below the price.') : L('Sat işleminde stop fiyatın üstünde olmalı.', 'For a sell, the stop must be above the price.'),
        target: side === 'buy' ? L('Al işleminde hedef fiyatın üstünde olmalı.', 'For a buy, the target must be above the price.') : L('Sat işleminde hedef fiyatın altında olmalı.', 'For a sell, the target must be below the price.'),
      }[problem]})
      return
    }
    if (ask !== side) { setAsk(side); setMessage(null); return }
    void run(async () => { await hl.open(user, {...ticket(side), coin: coin!}); setMargin(''); setStop(''); setTarget('') }, L('Emir gerçekleşti.', 'Order filled.'))
  }

  return <section className="wt" data-i18n-skip>
    <p className="wtTest"><b>{L('Deneme modu', 'Test mode')}</b> {L('Gerçek para kullanılmaz. Cüzdanla Hyperliquid deneme borsasında işlem.', 'No real money. Trade on the Hyperliquid test exchange with your wallet.')}</p>

    <div className="wtMain">
      <div className="wtBox wtChartBox">
        <div className="wtTop">
          <select value={name} aria-label={L('Coin', 'Coin')} onChange={event => { setName(event.target.value); setStop(''); setTarget(''); setAsk(null) }}>
            {(list.length ? list.map(item => item.name) : [name]).map(item => <option key={item} value={item}>{item}/USDC</option>)}
          </select>
          <b>{price ? px(price) : '—'}</b>
        </div>
        <div className="wtFrames" role="group" aria-label={L('Zaman dilimi', 'Timeframe')}>{FRAMES.map(([value]) => <button type="button" key={value} aria-pressed={frame === value} onClick={() => setFrame(value)}>{value}</button>)}</div>
        <div className="wtChart" ref={box}/>
      </div>

      <div className="wtBox wtTicket">
        {!user ? <>
          <h2>{L('Cüzdanını bağla', 'Connect your wallet')}</h2>
          <button type="button" className="wtPrimary" onClick={() => setPicking(true)}>{L('Cüzdan bağla', 'Connect wallet')}</button>
        </> : <>
          <p className="wtRow"><span>{wallet?.name ?? L('Cüzdan', 'Wallet')} · {user.slice(0, 6)}…{user.slice(-4)}</span><button type="button" className="wtLink" onClick={leave}>{L('Değiştir', 'Change')}</button></p>
          <dl className="wtStats">
            <div><dt>{L('Bakiye', 'Balance')}</dt><dd>{account ? fmt(account.value) : '—'}</dd></div>
            <div><dt>{L('Kullanılabilir', 'Available')}</dt><dd>{account ? fmt(account.free) : '—'}</dd></div>
            <div><dt>Spot USDC</dt><dd>{account ? fmt(account.spot) : '—'}</dd></div>
          </dl>
          {account && account.value === 0 && account.spot === 0 && <p>{L('Deneme paran yok. ', 'You have no test money. ')}<a href={hl.DRIP_URL} target="_blank" rel="noopener noreferrer">{L('Deneme parası al', 'Get test money')}</a>{L(' (borsa, aynı cüzdanla daha önce gerçek hesaba para yatırılmış olmasını ister).', ' (the exchange requires an earlier real deposit from the same wallet).')}</p>}
          {!allowed ? <>
            <p>{L('Siteye yalnız emir açıp kapatma yetkisi ver. Bu yetkiyle paran çekilemez; 30 gün sonra biter. Cüzdanın bir imza ister.', 'Let the site open and close orders only. This permission cannot withdraw your money and expires in 30 days. Your wallet will ask for one signature.')}</p>
            <button type="button" className="wtPrimary" disabled={busy} onClick={() => void allow()}>{busy ? L('Cüzdanında onayla…', 'Approve in your wallet…') : L('İşlem yetkisi ver', 'Grant trading permission')}</button>
            {busy && appLink && <p><a href={appLink}>{L('Cüzdan uygulamasını aç', 'Open your wallet app')}</a></p>}
          </> : <>
            <label><span>{L('Tutar (USDC)', 'Amount (USDC)')}</span><input inputMode="decimal" value={margin} placeholder="10" onChange={event => { setMargin(event.target.value); setAsk(null) }}/></label>
            <label><span>{L('Kaldıraç', 'Leverage')}: {lev}x {(num(margin) ?? 0) > 0 && <em>{L('Büyüklük', 'Size')}: {fmt((num(margin) ?? 0) * lev)} USDC</em>}</span><input type="range" min={1} max={cap} value={lev} onChange={event => { setLeverage(Number(event.target.value)); setAsk(null) }}/></label>
            <div className="wtTwo">
              <label><span>Stop</span><input inputMode="decimal" value={stop} placeholder={L('isteğe bağlı', 'optional')} onChange={event => { setStop(event.target.value); setAsk(null) }}/></label>
              <label><span>{L('Hedef', 'Target')}</span><input inputMode="decimal" value={target} placeholder={L('isteğe bağlı', 'optional')} onChange={event => { setTarget(event.target.value); setAsk(null) }}/></label>
            </div>
            <div className="wtTwo">
              <button type="button" className="wtBuy" disabled={busy || !coin} onClick={() => press('buy')}>{ask === 'buy' ? L('Onayla: Al', 'Confirm: Buy') : L('Al', 'Buy')}</button>
              <button type="button" className="wtSell" disabled={busy || !coin} onClick={() => press('sell')}>{ask === 'sell' ? L('Onayla: Sat', 'Confirm: Sell') : L('Sat', 'Sell')}</button>
            </div>
          </>}
        </>}
        {message && <p className={`wtNote ${message.tone}`} role="status">{message.text}</p>}
      </div>
    </div>

    {account && (account.positions.length > 0 || account.orders.length > 0) && <div className="wtBox wtList">
      <h2>{L('Açık işlemler', 'Open trades')}</h2>
      {account.positions.map(p => <div className="wtItem" key={p.coin}>
        <span><b>{p.coin} · {p.size > 0 ? L('Al', 'Buy') : L('Sat', 'Sell')} {p.leverage}x</b><small>{fmt(Math.abs(p.size), 6)} @ {px(p.entry)}</small></span>
        <em data-down={p.pnl < 0 || undefined}>{p.pnl >= 0 ? '+' : ''}{fmt(p.pnl)} USDC</em>
        <button type="button" disabled={busy || !allowed} onClick={() => { const item = list.find(one => one.name === p.coin); if (item && prices[p.coin]) void run(() => hl.close(user, item, p.size, prices[p.coin]), L('İşlem kapatıldı.', 'Position closed.')) }}>{L('Kapat', 'Close')}</button>
      </div>)}
      {account.orders.map(o => <div className="wtItem" key={o.oid}>
        <span><b>{o.coin} · {o.kind === 'sl' ? 'Stop' : o.kind === 'tp' ? L('Hedef', 'Target') : 'Limit'}</b><small>{fmt(o.size, 6)} @ {px(o.price)}</small></span>
        <em/>
        <button type="button" disabled={busy || !allowed} onClick={() => { const item = list.find(one => one.name === o.coin); if (item) void run(() => hl.cancel(user, item, o.oid), L('Emir iptal edildi.', 'Order cancelled.')) }}>{L('İptal', 'Cancel')}</button>
      </div>)}
    </div>}
    {picking && <WalletPicker onClose={() => setPicking(false)} onLinked={linked}/>}
  </section>
}
