// Canlı işlem ekranının cüzdan bağlantısı (Hyperliquid DENEME AĞI). Ekran Binance ile aynıdır (MasterManualTerminal);
// burada yalnız veriler ve emirler cüzdan borsasına bağlanır.
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react'
import MasterManualTerminal, {type CoinRow, type ManualOrder, type ProtectionChange} from './MasterManualTerminal'
import * as hl from '../../wallet-trade'
import {info} from '../../wallet-testnet-account'
import WalletPicker from '../../WalletPicker'
import {endWalletConnect, onPhone, walletAppLink, walletConnectWallet} from '../../wallet-connect'
import {currentLang} from '../../i18n'
import './wallet-live.css'

const symbolOf = (name: string) => `${name.toUpperCase()}USDT`
const L = (tr: string, english: string) => currentLang() === 'en' ? english : tr
const sideOf = (size: number) => size > 0 ? 'LONG' : 'SHORT'

function explain(error: unknown): Error {
  const text = error instanceof Error ? `${error.message} ${error.cause ?? ''}` : String((error as {message?: string})?.message ?? error)
  const known: [RegExp, string][] = [
    [/wc-session|session topic|no matching key/i, L('Cüzdan bağlantısı kapanmış. Çıkış yapıp yeniden bağla.', 'The wallet connection has closed. Disconnect and connect again.')],
    [/reject|denied|cancel/i, L('Cüzdanda onaylamadın.', 'You did not approve it in your wallet.')],
    [/does not exist|must deposit/i, L('Bu cüzdanın deneme hesabında para yok. Önce deneme parası al.', 'This wallet has no funds on the test exchange. Get test money first.')],
    [/insufficient margin/i, L('Bakiye yetmiyor. Tutarı ya da kaldıracı küçült.', 'Not enough balance. Lower the amount or leverage.')],
    [/could not immediately match/i, L('Deneme borsasında bu fiyattan karşı emir yok. Başka coin dene.', 'No matching order on the test exchange at this price. Try another coin.')],
    [/minimum value/i, L(`İşlem büyüklüğü en az ${hl.MIN_ORDER} USDC olmalı.`, `Position size must be at least ${hl.MIN_ORDER} USDC.`)],
  ]
  return new Error(known.find(item => item[0].test(text))?.[1] ?? text.slice(0, 160))
}

export default function WalletLiveTerminal({symbol, exchangeSlot}: {symbol: string; exchangeSlot: ReactNode}) {
  const [coins, setCoins] = useState<Map<string, hl.Coin>>(new Map())
  const [rows, setRows] = useState<CoinRow[]>([])
  const [wallets, setWallets] = useState<hl.EvmWallet[] | null>(null)
  const [wallet, setWallet] = useState<hl.EvmWallet | null>(null)
  const [user, setUser] = useState<`0x${string}` | ''>(() => hl.linkedWallet()?.address ?? '')
  const [allowed, setAllowed] = useState(false)
  const [account, setAccount] = useState<hl.Account | null>(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [appLink, setAppLink] = useState('')
  const [closing, setClosing] = useState('')
  const [oneClick, setOneClick] = useState(() => { try { return window.localStorage.getItem('kt-wallet-one-click') === '1' } catch { return false } })

  useEffect(() => hl.watchEvmWallets(setWallets), [])
  useEffect(() => {
    let live = true
    const load = () => info<[{universe: {name: string; szDecimals: number; maxLeverage: number; isDelisted?: boolean}[]}, {midPx?: string; markPx: string; prevDayPx: string; dayNtlVlm: string}[]]>({type: 'metaAndAssetCtxs'}).then(([meta, stats]) => {
      if (!live) return
      const map = new Map<string, hl.Coin>(), list: CoinRow[] = []
      meta.universe.forEach((item, asset) => {
        if (item.isDelisted) return
        const price = Number(stats[asset]?.midPx ?? stats[asset]?.markPx), before = Number(stats[asset]?.prevDayPx)
        map.set(symbolOf(item.name), {name: item.name, asset, szDecimals: item.szDecimals, maxLeverage: item.maxLeverage})
        list.push({symbol: symbolOf(item.name), display: item.name, price, change: before > 0 ? (price / before - 1) * 100 : 0, volume: Number(stats[asset]?.dayNtlVlm ?? 0)})
      })
      setCoins(map); setRows(list)
    }).catch(() => { if (live) setMessage(L('Cüzdan borsasına ulaşılamadı.', 'Could not reach the wallet exchange.')) })
    void load()
    const timer = window.setInterval(load, 15000)
    return () => { live = false; window.clearInterval(timer) }
  }, [])
  const coinsNow = useRef(coins)
  coinsNow.current = coins
  const userNow = useRef(user)
  userNow.current = user

  const refresh = useCallback(async () => {
    const address = userNow.current
    if (!address) return
    const next = await hl.account(address)
    if (userNow.current === address) setAccount(next)
  }, [])
  useEffect(() => {
    if (!user) return
    hl.authorized(user).then(setAllowed).catch(() => undefined)
    void refresh().catch(() => undefined)
    const timer = window.setInterval(() => { void refresh().catch(() => undefined) }, 3000)
    return () => window.clearInterval(timer)
  }, [user, refresh])
  // Daha önce bağlanan cüzdan hatırlanır; işlem anahtarı kayıtlıysa yeniden onay istenmez.
  useEffect(() => {
    if (!user || wallet) return
    const saved = hl.linkedWallet()
    if (saved?.wc !== undefined) { setWallet(walletConnectWallet(saved.wc, saved.name, true)); return }
    const match = wallets?.find(item => item.name === saved?.name) ?? wallets?.[0]
    if (match) setWallet(match)
  }, [user, wallet, wallets])
  // Telefonda imza beklenirken cüzdan uygulaması kendiliğinden açılmazsa elle açılacak bağlantı.
  useEffect(() => { if (wallet?.wc !== undefined && onPhone()) walletAppLink(wallet.wc).then(setAppLink).catch(() => undefined); else setAppLink('') }, [wallet])

  // Tüm emirler buradan geçer: borsa hatası Türkçeleştirilir, sonrasında hesap yenilenir.
  const act = async <T,>(work: () => Promise<T>): Promise<T> => {
    try { return await work() }
    catch (error) { throw explain(error) }
    finally { void refresh().catch(() => undefined) }
  }
  const coinOf = (value: string) => {
    const coin = coinsNow.current.get(value)
    if (!coin) throw new Error(L('Bu coin cüzdan borsasında yok.', 'This coin is not on the wallet exchange.'))
    return coin
  }
  const fresh = async (value: string) => {
    const coin = coinOf(value), state = await hl.account(userNow.current as string)
    return {coin, position: state.positions.find(item => item.coin === coin.name), orders: state.orders.filter(item => item.coin === coin.name)}
  }
  const mid = async (name: string) => (await hl.mids())[name]

  const placeOrder = (order: ManualOrder) => act(async () => {
    const {coin, position} = await fresh(order.symbol)
    const isBuy = order.direction === 'LONG'
    if (position && (position.size > 0) !== isBuy) throw new Error(L('Bu coinde ters yönde açık işlem var. Cüzdan borsasında Al ve Sat birlikte tutulamaz; önce kapat.', 'This coin has an open trade in the other direction. The wallet exchange cannot hold both; close it first.'))
    const limit = order.order_type === 'LIMIT'
    if (limit && order.limit_expiry_minutes) throw new Error(L('Cüzdan borsasında süreli limit yok; “Süresiz” seç.', 'Timed limit orders are not available; choose no expiry.'))
    const targets = order.no_targets ? (order.single_target ? [order.single_target] : []) : [order.tp1, order.tp2, order.tp3].filter((value): value is number => typeof value === 'number' && value > 0)
    const price = limit ? order.limit_price as number : order.seen_price ?? await mid(coin.name)
    const filled = await hl.open(userNow.current, {coin, isBuy, margin: order.margin_usdt, leverage: Math.min(order.leverage, coin.maxLeverage), price, limit,
      slippage: order.max_slippage_pct ? order.max_slippage_pct / 100 : undefined, stop: order.stop_loss, targets})
    return {added: Boolean(position), fill: filled ? {avg_price: filled} : undefined}
  })
  const reduce = (value: string, share: number) => act(async () => {
    const {coin, position, orders} = await fresh(value)
    if (!position) return
    await hl.close(userNow.current, coin, position.size > 0, Math.abs(position.size) * share, await mid(coin.name))
    if (share >= 1) await hl.cancel(userNow.current, coin, orders.filter(item => item.kind !== 'limit').map(item => item.oid))
  })
  const protect = (planId: string, change: ProtectionChange) => act(async () => {
    const {coin, position, orders} = await fresh(planId.slice(3))
    if (!position) throw new Error(L('Açık işlem bulunamadı.', 'No open trade found.'))
    const size = Math.abs(position.size), holdBuy = position.size > 0
    for (const [key, level] of Object.entries(change)) {
      if (typeof level !== 'number') continue
      const tpsl = key === 'stop_loss' ? 'sl' as const : 'tp' as const
      const same = orders.filter(item => item.kind === tpsl).sort((a, b) => holdBuy ? a.price - b.price : b.price - a.price)
      const index = key === 'tp2' ? 1 : key === 'tp3' ? 2 : 0
      const old = tpsl === 'sl' ? same : same.slice(index, index + 1)
      // Önce yenisi konur, sonra eskisi silinir: arada pozisyon korumasız kalmaz.
      await hl.protect(userNow.current, coin, holdBuy, tpsl === 'sl' ? size : old[0]?.size ?? size, level, tpsl)
      await hl.cancel(userNow.current, coin, old.map(item => item.oid))
    }
  })
  const limitOf = async (planId: string) => {
    const [, name, oid] = planId.split('-')
    const {coin, orders} = await fresh(symbolOf(name))
    const order = orders.find(item => item.oid === Number(oid))
    if (!order) throw new Error(L('Bekleyen emir bulunamadı.', 'The pending order was not found.'))
    return {coin, order}
  }
  const cancelPending = (planId: string) => act(async () => { const {coin, order} = await limitOf(planId); await hl.cancel(userNow.current, coin, [order.oid]) })
  const reprice = (planId: string, price: number) => act(async () => {
    const {coin, order} = await limitOf(planId)
    await hl.reprice(userNow.current, coin, order.oid, order.isBuy, order.size, price)
  })

  const positions = (account?.positions ?? []).map(item => ({symbol: symbolOf(item.coin), direction: sideOf(item.size), quantity: Math.abs(item.size), entry_price: item.entry,
    mark_price: item.mark, unrealized_pnl: item.pnl, leverage: item.leverage, liquidation_price: item.liquidation}))
  const plans = [
    ...(account?.positions ?? []).map(position => {
      const long = position.size > 0
      const exits = (account?.orders ?? []).filter(item => item.coin === position.coin && item.isBuy !== long)
      return {id: `hl-${symbolOf(position.coin)}`, symbol: symbolOf(position.coin), direction: sideOf(position.size), source: 'MANUAL', status: 'OPEN',
        stop_loss: exits.find(item => item.kind === 'sl')?.price ?? null,
        targets: exits.filter(item => item.kind === 'tp').map(item => item.price).sort((a, b) => long ? a - b : b - a)}
    }),
    ...(account?.orders ?? []).filter(item => item.kind === 'limit').map(item => ({id: `lim-${item.coin}-${item.oid}`, symbol: symbolOf(item.coin), direction: item.isBuy ? 'LONG' : 'SHORT',
      source: 'MANUAL', status: 'DOLUM BEKLİYOR', order_type: 'LIMIT', entry_price: item.price})),
  ]

  const [feed] = useState(() => {
    const name = (value: string) => coinsNow.current.get(value)?.name ?? value.replace('USDT', '')
    return {klines: (value: string, interval: string) => hl.candles(name(value), interval), book: (value: string) => hl.book(name(value))}
  })

  // Bu borsada teminat USDC'dir: ortak ekrandaki birim yazıları buna göre gösterilir.
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = root.current
    if (!host) return
    const rewrite = () => {
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue?.includes('USDT')) node.nodeValue = node.nodeValue.split('USDT').join('USDC')
    }
    const observer = new MutationObserver(rewrite)
    observer.observe(host, {subtree: true, childList: true, characterData: true})
    rewrite()
    return () => observer.disconnect()
  }, [])

  const linked = (item: hl.EvmWallet, address: `0x${string}`) => { hl.linkWallet({address, name: item.name, wc: item.wc}); setWallet(item); setUser(address); setAccount(null); setAllowed(false); setMessage('') }
  const allow = async () => {
    if (!wallet) { setPicking(true); return }
    setBusy(true); setMessage('')
    try {
      // Cüzdanda hesap değişmiş olabilir; imza o anki hesaptan istenir.
      const address = await hl.connect(wallet)
      if (address !== user) { hl.linkWallet({address, name: wallet.name, wc: wallet.wc}); setUser(address) }
      await hl.authorize(wallet, address); setAllowed(true)
    } catch (error) { setMessage(explain(error).message) }
    finally { setBusy(false) }
  }
  const leave = () => { if (wallet?.wc !== undefined) endWalletConnect(); hl.linkWallet(null); setWallet(null); setUser(''); setAccount(null); setAllowed(false); setMessage('') }

  // İlk dokunuş onay ister, ikincisi kapatır; "tek tıkla" açıksa hemen kapatır.
  const pressClose = async (value: string) => {
    if (!oneClick && closing !== value) { setClosing(value); return }
    setClosing(''); setMessage('')
    try { await reduce(value, 1) } catch (error) { setMessage((error as Error).message) }
  }
  const num = (value: number, digits = 2) => value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {maximumFractionDigits: digits})
  const price = (value: number) => value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {maximumSignificantDigits: 6})
  const free = account ? account.free || account.spot : null
  const empty = Boolean(account && account.value <= 0 && account.spot <= 0)
  const blocker = !user ? L('İşlem için cüzdanını bağla.', 'Connect your wallet to trade.') : !allowed ? L('İşlem iznini ver.', 'Grant trading permission.') : ''
  return <>
    <div className="mmtTopRow">{exchangeSlot}</div>
    {user && allowed ? <div className="wlBar" data-i18n-skip data-testid="wallet-bar">
      <p><b>{L('Deneme ağı', 'Test network')}</b> {`${user.slice(0, 6)}…${user.slice(-4)}${free === null ? '' : ` · ${num(free)} USDC`}`}</p>
      <span>
        {empty && <a href={hl.DRIP_URL} target="_blank" rel="noreferrer">{L('Deneme parası al', 'Get test money')}</a>}
        <button type="button" onClick={leave}>{L('Çıkış', 'Disconnect')}</button>
      </span>
      {message && <p className="wlBad" role="status">{message}</p>}
    </div> : <div className="wlStart" data-i18n-skip data-testid="wallet-bar">
      <h3>{L('Cüzdanınla işlem aç', 'Trade with your wallet')}</h3>
      <p>{L('Binance hesabı ya da API anahtarı gerekmez. Şimdilik deneme ağı: gerçek para kullanılmaz.', 'No Binance account or API key needed. Test network for now: no real money.')}</p>
      <ol>
        <li data-state={user ? 'done' : 'now'}><i>{user ? '✓' : '1'}</i><span><b>{L('Cüzdanını bağla', 'Connect your wallet')}</b><small>{user ? `${user.slice(0, 6)}…${user.slice(-4)}` : L('MetaMask, Trust Wallet ve benzeri', 'MetaMask, Trust Wallet and similar')}</small></span></li>
        <li data-state={user ? 'now' : undefined}><i>2</i><span><b>{L('İşlem izni ver', 'Allow trading')}</b><small>{L('Tek imza. Cüzdanından para çekilemez.', 'One signature. It cannot withdraw funds.')}</small></span></li>
        <li><i>3</i><span><b>{L('Al ya da Sat’a bas', 'Tap Buy or Sell')}</b><small>{L('Grafik ve düğmeler aşağıda.', 'The chart and buttons are below.')}</small></span></li>
      </ol>
      {!user ? <button type="button" className="go" onClick={() => setPicking(true)}>{L('Cüzdan bağla', 'Connect wallet')}</button>
        : <button type="button" className="go" disabled={busy} onClick={() => void allow()}>{busy ? L('Cüzdanda onayla…', 'Approve in wallet…') : L('İşlem izni ver', 'Allow trading')}</button>}
      {busy && appLink && <a className="wlApp" href={appLink}>{L('Cüzdan uygulamasını aç', 'Open wallet app')}</a>}
      {user && <button type="button" className="wlOut" onClick={leave}>{L('Başka cüzdan kullan', 'Use another wallet')}</button>}
      {message && <p className="wlBad" role="status">{message}</p>}
    </div>}
    {picking && <WalletPicker signing onClose={() => setPicking(false)} onLinked={linked}/>}
    <div ref={root}>
      <MasterManualTerminal
        demo feed={feed} rows={rows} initialSymbol={coins.has(symbol) ? symbol : 'BTCUSDT'} livePrice={value => rows.find(item => item.symbol === value)?.price ?? null}
        positions={positions} plans={plans} orders={[]} available={free} ready={Boolean(user && allowed && rows.length)} blocker={blocker} autoRunning={false}
        oneClick={oneClick} onOneClick={async value => { try { window.localStorage.setItem('kt-wallet-one-click', value ? '1' : '0') } catch { /* depolama kapalı */ } setOneClick(value) }}
        onOrder={placeOrder} onClose={value => reduce(value, 1)} onProtection={protect} onCancelPending={cancelPending}
        onCloseTicket={planId => reduce(planId.slice(3), 1)} dailyLimit={null} onDailyLimit={async () => undefined}
        onReduce={(planId, percent) => reduce(planId.slice(3), percent / 100)} onTrail={async () => { throw new Error(L('Cüzdanda iz süren stop yok.', 'Trailing stop is not available.')) }}
        onReprice={reprice} hedge={null} onShowPositions={() => list.current?.scrollIntoView({behavior: 'smooth', block: 'center'})}/>
    </div>
    {Boolean(user) && <div className="wlList" ref={list} data-i18n-skip data-testid="wallet-positions">
      <h3>{L('Açık işlemler', 'Open trades')}</h3>
      {!account?.positions.length && <p>{L('Açık işlem yok.', 'No open trades.')}</p>}
      <ul>{account?.positions.map(item => {
        const key = symbolOf(item.coin), long = item.size > 0
        return <li key={item.coin}>
          <div><b>{item.coin} <i data-long={long || undefined}>{long ? L('Al', 'Buy') : L('Sat', 'Sell')} {item.leverage}x</i></b><small>{num(Math.abs(item.size), 6)} · {L('giriş', 'entry')} {price(item.entry)}</small></div>
          <em data-up={item.pnl >= 0 || undefined}>{item.pnl >= 0 ? '+' : ''}{num(item.pnl)} USDC</em>
          <button type="button" onClick={() => void pressClose(key)} onBlur={() => setClosing('')}>{closing === key ? L('Emin misin?', 'Sure?') : L('Kapat', 'Close')}</button>
        </li>
      })}</ul>
    </div>}
  </>
}
