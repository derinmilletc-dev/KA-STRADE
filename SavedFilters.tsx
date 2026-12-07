import {Bookmark, BookmarkPlus, X} from 'lucide-react'
import {currentLang} from './i18n'
import type {SavedFilter} from './saved-filters'
import './analyst-upgrades.css'

/** Kayıtlı filtreler: aktif filtreyi kaydet, kayıtlıları tek tıkla aç; her birinin yanında şu an kaç coin eşleştiği görünür. */
export default function SavedFilters<T>({saved, counts, canSave, onSave, onApply, onRemove}: {saved: SavedFilter<T>[]; counts: Record<string, number>; canSave: boolean; onSave: () => void; onApply: (filters: T) => void; onRemove: (id: string) => void}) {
  const lang = currentLang()
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  if (!canSave && saved.length === 0) return null
  return <div className="svfRow" role="group" aria-label={L('Kayıtlı filtreler', 'Saved filters')}>
    {saved.map(item => <span className="svfChip" key={item.id}>
      <button type="button" className="svfApply" onClick={() => onApply(item.filters)} title={L('Filtreyi uygula', 'Apply filter')}><Bookmark aria-hidden="true"/>{item.name}<em>{counts[item.id] ?? 0}</em></button>
      <button type="button" className="svfDel" aria-label={L(`${item.name} filtresini sil`, `Delete filter ${item.name}`)} onClick={() => onRemove(item.id)}><X aria-hidden="true"/></button>
    </span>)}
    {canSave && <button type="button" className="svfSave" onClick={onSave}><BookmarkPlus aria-hidden="true"/>{L('Bu filtreyi kaydet', 'Save this filter')}</button>}
  </div>
}
