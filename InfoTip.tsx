import {useEffect, useId, useRef, useState} from 'react'
import {helpFor} from './score-help'
import './info-tip.css'

/** Etiketin yanında küçük "?" düğmesi: üzerine gelince, odaklanınca veya dokununca tek cümlelik açıklama gösterir. */
export default function InfoTip({label, text}: {label?: string; text?: string}) {
  const content = text ?? (label ? helpFor(label) : null)
  const [open, setOpen] = useState(false)
  const id = useId()
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key) }
  }, [open])
  if (!content) return null
  return <span className="infoTip" ref={root} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
    <button type="button" className="infoTipButton" aria-label={label ? `${label}: açıklama` : 'Açıklama'} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={event => { event.stopPropagation(); setOpen(value => !value) }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>?</button>
    {open && <span role="tooltip" id={id} className="infoTipBubble">{content}</span>}
  </span>
}
