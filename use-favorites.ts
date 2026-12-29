import {useCallback, useEffect, useState} from 'react'
import {FAVORITES_EVENT, readFavorites, syncFavorites, toggleFavorite} from './favorites-store'
import {isGuest, requireLogin} from './guest-mode.ts'

/** Takip listesi: sekmeler ve ekranlar arasında canlı kalır (aynı kayıt anahtarı). */
export function useFavorites(userId: string | null) {
  const [list, setList] = useState<string[]>(() => readFavorites(userId))
  useEffect(() => {
    const refresh = () => setList(readFavorites(userId))
    refresh()
    void syncFavorites(userId, true)
    const pull = () => { if (document.visibilityState === 'visible') void syncFavorites(userId) }
    window.addEventListener(FAVORITES_EVENT, refresh); window.addEventListener('storage', refresh); window.addEventListener('focus', pull); document.addEventListener('visibilitychange', pull)
    return () => { window.removeEventListener(FAVORITES_EVENT, refresh); window.removeEventListener('storage', refresh); window.removeEventListener('focus', pull); document.removeEventListener('visibilitychange', pull) }
  }, [userId])
  const toggle = useCallback((symbol: string) => isGuest() ? requireLogin() : setList(toggleFavorite(userId, symbol)), [userId])
  return {favorites: list, toggle}
}
