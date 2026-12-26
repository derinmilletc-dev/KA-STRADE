import {useRef, useState, type ReactNode} from 'react'
import {Trash2} from 'lucide-react'
/** Satırı sola kaydırınca siler (dokunmatik ve fare). Eşik geçilmezse yerine döner; kaydırma sonrası tıklama yok sayılır. */
export function SwipeToDelete({children,onDelete}:{children:ReactNode;onDelete:() => void}) {
  const start = useRef<{x:number;y:number;id:number}|null>(null)
  const moved = useRef(false)
  const [dx,setDx] = useState(0)
  const [leaving,setLeaving] = useState(false)
  const THRESHOLD = 88
  const finish = (commit:boolean) => {
    start.current = null
    if (commit) { setLeaving(true); setDx(-480); window.setTimeout(onDelete,180) } else setDx(0)
  }
  return <div className={`v26NotificationSwipe${dx < 0 ? ' dragging' : ''}${leaving ? ' leaving' : ''}`}
    onPointerDown={event => { if (event.button !== 0) return; start.current = {x:event.clientX,y:event.clientY,id:event.pointerId}; moved.current = false }}
    onPointerMove={event => {
      const origin = start.current
      if (!origin || origin.id !== event.pointerId) return
      const deltaX = event.clientX - origin.x, deltaY = event.clientY - origin.y
      if (!moved.current && Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 8) { start.current = null; return }   // dikey kaydırma: liste kayar
      if (Math.abs(deltaX) > 8) { moved.current = true; try { event.currentTarget.setPointerCapture(event.pointerId) } catch {} }
      if (moved.current) setDx(Math.min(0,deltaX))
    }}
    onPointerUp={() => { if (start.current) finish(dx <= -THRESHOLD) }}
    onPointerCancel={() => finish(false)}
    onClickCapture={event => { if (moved.current) { event.preventDefault(); event.stopPropagation(); moved.current = false } }}
    onKeyDown={event => { if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); finish(true) } }}>
    <span className="v26NotificationSwipeBg" aria-hidden="true"><Trash2/>Sil</span>
    <div className="v26NotificationSwipeFg" style={{transform:`translateX(${dx}px)`}}>{children}</div>
  </div>
}
