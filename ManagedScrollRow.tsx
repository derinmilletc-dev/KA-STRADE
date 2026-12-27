import {useEffect, useRef, useState, type ReactNode} from 'react'
import {ChevronLeft, ChevronRight} from 'lucide-react'

/** Yana kayan seçim çubuğu: devamı olan kenarda solma ve ok gösterir. */
export default function ManagedScrollRow({label, children}: {label: string; children: ReactNode}) {
  const row = useRef<HTMLDivElement | null>(null)
  const [more, setMore] = useState({left: false, right: false})
  const measure = () => {
    const el = row.current
    if (!el) return
    const left = el.scrollLeft > 2, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setMore(old => old.left === left && old.right === right ? old : {left, right})
  }
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  })
  const move = (direction: number) => row.current?.scrollBy({left: direction * row.current.clientWidth * 0.7, behavior: 'smooth'})
  return <div className={`mgScroll${more.left ? ' l' : ''}${more.right ? ' r' : ''}`}>
    <div className="mgChips" role="group" aria-label={label} ref={row} onScroll={measure}>{children}</div>
    {more.left && <button type="button" className="mgArrow left" aria-label="Önceki tutarlar" onClick={() => move(-1)}><ChevronLeft aria-hidden="true"/></button>}
    {more.right && <button type="button" className="mgArrow right" aria-label="Diğer tutarlar" onClick={() => move(1)}><ChevronRight aria-hidden="true"/></button>}
  </div>
}
