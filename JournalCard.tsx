import {useEffect, useMemo, useState} from 'react'
import {BookOpen} from 'lucide-react'
import {currentLang} from './i18n'
import {JOURNAL_KEY, parseJournal, type JournalEntry} from './studio-quick-trade'
import {journalStats, matchOutcome, outcomeOf, type HistoryTrade} from './journal-match'
import './journal-card.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
const locale = () => currentLang() === 'en' ? 'en-US' : 'tr-TR'
const money = (value: number) => `${value > 0 ? '+' : ''}${value.toLocaleString(locale(), {minimumFractionDigits: 2, maximumFractionDigits: 2})} USDT`
const when = (ts: number) => new Date(ts).toLocaleString(locale(), {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})
const read = (): JournalEntry[] => { try { return parseJournal(localStorage.getItem(JOURNAL_KEY)) } catch { return [] } }
const SHOWN = 12

function Note({entry, onSave}: {entry: JournalEntry; onSave: (id: string, note: string) => void}) {
  const [text, setText] = useState(entry.note)
  useEffect(() => setText(entry.note), [entry.note])
  return <textarea className="jcNote" rows={1} maxLength={280} value={text} aria-label={L(`${entry.symbol} işlem notu`, `${entry.symbol} trade note`)}
    placeholder={L('Not: neden girdin, ne öğrendin?', 'Note: why you entered, what you learned?')} onChange={event => setText(event.target.value)} onBlur={() => { if (text !== entry.note) onSave(entry.id, text) }}/>
}

/** Performansım sayfası: Studio'dan açılan işlemlerin planı + borsa geçmişindeki gerçek sonucu yan yana. Kayıtlar bu tarayıcıda tutulur. */
export default function JournalCard({history}: {history: readonly HistoryTrade[]}) {
  const [entries, setEntries] = useState<JournalEntry[]>(read)
  const [all, setAll] = useState(false)
  useEffect(() => {
    const refresh = () => setEntries(read())
    window.addEventListener('storage', refresh); window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 5000)
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener('focus', refresh); window.clearInterval(timer) }
  }, [])
  const stats = useMemo(() => journalStats(entries, history), [entries, history])
  const saveNote = (id: string, note: string) => {
    const next = read().map(item => item.id === id ? {...item, note} : item)
    try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(next)) } catch { /* kayıt kapalı */ }
    setEntries(next)
  }
  const shown = all ? entries : entries.slice(0, SHOWN)
  const enough = stats.followed !== null && stats.against !== null && stats.followed.count >= 5 && stats.against.count >= 5
  return <section className="masterTradePanel journalCard widePanel" aria-label={L('İşlem günlüğüm', 'My trade journal')}>
    <div className="panelHeader"><div><span className="panelEyebrow">{L('GÜNLÜK', 'JOURNAL')}</span><h3><BookOpen aria-hidden="true"/> {L('İşlem günlüğüm', 'My trade journal')}</h3></div>{entries.length > 0 && <small>{entries.length}</small>}</div>
    {entries.length === 0
      ? <p className="jcEmpty">{L('Henüz kayıt yok. Studio’dan gönderdiğin her emir burada planı ve gerçek sonucuyla listelenir.', 'No entries yet. Every order you send from the Studio is listed here with its plan and real result.')}</p>
      : <>
        <dl className="jcStats">
          <div><dt>{L('Kayıt', 'Entries')}</dt><dd>{stats.total}</dd></div>
          <div><dt>{L('Sonucu bulunan', 'With result')}</dt><dd>{stats.matched}</dd></div>
          <div><dt>{L('Kazanç / Kayıp', 'Wins / Losses')}</dt><dd>{stats.wins} / {stats.losses}</dd></div>
        </dl>
        {enough && <p className="jcInsight">{L(`Analize uyduğun ${stats.followed!.count} işlemde toplam ${money(stats.followed!.pnl)}, uymadığın ${stats.against!.count} işlemde ${money(stats.against!.pnl)}. Bu küçük bir örnek; kesin bir sonuç sayılmaz.`, `On ${stats.followed!.count} trades that followed the analysis: ${money(stats.followed!.pnl)}; on ${stats.against!.count} that did not: ${money(stats.against!.pnl)}. A small sample, not a firm conclusion.`)}</p>}
        <ul className="jcList">{shown.map(entry => {
          const trade = matchOutcome(entry, history)
          const outcome = outcomeOf(trade)
          return <li key={entry.id} className="jcRow" data-side={entry.side} data-outcome={outcome.state}>
            <div className="jcTop"><b>{entry.symbol.replace(/USDT$/, '')}</b>
              <span className="jcTag">{entry.side === 'LONG' ? L('AL', 'BUY') : L('SAT', 'SELL')}</span>
              <span className="jcAcc" data-demo={entry.account === 'DEMO' || undefined}>{entry.account === 'DEMO' ? 'DEMO' : L('CANLI', 'LIVE')}</span>
              <time dateTime={new Date(entry.ts).toISOString()}>{when(entry.ts)}</time>
              <span className="jcResult">{outcome.state === 'PENDING' ? L('Sonuç bekleniyor', 'Result pending') : money(outcome.pnl ?? 0)}</span></div>
            <p className="jcPlan">{L('Plan', 'Plan')}: {entry.entry} · Stop {entry.stop} · TP1 {entry.tp1}{entry.rewardRisk !== null ? ` · R/Ö 1 : ${entry.rewardRisk.toFixed(1)}` : ''}{entry.followedAnalysis !== null ? ` · ${entry.followedAnalysis ? L('analizle uyumlu', 'with analysis') : L('analize ters', 'against analysis')}` : ''}</p>
            {trade?.closeReason && <p className="jcReason">{L('Kapanış nedeni', 'Closed by')}: {trade.closeReason}</p>}
            <Note entry={entry} onSave={saveNote}/>
          </li>
        })}</ul>
        {entries.length > SHOWN && <button type="button" className="jcMore" onClick={() => setAll(value => !value)}>{all ? L('Daha az göster', 'Show less') : L(`Tümünü göster (${entries.length})`, `Show all (${entries.length})`)}</button>}
        <p className="jcFine">{L('Kayıtlar yalnız bu tarayıcıda tutulur. Sonuç, aynı coin ve yönde açılış zamanı yakın olan borsa kaydıyla eşleştirilir; eşleşme yoksa sonuç gösterilmez.', 'Entries are kept in this browser only. The result is matched to the exchange record with the same coin and side opened at a similar time; with no match, no result is shown.')}</p>
      </>}
  </section>
}
