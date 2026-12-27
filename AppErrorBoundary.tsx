import { Component, type ErrorInfo, type ReactNode } from 'react'
import { CircleAlert, Sparkles } from 'lucide-react'
import './app-error.css'
import { reportClientError } from './api'
import { isStaffView, isStaleBuildError, reloadForNewVersion } from './error-visibility'

type Props = { children:ReactNode }
type State = { failed:boolean; message:string; stale:boolean }

export default class AppErrorBoundary extends Component<Props,State> {
  state:State = {failed:false,message:'',stale:false}

  static getDerivedStateFromError(error:unknown):State {
    return {
      failed:true,
      stale:isStaleBuildError(error),
      message:error instanceof Error ? error.message : 'Beklenmeyen bir ekran hatası oluştu.',
    }
  }

  componentDidCatch(error:unknown, info:ErrorInfo) {
    console.error('ProTreBot güvenli ekran koruması', error, info.componentStack)
    if (isStaleBuildError(error) && reloadForNewVersion()) return
    reportClientError(error, {componentStack:info.componentStack})
  }

  private recover = () => {
    this.setState({failed:false,message:'',stale:false})
    window.location.reload()
  }

  render() {
    if (!this.state.failed) return this.props.children
    const stale = this.state.stale
    return <main className="appRecoveryShell errScreen" role="alert">
      <section className="errCard">
        <span className="errIcon" aria-hidden="true">{stale ? <Sparkles size={26} strokeWidth={1.8}/> : <CircleAlert size={26} strokeWidth={1.8}/>}</span>
        <h1>{stale ? 'Site güncellendi' : 'Sayfa açılamadı'}</h1>
        <p className="errText">{stale ? 'Yenilemen yeterli.' : 'Hesabın ve işlemlerin güvende.'}</p>
        <button className="errBtn" type="button" onClick={this.recover}>Yenile</button>
        {isStaffView() && <details className="appRecoveryDetails errDetails">
          <summary>Teknik ayrıntılar (yalnızca yönetici)</summary>
          <pre>{this.state.message || 'Veri yeniden istenecek.'}</pre>
        </details>}
      </section>
    </main>
  }
}
