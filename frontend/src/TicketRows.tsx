import {useState} from 'react'
import type {Ticket} from './master-manual-math'
import './ticket-rows.css'

export type TicketOrders = Record<string, {stop?: {price?: unknown}; tp?: {price?: unknown}}>
type Props = {
  tickets: Ticket[]; orders: TicketOrders; busy: boolean; tx: (tr: string, en: string) => string
  formatQty: (value: number) => string; formatPx: (value: number) => string
  onSave: (ticketId: string, stop: number | null, target: number | null) => void
  onClose: (ticket: Ticket) => void
}

const parse = (text: string) => { const value = Number(text.trim().replace(',', '.')); return text.trim() === '' ? null : value > 0 ? value : NaN }

function Row({ticket, orders, busy, tx, formatQty, formatPx, onSave, onClose}: Omit<Props, 'tickets'> & {ticket: Ticket}) {
  const saved = orders[ticket.id]
  const [stop, setStop] = useState(String(saved?.stop?.price ?? ''))
  const [target, setTarget] = useState(String(saved?.tp?.price ?? ''))
  const stopValue = parse(stop), targetValue = parse(target)
  const valid = !Number.isNaN(stopValue) && !Number.isNaN(targetValue)
  const changed = stopValue !== parse(String(saved?.stop?.price ?? '')) || targetValue !== parse(String(saved?.tp?.price ?? ''))
  return <div className="mmtTicket">
    <span>#{ticket.id.slice(1)} · {formatQty(ticket.quantity)} @ {formatPx(ticket.entry)}</span>
    <button type="button" className="x" disabled={busy} onClick={() => onClose(ticket)}>{tx('Kapat', 'Close')}</button>
    <input inputMode="decimal" value={stop} placeholder="SL" aria-label={`#${ticket.id.slice(1)} SL`} onChange={event => setStop(event.target.value)}/>
    <input inputMode="decimal" value={target} placeholder="TP" aria-label={`#${ticket.id.slice(1)} TP`} onChange={event => setTarget(event.target.value)}/>
    <button type="button" disabled={busy || !valid || !changed} onClick={() => onSave(ticket.id, stopValue, targetValue)}>{tx('Kaydet', 'Save')}</button>
  </div>
}

export default function TicketRows({tickets, ...rest}: Props) {
  return <div className="mmtTickets">{tickets.slice(0, 20).map(ticket => {
    const saved = rest.orders[ticket.id]
    return <Row key={`${ticket.id}:${saved?.stop?.price ?? ''}:${saved?.tp?.price ?? ''}`} ticket={ticket} {...rest}/>
  })}</div>
}
