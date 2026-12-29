import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronRight, X} from 'lucide-react'
import './platform-connect.css'

export type PlatformItem = {key: 'binance' | 'coinbase' | 'wallet' | 'virtual'; name: string; note?: string; onPick: () => void; testId?: string; stay?: boolean}

type Props = {title: string; closeLabel: string; items: PlatformItem[]; open: boolean; onOpenChange: (open: boolean) => void; row?: boolean}

/** Platform seçimi: alttan açılan pencere. `row` verilirse onu açan tek satır da çizilir. */
export default function PlatformConnect({title, closeLabel, items, open, onOpenChange: setOpen, row = false}: Props) {
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, setOpen])
  return <>
    {row && <button type="button" className="pcRow" data-testid="home-platforms" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <b>{title}</b>
      <ChevronRight aria-hidden="true"/>
    </button>}
    {open && createPortal(<div className="pcBack" data-i18n-skip="" onClick={() => setOpen(false)}>
      <div className="pcSheet" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
        <header><h2>{title}</h2><button type="button" className="pcClose" aria-label={closeLabel} onClick={() => setOpen(false)}><X aria-hidden="true"/></button></header>
        {items.map(item => <button type="button" key={item.key} className="pcItem" data-testid={item.testId} onClick={() => { if (!item.stay) setOpen(false); item.onPick() }}>
          <b>{item.name}</b>
          {item.note && <small aria-live="polite">{item.note}</small>}
          <ChevronRight aria-hidden="true"/>
        </button>)}
      </div>
    </div>, document.body)}
  </>
}
