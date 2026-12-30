import { Component } from 'react'
import { isStorageError } from '../lib/storageHealth.js'

// Catches a crash anywhere in the app (a screen that throws, or the phone's
// database refusing to open) and shows a way back instead of a blank screen.
// Plain markup only: this has to work even when the rest of the app can't.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidUpdate(_props, prev) {
    if (this.state.error && !prev.error) this.heading?.focus()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const storage = isStorageError(error)
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg items-center px-4">
        <div className="state-box w-full rounded-3xl border border-line bg-card p-6 text-center">
          <svg className="state-art mx-auto" viewBox="0 0 160 96" aria-hidden="true" focusable="false">
            <path className="state-trace" d="M8 72H44L60 56H88" />
            <path className="state-trace" d="M104 56H112L128 40H152" />
            <path className="state-trace state-trace-2" d="M24 88H70L84 74H136" />
            <circle className="state-pad" cx="152" cy="40" r="5" />
            <circle className="state-pad" cx="136" cy="74" r="4" />
            <circle className="state-pad" cx="8" cy="72" r="4" />
            <path className="state-gap" d="M90 48l4 16M100 48l4 16" />
          </svg>
          <div role="alert">
            <h1 className="mt-2 font-display text-xl font-extrabold focus:outline-none" tabIndex={-1} ref={(el) => { this.heading = el }}>{storage ? 'This browser won’t let the app save' : 'Something went wrong'}</h1>
            <p className="mt-2 text-sm text-muted">
              {storage
                ? 'Money Leak Finder keeps everything on this phone, and the browser blocked that. Private browsing, low storage, or a full phone can cause this. Try a normal tab, or free up some space.'
                : 'Your saved money in and out is still on this phone. Reloading usually fixes it.'}
            </p>
          </div>
          <div className="mt-5 grid w-full gap-2.5">
            <button type="button" className="min-h-12 rounded-2xl bg-brand px-4 font-semibold text-white" onClick={() => location.reload()}>Reload the app</button>
            {!storage && (
              <button type="button" className="min-h-12 rounded-2xl border border-line bg-card-2 px-4 font-semibold text-ink" onClick={() => { history.replaceState(null, '', '#home'); this.setState({ error: null }) }}>Go back to Home</button>
            )}
          </div>
        </div>
      </main>
    )
  }
}
