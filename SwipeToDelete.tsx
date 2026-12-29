import {useRef, useState, type ReactNode} from 'react'
import {Trash2} from 'lucide-react'
/** Satırı sola kaydırınca siler (dokunmatik ve fare). Eşik geçilmezse yerine döner; kaydırma sonrası tıklama yok sayılır. */
export function SwipeToDelete({children,onDelete}:{children:ReactNode;onDelete:() => void}) {
  const start = useRef<{x:number;y:number;id:number}|null>(null)
  const moved = useRef(false)
  const startedAt = useRef(0)
  const offset = useRef(0)
  const front = useRef<HTMLDivElement>(null)
  const [dragging,setDragging] = useState(false)
  // Parmak hareketinde React yeniden çizmesin: konum doğrudan stile yazılır.
  const setDx = (value:number) => { offset.current = value; if (front.current) front.current.style.transform = value ? `translateX(${value}px)` : '' }
  const [leaving,setLeaving] = useState(false)
  const THRESHOLD = 88
  const finish = (commit:boolean) => {
    start.current = null
    setDragging(false)
    if (commit) { setLeaving(true); setDx(-480); window.setTimeout(onDelete,180) } else setDx(0)
  }
  return <div className={`v26NotificationSwipe${dragging ? ' dragging' : ''}${leaving ? ' leaving' : ''}`}
    onPointerDown={event => { if (event.button !== 0) return; start.current = {x:event.clientX,y:event.clientY,id:event.pointerId}; moved.current = false; startedAt.current = event.timeStamp }}
    onPointerMove={event => {
      const origin = start.current
      if (!origin || origin.id !== event.pointerId) return
      const deltaX = event.clientX - origin.x, deltaY = event.clientY - origin.y
      if (!moved.current && Math.abs(deltaY) * 1.5 > Math.abs(deltaX) && Math.abs(deltaY) > 6) { start.current = null; return }   // dikey kaydırma: liste kayar
      if (!moved.current && Math.abs(deltaX) > 10 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) { moved.current = true; setDragging(true); try { event.currentTarget.setPointerCapture(event.pointerId) } catch {} }
      if (moved.current) setDx(Math.min(0,deltaX))
    }}
    onPointerUp={event => {
      if (!start.current) return
      // Eşiği geçmek ya da sola hızlı bir fiske yeterli.
      const flick = offset.current <= -36 && -offset.current / Math.max(1,event.timeStamp - startedAt.current) > 0.5
      finish(offset.current <= -THRESHOLD || flick)
    }}
    onPointerCancel={() => finish(false)}
    onClickCapture={event => { if (moved.current) { event.preventDefault(); event.stopPropagation(); moved.current = false } }}
    onKeyDown={event => { if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); finish(true) } }}>
    <span className="v26NotificationSwipeBg" aria-hidden="true"><Trash2/>Sil</span>
    <div className="v26NotificationSwipeFg" ref={front}>{children}</div>
  </div>
}
