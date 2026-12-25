import {useMemo, useState} from 'react'
import {ChevronDown, CreditCard, KeyRound, LineChart, MessageCircle, Search, ShieldCheck, UserRound, X} from 'lucide-react'
import SupportCard from './SupportCard'
import {SupportIcon} from './MenuIcons'
import {FAQ_CATEGORIES, FAQS, type FaqCategory} from './support-faq'
import './support-center.css'

const ICONS: Record<FaqCategory, typeof UserRound> = {account: UserRound, billing: CreditCard, binance: KeyRound, trading: LineChart, security: ShieldCheck}


export default function SupportCenter() {
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<'all' | FaqCategory>('all')
  const [open, setOpen] = useState<string | null>(null)
  const list = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr')
    return FAQS.filter(f => (cat === 'all' || f.category === cat) && (!q || `${f.q} ${f.a}`.toLocaleLowerCase('tr').includes(q)))
  }, [query, cat])
  const goContact = () => document.getElementById('support-contact')?.scrollIntoView({behavior: 'smooth', block: 'start'})
  return <div className="scWrap">
    <section className="scHero">
      <span className="scHeroIcon"><SupportIcon/></span>
      <div><h2>Nasıl yardımcı olabiliriz?</h2><p>Önce sıkça sorulan sorulara bak. Cevabı bulamazsan destek ekibine yaz.</p></div>
      <label className="scSearch"><Search/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Soru veya anahtar kelime ara" aria-label="Soru veya anahtar kelime ara"/>{query && <button type="button" aria-label="Aramayı temizle" onClick={() => setQuery('')}><X/></button>}</label>
    </section>

    <section className="scBlock">
      <h3><MessageCircle/>Sıkça sorulan sorular</h3>
      <div className="scCats" role="tablist">
        {FAQ_CATEGORIES.map(c => <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.label}</button>)}
      </div>
      <div className="scFaq">
        {list.map(f => {
          const Icon = ICONS[f.category]
          const isOpen = open === f.id
          return <article key={f.id} className={isOpen ? 'on' : ''}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)}><span><Icon/></span><b>{f.q}</b><ChevronDown/></button>
            {isOpen && <p>{f.a}</p>}
          </article>
        })}
        {!list.length && <div className="scEmpty"><b>Sonuç bulunamadı</b><p>Aradığın cevabı bulamadıysan sorunu aşağıdan destek ekibine yazabilirsin.</p><button type="button" onClick={goContact}>Destek ekibine yaz</button></div>}
      </div>
    </section>

    <section className="scBlock scContact" id="support-contact">
      <h3><SupportIcon/>Destek ekibine yaz</h3>
      <p className="scNote">Cevabı bulamadıysan konuyu seç, sorunu anlat ve gerekirse ekran görüntüsü ekle. Şifre veya gizli anahtar asla yazma.</p>
      <div className="scCard"><SupportCard/></div>
    </section>
  </div>
}
