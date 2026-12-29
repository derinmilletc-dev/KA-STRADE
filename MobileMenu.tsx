import {useEffect, useState} from 'react'
import {ArrowRight, BarChart3, ChartPie, X} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import {SupportIcon} from './MenuIcons'
import {useMemberAccess} from './premium-access'
import './mobile-menu.css'
import './guest.css'
import LanguageToggle from './LanguageToggle'
import {isGuest, requireLogin} from './guest-mode'

type Target = 'performance' | 'managed' | 'kais' | 'support' | 'billing'
type Props = {instagramUrl: string; showPerformance: boolean; onNavigate: (target: Target) => void; onClose: () => void}

let cachedPlan: string | undefined

const InstagramIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".6"/></svg>

export default function MobileMenu({instagramUrl, showPerformance, onNavigate, onClose}: Props) {
  const {ready, premium, freeTrial, owner} = useMemberAccess()
  const [plan, setPlan] = useState(cachedPlan)
  const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`${API_BASE}/v22/subscription`, {signal: controller.signal})
      .then(async response => response.ok ? await response.json() as {plan?: string} : null)
      .then(value => { if (value?.plan) { cachedPlan = value.plan; setPlan(value.plan) } })
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  const planName = !ready ? '—'
    : owner ? 'Master Trade'
    : freeTrial ? L('Ücretsiz deneme', 'Free trial')
    : !premium ? L('Ücretsiz plan', 'Free plan')
    : plan === 'SMART_TRADE' ? 'Smart Trade' : 'Master Trade'

  return <section className="kmSheet" role="dialog" aria-modal="true" aria-label={L('Menü', 'Menu')} data-i18n-skip>
    <header>
      <i aria-hidden="true"/>
      <button type="button" className="kmClose" aria-label={L('Menüyü kapat', 'Close menu')} onClick={onClose}><X/></button>
    </header>
    {isGuest() ? <button type="button" className="kmPlan" onClick={requireLogin}>
      <span><small>{L('Hesap', 'Account')}</small><b>{L('Giriş yap / Üye ol', 'Sign in / Create account')}</b></span><em><ArrowRight/></em>
    </button> : <button type="button" className="kmPlan" onClick={() => onNavigate('billing')}>
      <span><small>{L('Planın', 'Your plan')}</small><b>{planName}</b></span>
      <em>{premium && !freeTrial ? L('Yönet', 'Manage') : L('Yükselt', 'Upgrade')}<ArrowRight/></em>
    </button>}
    <nav className="kmDock">
      {showPerformance && <button type="button" onClick={() => onNavigate('performance')}><BarChart3/>{L('Performans', 'Performance')}</button>}
      {isGuest() ? <button type="button" onClick={() => onNavigate('billing')}><ChartPie/>{L('Paketler', 'Plans')}</button>
        : <button type="button" onClick={() => onNavigate('managed')}><ChartPie/>Manage Me</button>}
      <button type="button" onClick={() => onNavigate('kais')}><img src="/kais-coin.webp" alt="" width={26} height={26}/>KAIS Coin</button>
      <button type="button" onClick={() => onNavigate('support')}><SupportIcon/>{L('Destek', 'Support')}</button>
      <a href={instagramUrl} target="_blank" rel="noopener noreferrer" aria-label={L('KAISTRADE Instagram hesabını aç: @kaistrade_', 'Open the KAISTRADE Instagram account: @kaistrade_')} onClick={onClose}><InstagramIcon/>Instagram</a>
    </nav>
    {isGuest() && <div className="kmLang"><LanguageToggle/></div>}
  </section>
}
