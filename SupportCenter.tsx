import {useMemo, useState} from 'react'
import {ChevronDown, CreditCard, KeyRound, LineChart, Search, ShieldCheck, UserRound, Users, X} from 'lucide-react'
import SupportCard from './SupportCard'
import {FAQ_CATEGORIES, FAQS, type Faq, type FaqCategory} from './support-faq'
import {translateText} from './i18n'
import './support-center.css'

const ICONS: Record<FaqCategory, typeof UserRound> = {account: UserRound, billing: CreditCard, binance: KeyRound, trading: LineChart, security: ShieldCheck, managed: Users}
// En sık sorulanlar; gerisi "Tümünü gör" ile açılır.
const TOP = ['f12', 'f14', 'f9', 'f6']

export default function SupportCenter() {
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<'all' | FaqCategory>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [writing, setWriting] = useState(false)
  const q = query.trim().toLocaleLowerCase('tr')
  const list = useMemo(() => {
    if (!q && !all) return TOP.map(id => FAQS.find(f => f.id === id)).filter((f): f is Faq => Boolean(f))
    return FAQS.filter(f => (q || cat === 'all' || f.category === cat) && (!q || `${f.q} ${f.a} ${translateText(f.q)} ${translateText(f.a)}`.toLocaleLowerCase('tr').includes(q)))
  }, [q, cat, all])
  const search = <label className="scSearch"><Search aria-hidden="true"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Soru veya anahtar kelime ara" aria-label="Soru veya anahtar kelime ara"/>{query && <button type="button" aria-label="Aramayı temizle" onClick={() => setQuery('')}><X/></button>}</label>
  const faq = <section className="scBlock">
    <h3>Sıkça sorulan sorular</h3>
    {all && !q && <div className="scCats" role="tablist">
      {FAQ_CATEGORIES.map(c => <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.label}</button>)}
    </div>}
    <div className="scFaq">
      {list.map(f => {
        const isOpen = open === f.id
        const Icon = ICONS[f.category]
        return <article key={f.id} className={isOpen ? 'on' : ''}>
          <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)}><span><Icon aria-hidden="true"/></span><b>{f.q}</b><ChevronDown aria-hidden="true"/></button>
          {isOpen && <p>{f.a}</p>}
        </article>
      })}
      {!list.length && <div className="scEmpty"><b>Sonuç bulunamadı</b><p>Sorunu destek ekibine yazabilirsin.</p></div>}
    </div>
    {!q && <button type="button" className="scMore" aria-expanded={all} onClick={() => { setAll(value => !value); setCat('all') }}>{all ? 'Daha az göster' : 'Tümünü gör'}</button>}
  </section>
  return <div className="scWrap">
    <SupportCard search={search} faq={faq} writing={writing} setWriting={setWriting}/>
  </div>
}
