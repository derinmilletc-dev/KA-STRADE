import {lazy, useState, type ComponentType} from 'react'
import './page-loader.css'

// Sayfa geçişinde tek ve aynı bekleme görünümü: ortada küçük halka, yazı ve kart yok.
export function PageLoader() {
  return <div className="ktPageLoader" role="status" aria-label="Yükleniyor"><i/></div>
}

// Kodu önceden indirilebilen ekran: indiyse geçişte bekleme görünümü hiç çıkmaz.
export function preloadable<T extends ComponentType<any>>(factory: () => Promise<{default: T}>) {
  let ready: T | undefined
  let pending: Promise<{default: T}> | undefined
  const load = () => pending ??= factory().then(
    module => { ready = module.default; return module },
    error => { pending = undefined; throw error },
  )
  const Lazy = lazy(load)
  function Screen(props: any) {
    // Açık kalan ekran sonradan değişip sıfırlanmasın diye seçim bir kez yapılır.
    const [Component] = useState<ComponentType<any>>(() => ready ?? Lazy)
    return <Component {...props}/>
  }
  return Object.assign(Screen as unknown as T, {preload: () => { void load().catch(() => {}) }})
}
