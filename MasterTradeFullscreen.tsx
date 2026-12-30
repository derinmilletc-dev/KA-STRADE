import {createPortal} from 'react-dom'
import {useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode} from 'react'
import {Activity, X} from 'lucide-react'
import {createLandscapeController, type LandscapeController, type LandscapeSnapshot} from './master-trade-fullscreen'
import {currentLang} from './i18n'

const SERVER_SNAPSHOT: LandscapeSnapshot = {open: false, landscape: false, fullscreen: false, lock: 'none'}

/**
 * Yatay tam ekran durumu. Denetleyici bileşen başına bir kez kurulur; bileşen kalkınca tüm dinleyiciler,
 * ekran yönü kilidi ve tam ekran bırakılır. `escapeGuard` true dönerse Esc tam ekranı kapatmaz.
 */
export function useLandscapeFullscreen(escapeGuard: () => boolean) {
  const controller = useMemo<LandscapeController>(() => createLandscapeController(), [])
  const guard = useRef(escapeGuard)
  guard.current = escapeGuard
  useEffect(() => {
    controller.setEscapeGuard(() => guard.current())
    return () => controller.dispose()
  }, [controller])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, () => SERVER_SNAPSHOT)
  // iPhone Safari döndürme sonrası ilk anda eski (dik) yüksekliği bildirir; ekran önce yanlış boyda açılıp sonra düzelir.
  // Gerçek ölçüyü döndürme sırasında ve hemen sonrasında birkaç kez okuyup CSS değişkenine yazarız.
  useEffect(() => {
    if (!state.open) return
    const root = document.documentElement
    const measure = () => {
      const vv = window.visualViewport
      root.style.setProperty('--kfs-h', `${Math.round(vv?.height ?? window.innerHeight)}px`)
      root.style.setProperty('--kfs-w', `${Math.round(vv?.width ?? window.innerWidth)}px`)
    }
    measure()
    const timers = [60, 150, 300, 600, 1000, 1800].map(ms => window.setTimeout(measure, ms))
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
    window.visualViewport?.addEventListener('resize', measure)
    return () => {
      timers.forEach(window.clearTimeout)
      window.removeEventListener('resize', measure)
      window.removeEventListener('orientationchange', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      root.style.removeProperty('--kfs-h')
      root.style.removeProperty('--kfs-w')
    }
  }, [state.open])
  return {state, open: () => void controller.open(), close: controller.close}
}

/**
 * Tam ekran/uyarı açıkken arkadaki sayfa klavye odağı alamasın: seçilen öğenin atalarındaki tüm kardeşler `inert` olur,
 * kapanınca yalnız bizim eklediklerimiz geri alınır. `selector` null ise hiçbir şey yapılmaz.
 */
export function useIsolatedFocus(selector: string | null) {
  useEffect(() => {
    if (!selector) return
    const target = document.querySelector(selector)
    if (!target) return
    const changed: Element[] = []
    for (let node: Element | null = target; node && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling === node || sibling.hasAttribute('inert') || sibling.hasAttribute('data-inert-exempt') || ['SCRIPT', 'STYLE', 'LINK'].includes(sibling.tagName)) continue
        sibling.setAttribute('inert', '')
        changed.push(sibling)
      }
    }
    return () => changed.forEach(element => element.removeAttribute('inert'))
  }, [selector])
}

/**
 * Bir öğenin kapanışında kısa bir çıkış geçişi için gecikmeli kaldırma. `visible` false olunca `leaving` true olur ve öğe
 * `ms` sonra kalkar; azaltılmış harekette gecikme yoktur. Zamanlayıcı kalkışta/yeniden açılışta temizlenir.
 */
export function useExitTransition(visible: boolean, ms = 220) {
  const [mounted, setMounted] = useState(visible)
  useEffect(() => {
    if (visible) { setMounted(true); return }
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) { setMounted(false); return }
    const timer = setTimeout(() => setMounted(false), ms)
    return () => clearTimeout(timer)
  }, [visible, ms])
  return {mounted: visible || mounted, leaving: !visible && mounted}
}

/** Dikey modda gösterilen "telefonu yan çevir" uyarısı. İptal her zaman çıkış sağlar. `studio`: Analysis Studio'dan açıldı. */
export function RotateOverlay({onCancel, canAutoRotate, studio = false, leaving = false}: {onCancel: () => void; canAutoRotate: boolean; studio?: boolean; leaving?: boolean}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancel.current?.focus() }, [])
  const en = currentLang() === 'en'
  const overlay = <div className="kfsOverlay" data-leaving={leaving ? 'true' : undefined} aria-hidden={leaving || undefined} role="dialog" aria-modal="true" aria-labelledby="kfsRotateTitle" aria-describedby="kfsRotateText">
    <div className="kfsOverlayCard">
      <div className="kfsPhoneStage" aria-hidden="true"><div className="kfsPhone"><i/></div></div>
      <h2 id="kfsRotateTitle">{en ? 'Turn your phone sideways' : 'Telefonunu yan çevir'}</h2>
      <p id="kfsRotateText">{studio ? en ? 'Rotate your device to open Analysis Studio.' : 'Analiz Stüdyosu yatay ekranda açılır.' : en ? 'Switch to landscape for a wider trading chart.' : 'Daha geniş grafik için ekranı yatay tut.'}</p>
      {!canAutoRotate && <p className="kfsOverlayHint">{en ? 'If it does not rotate, turn on auto-rotate or turn your phone by hand.' : 'Dönmüyorsa otomatik döndürmeyi aç ya da telefonu elle çevir.'}</p>}
      <button ref={cancel} type="button" className="kfsCancel" onClick={onCancel}>{en ? 'Cancel' : 'Vazgeç'}</button>
    </div>
  </div>
  // Sayfanın dışına (body) çizilir: uzun sayfa, kaydırma ya da üst kutuların etkisi uyarının tam ekranı kaplamasını bozamaz.
  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body)
}

/** Sağdan açılan analiz paneli. Hep monte kalır (geçiş animasyonu için); kapalıyken `inert` olur. */
export function AnalysisDrawer({open, onClose, id, children}: {open: boolean; onClose: () => void; id: string; children: ReactNode}) {
  const close = useRef<HTMLButtonElement>(null)
  // onClose her çizimde yeni bir işlevdir. Dinleyici ona bağlı kurulursa Esc işlenirken yeniden kurulur ve ilk basış kaçar.
  const latestClose = useRef(onClose)
  latestClose.current = onClose
  useEffect(() => {
    if (!open) return
    // Panel açıkken Esc yalnız paneli kapatır; tam ekranı kapatmamak için üst bileşendeki escapeGuard true döner.
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') latestClose.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  return <aside id={id} className="kfsDrawer" data-open={open} aria-label="Analysis" aria-hidden={!open} inert={!open}>
    <div className="kfsDrawerInner">
      <header><h3>Analysis</h3><button ref={close} type="button" aria-label="Close analysis" title="Close analysis" onClick={onClose}><X aria-hidden="true"/></button></header>
      <div className="kfsDrawerBody">{children}</div>
    </div>
  </aside>
}
