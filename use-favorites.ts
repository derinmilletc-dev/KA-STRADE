import {useCallback, useEffect, useState} from 'react'
import {FAVORITES_EVENT, readFavorites, toggleFavorite} from './favorites-store'

/** Takip listesi: sekmeler ve ekranlar arasında canlı kalır (aynı kayıt anahtarı). */
export function useFavorites(userId: string | null) {
  const [list, setList] = useState<string[]>(() => readFavorites(userId))
  useEffect(() => {
    const refresh = () => setList(readFavorites(userId))
    refresh()
    window.addEventListener(FAVORITES_EVENT, refresh); window.addEventListener('storage', refresh)
    return () => { window.removeEventListener(FAVORITES_EVENT, refresh); window.removeEventListener('storage', refresh) }
  }, [userId])
  const toggle = useCallback((symbol: string) => setList(toggleFavorite(userId, symbol)), [userId])
  return {favorites: list, toggle}
}
