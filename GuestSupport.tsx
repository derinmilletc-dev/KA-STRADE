import {useState} from 'react'
import {ChevronDown, CreditCard, Info, LineChart, Mail, Search, ShieldCheck, Smartphone, UserRound, X} from 'lucide-react'
import {GUEST_CATEGORIES, GUEST_FAQS, GUEST_TOP, type GuestCategory} from './support-faq-guest'
import {requireLogin} from './guest-mode'
import {currentLang} from './i18n'
import './support-card.css'
import './support-center.css'

const ICONS: Record<GuestCategory, typeof Info> = {start: Info, join: UserRound, billing: CreditCard, trading: LineChart, security: ShieldCheck, app: Smartphone}
const MAIL = 'privacykais@gmail.com'

/** Giriş yapmamış kişinin destek ekranı: ziyaretçi soruları; talep formu yerine üyelik ve e-posta. */
export default function GuestSupport() {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<'all' | GuestCategory>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const lower = (text: string) => text.toLocaleLowerCase(lang)
  const q = lower(query.trim())
  const list = !q && !all ? GUEST_FAQS.filter(f => GUEST_TOP.includes(f.id))
    : GUEST_FAQS.filter(f => (q || cat === 'all' || f.category === cat) && (!q || lower(`${f[lang].q} ${f[lang].a}`).includes(q)))
  return <div className="scWrap" data-i18n-skip>
    <section className="accountCard" id="support-card">
      <label className="scSearch"><Search aria-hidden="true"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder={L('Soru veya anahtar kelime ara', 'Search a question or keyword')} aria-label={L('Soru veya anahtar kelime ara', 'Search a question or keyword')}/>{query && <button type="button" aria-label={L('Aramayı temizle', 'Clear search')} onClick={() => setQuery('')}><X/></button>}</label>
      <section className="scBlock">
        <h3>{L('Sıkça sorulan sorular', 'Frequently asked questions')}</h3>
        {all && !q && <div className="scCats" role="tablist">
          {GUEST_CATEGORIES.map(c => <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c[lang]}</button>)}
        </div>}
        <div className="scFaq">
          {list.map(f => {
            const isOpen = open === f.id
            const Icon = ICONS[f.category]
            return <article key={f.id} className={isOpen ? 'on' : ''}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)}><span><Icon aria-hidden="true"/></span><b>{f[lang].q}</b><ChevronDown aria-hidden="true"/></button>
              {isOpen && <p>{f[lang].a}</p>}
            </article>
          })}
          {!list.length && <div className="scEmpty"><b>{L('Sonuç bulunamadı', 'No results')}</b><p>{L('Sorunu bize e-postayla yazabilirsin.', 'You can email us your question.')}</p></div>}
        </div>
        {!q && <button type="button" className="scMore" aria-expanded={all} onClick={() => { setAll(value => !value); setCat('all') }}>{all ? L('Daha az göster', 'Show less') : L('Tümünü gör', 'See all')}</button>}
      </section>
      <div className="spAsk">
        <span><b>{L('Cevabını bulamadın mı?', "Didn't find your answer?")}</b><small><a href={`mailto:${MAIL}`} style={{color: '#34d399'}}><Mail size={14} aria-hidden="true"/> {MAIL}</a></small></span>
        <button type="button" className="spOpen" onClick={requireLogin}><UserRound aria-hidden="true"/>{L('Giriş yap veya üye ol', 'Sign in or sign up')}</button>
      </div>
    </section>
  </div>
}
