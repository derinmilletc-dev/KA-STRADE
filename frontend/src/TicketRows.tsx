import {useState} from 'react'
import type {Ticket} from './master-manual-math'

export type TicketOrders = Record<string, {stop?: {price?: unknown}; tp?: {price?: unknown}}>
type Props = {
  tickets: Ticket[]; orders: TicketOrders; busy: boolean; tx: (tr: string, en: string) => string
  formatQty: (value: number) => string; formatPx: (value: number) => string; formatUsd: (value: number) => string
  /** İşlem başına kâr/zarar için güncel fiyat ve yön. */
  price: number; side: string
  onSave: (ticketId: string, stop: number | null, target: number | null) => void
  onClose: (ticket: Ticket) => void
}

const parse = (text: string) => { const value = Number(text.trim().replace(',', '.')); return text.trim() === '' ? null : value > 0 ? value : NaN }

function Row({ticket, orders, busy, tx, formatQty, formatPx, formatUsd, price, side, onSave, onClose}: Omit<Props, 'tickets'> & {ticket: Ticket}) {
  const saved = orders[ticket.id]
  const [open, setOpen] = useState(false)
  const [stop, setStop] = useState(String(saved?.stop?.price ?? ''))
  const [target, setTarget] = useState(String(saved?.tp?.price ?? ''))
  const stopValue = parse(stop), targetValue = parse(target)
  const valid = !Number.isNaN(stopValue) && !Number.isNaN(targetValue)
  const changed = stopValue !== parse(String(saved?.stop?.price ?? '')) || targetValue !== parse(String(saved?.tp?.price ?? ''))
  const number = ticket.id.slice(1)
  const pnl = price > 0 ? (price - ticket.entry) * ticket.quantity * (side === 'SHORT' ? -1 : 1) : null
  const levels = [saved?.stop?.price ? `SL ${formatPx(Number(saved.stop.price))}` : '', saved?.tp?.price ? `TP ${formatPx(Number(saved.tp.price))}` : ''].filter(Boolean).join(' · ')
  return <div className="mmtTicket" data-open={open || undefined}>
    <div className="mmtTicketInfo"><b>#{number}</b><span>{formatQty(ticket.quantity)} @ {formatPx(ticket.entry)}</span>{levels && <small>{levels}</small>}</div>
    {pnl !== null && <strong data-tone={pnl >= 0 ? 'up' : 'down'}>{pnl >= 0 ? '+' : ''}{formatUsd(pnl)}</strong>}
    <button type="button" className="edit" aria-expanded={open} aria-label={`#${number} SL / TP`} onClick={() => setOpen(value => !value)}>SL/TP</button>
    <button type="button" className="x" disabled={busy} onClick={() => onClose(ticket)}>{tx('Kapat', 'Close')}</button>
    {open && <div className="mmtTicketEdit">
      <input inputMode="decimal" value={stop} placeholder="Stop (SL)" aria-label={`#${number} SL`} onChange={event => setStop(event.target.value)}/>
      <input inputMode="decimal" value={target} placeholder={tx('Hedef (TP)', 'Target (TP)')} aria-label={`#${number} TP`} onChange={event => setTarget(event.target.value)}/>
      <button type="button" className="save" disabled={busy || !valid || !changed} onClick={() => onSave(ticket.id, stopValue, targetValue)}>{tx('Kaydet', 'Save')}</button>
    </div>}
  </div>
}

export default function TicketRows({tickets, ...rest}: Props) {
  return <div className="mmtTickets"><h4>{rest.tx('İşlemler', 'Trades')} <i>{tickets.length}</i></h4>{tickets.slice(0, 20).map(ticket => {
    const saved = rest.orders[ticket.id]
    return <Row key={`${ticket.id}:${saved?.stop?.price ?? ''}:${saved?.tp?.price ?? ''}`} ticket={ticket} {...rest}/>
  })}</div>
}
