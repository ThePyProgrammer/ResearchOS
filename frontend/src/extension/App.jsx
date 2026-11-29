import { useEffect, useState } from 'react'
import { useTheme } from '../context/ThemeContext'
import { captureActivePage } from './capture'
import { DEFAULT_SETTINGS, TYPE_META, detectSource, normalizeBase, permissionOrigin, sourceFromPage } from './core'
import Icon from './Icon'

async function command(type, values = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...values })
  if (!result?.ok) throw new Error(result?.error || 'The extension could not respond. Reload it from chrome://extensions and try again.')
  return result.data
}

function openTab(url) { chrome.tabs.create({ url }) }

function Connection({ settings, onConnected, onBack, busy }) {
  const [backendUrl, setBackendUrl] = useState(settings.backendUrl)
  const [frontendUrl, setFrontendUrl] = useState(settings.frontendUrl)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')

  async function connect(event) {
    event.preventDefault()
    setError('')
    setConnecting(true)
    try {
      const backend = normalizeBase(backendUrl).replace(/\/api$/, '')
      const frontend = normalizeBase(frontendUrl)
      // This must be called directly in the submit gesture, before any await.
      const permitted = await chrome.permissions.request({ origins: [permissionOrigin(backend)] })
      if (!permitted) throw new Error('Allow access to your ResearchOS server to connect. You can try again below.')
      const connected = await command('CONNECT', { settings: { backendUrl: backend, frontendUrl: frontend } })
      onConnected(connected)
    } catch (err) { setError(err.message) }
    finally { setConnecting(false) }
  }

  return <section className="p-5">
    {settings.connected && <button className="mb-4 flex items-center gap-1.5 text-xs text-slate-500 hover:text-blue-600" onClick={onBack}><Icon name="back" />Back to capture</button>}
    <div className="mb-5">
      <h1 className="text-lg font-semibold tracking-tight text-slate-900">Connect your workspace</h1>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">Send what you find straight to your ResearchOS library.</p>
    </div>
    <form onSubmit={connect} className="space-y-4">
      <label className="block text-xs font-medium text-slate-700">Backend address
        <input className="field mt-1.5" type="url" required value={backendUrl} onChange={event => setBackendUrl(event.target.value)} placeholder="http://localhost:8000" disabled={connecting || busy} />
        <span className="mt-1.5 block text-[11px] font-normal leading-relaxed text-slate-500">The API server used by your ResearchOS app.</span>
      </label>
      <label className="block text-xs font-medium text-slate-700">App address
        <input className="field mt-1.5" type="url" required value={frontendUrl} onChange={event => setFrontendUrl(event.target.value)} placeholder="http://localhost:5173" disabled={connecting || busy} />
        <span className="mt-1.5 block text-[11px] font-normal text-slate-500">Used to open saved items in ResearchOS.</span>
      </label>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs leading-relaxed text-red-700">{error}</p>}
      <button className="primary w-full" type="submit" disabled={connecting || busy}>{connecting ? <span className="spinner" /> : <Icon name="hub" />}{connecting ? 'Connecting…' : 'Connect to ResearchOS'}</button>
    </form>
    <p className="mt-5 text-[11px] leading-relaxed text-slate-500">Uses your existing ResearchOS backend. Your database credentials stay on the server. Chrome will ask for access to the server you choose.</p>
  </section>
}

function JobResult({ job }) {
  if (!job || job.status === 'saving') return null
  const success = job.status === 'saved'
  const duplicate = job.status === 'duplicate'
  const title = success ? 'Saved to Inbox' : duplicate ? 'Already in your library' : job.status === 'uncertain' ? 'Check your Inbox' : 'Could not save'
  return <div role={success || duplicate ? 'status' : 'alert'} className={`rounded-xl border p-3 ${success ? 'border-green-200 bg-green-50' : duplicate || job.status === 'uncertain' ? 'border-amber-200 bg-amber-50' : 'border-red-200 bg-red-50'}`}>
    <div className="flex items-start gap-2.5">
      <Icon name={success ? 'check' : 'warning'} className={`mt-0.5 ${success ? 'text-green-600' : duplicate || job.status === 'uncertain' ? 'text-amber-600' : 'text-red-600'}`} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-900">{title}</p>
        <p className="mt-1 break-words text-xs leading-relaxed text-slate-600">{job.error || job.title}</p>
        {duplicate && <p className="mt-1 text-[11px] leading-relaxed text-slate-500">The existing item and its reading status were kept.</p>}
        {success && <p className="mt-1 text-[11px] text-slate-500">{job.libraryName} / Inbox</p>}
        {job.url && <button className="mt-2 flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline" onClick={() => openTab(job.url)}>Open in ResearchOS<Icon name="external" className="!h-3 !w-3" /></button>}
      </div>
    </div>
  </div>
}

export default function App() {
  const { mode: theme, setMode: setTheme } = useTheme()
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [showSettings, setShowSettings] = useState(false)
  const [loading, setLoading] = useState(true)
  const [libraries, setLibraries] = useState([])
  const [libraryId, setLibraryId] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [mode, setMode] = useState('auto')
  const [page, setPage] = useState(null)
  const [pageSource, setPageSource] = useState(null)
  const [job, setJob] = useState(null)
  const [recent, setRecent] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [libraryError, setLibraryError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const busy = submitting || job?.status === 'saving'
  const detected = detectSource(identifier)
  const effectiveType = mode === 'auto' ? detected?.type : mode
  const meta = TYPE_META[effectiveType]

  useEffect(() => {
    let alive = true
    async function start() {
      try {
        const captureId = new URLSearchParams(window.location.search).get('capture')
        const captureRequest = captureId !== null
          ? command('GET_CONTEXT_CAPTURE', { id: captureId }).catch(err => ({ identifier: '', error: err.message }))
          : captureActivePage().then(currentPage => ({
            page: currentPage,
            source: currentPage ? sourceFromPage(currentPage) : null,
          })).catch(() => ({}))
        const [state, capture] = await Promise.all([command('GET_STATE'), captureRequest])
        if (!alive) return
        setSettings(state.settings)
        setLibraryId(state.settings.libraryId)
        setRecent(state.recent || [])
        const source = capture.source
        setPage(capture.page)
        setPageSource(source)
        if (capture.error) setError(capture.error)
        if (state.job?.status === 'saving' && captureId === null) {
          setIdentifier(state.job.identifier)
          setLibraryId(state.job.libraryId)
          setJob(state.job)
        } else {
          setIdentifier(capture.identifier ?? source?.identifier ?? '')
          if (state.job && (state.job.status === 'saving' || state.job.identifier === (capture.identifier ?? source?.identifier) ||
            (captureId === null && ['error', 'uncertain'].includes(state.job.status)))) setJob(state.job)
        }
        if (state.settings.connected) {
          try {
            const libs = await command('LIBRARIES')
            if (alive) setLibraries(libs)
          } catch (err) { if (alive) setLibraryError(err.message) }
        }
      } catch (err) { if (alive) setError(err.message) }
      finally { if (alive) setLoading(false) }
    }
    start()
    const onStorage = (changes, area) => {
      if (area !== 'local') return
      if (changes.job) setJob(changes.job.newValue || null)
      if (changes.recent) setRecent(changes.recent.newValue || [])
    }
    chrome.storage.onChanged.addListener(onStorage)
    return () => { alive = false; chrome.storage.onChanged.removeListener(onStorage) }
  }, [])

  async function refreshLibraries() {
    setRefreshing(true)
    setLibraryError('')
    try { setLibraries(await command('LIBRARIES')) }
    catch (err) { setLibraryError(err.message) }
    finally { setRefreshing(false) }
  }

  function editIdentifier(value) {
    setIdentifier(value)
    setJob(null)
    setError('')
  }

  async function save(event) {
    event.preventDefault()
    if (busy || !identifier.trim()) return
    setSubmitting(true)
    setError('')
    setJob(null)
    try { setJob(await command('SAVE', { identifier, mode, libraryId })) }
    catch (err) { setError(err.message) }
    finally { setSubmitting(false) }
  }

  function connected(result) {
    if (result.settings.backendUrl !== settings.backendUrl) setRecent([])
    setSettings(result.settings)
    setLibraryId(result.settings.libraryId)
    setLibraries(result.libraries)
    setJob(null)
    setShowSettings(false)
    setError('')
    setLibraryError('')
  }

  return <div className="flex min-h-[440px] flex-col bg-white text-slate-700">
    <header className="flex items-center justify-between bg-sidebar px-5 py-4 text-white">
      <div className="flex items-center gap-2.5"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500"><Icon name="hub" className="!h-5 !w-5" /></div><span className="text-base font-semibold tracking-tight">ResearchOS</span></div>
      <span className="rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-medium uppercase tracking-widest text-white/70">Web clipper</span>
    </header>
    {loading ? <div className="flex flex-1 items-center justify-center gap-2 p-12 text-xs text-slate-500" role="status"><span className="spinner text-blue-600" />Opening your workspace…</div> : showSettings || !settings.connected ?
      <><Connection settings={settings} onConnected={connected} onBack={() => setShowSettings(false)} busy={busy} />{error && <p role="alert" className="px-5 pb-4 text-xs text-red-600">{error}</p>}</> :
      <main className="space-y-4 p-5">
        <div><h1 className="text-lg font-semibold tracking-tight text-slate-900">Save to Inbox</h1><p className="mt-1 text-xs text-slate-500">Keep a paper, a page, or your next idea.</p></div>
        {pageSource && <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <span className={`mt-0.5 rounded-lg p-2 ${TYPE_META[pageSource.type].bg} ${TYPE_META[pageSource.type].color}`}><Icon name={TYPE_META[pageSource.type].icon} /></span>
          <div className="min-w-0 flex-1"><p className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{pageSource.reason}</p><p className="mt-1 line-clamp-2 break-words text-xs font-medium leading-relaxed text-slate-800">{page?.title || pageSource.identifier}</p><button className="mt-1 text-[11px] font-medium text-blue-600 hover:underline disabled:opacity-50" disabled={busy} onClick={() => { editIdentifier(pageSource.identifier); setMode('auto') }}>{pageSource.buttonLabel || 'Use this page'}</button></div>
        </div>}
        <form onSubmit={save} className="space-y-4" aria-label="Save to Inbox">
          <div>
            <div className="mb-2 flex items-center justify-between"><label htmlFor="identifier" className="text-xs font-medium text-slate-700">DOI, arXiv ID, or URL</label>{detected && <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${TYPE_META[detected.type].bg} ${TYPE_META[detected.type].color}`}>{detected.label}</span>}</div>
            <textarea id="identifier" className="field resize-none leading-relaxed" rows={3} value={identifier} disabled={busy} onChange={event => editIdentifier(event.target.value)} placeholder="Paste a DOI, paper link, website, or GitHub repository…" spellCheck={false} />
            <fieldset className="mt-2 flex gap-1 rounded-lg bg-slate-100 p-1" disabled={busy}><legend className="sr-only">Save as</legend>{['auto', 'paper', 'website', 'github'].map(value => <label key={value} className={`flex flex-1 cursor-pointer items-center justify-center rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${mode === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}><input className="sr-only" type="radio" name="item-type" value={value} checked={mode === value} onChange={() => { setMode(value); setJob(null); setError('') }} /><span>{value === 'auto' ? 'Auto' : TYPE_META[value].label}</span></label>)}</fieldset>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between"><label htmlFor="library" className="text-[10px] font-medium uppercase tracking-wider text-slate-500">Save to library</label><button type="button" aria-label="Refresh libraries" className="rounded text-slate-400 hover:text-blue-600 disabled:opacity-50" onClick={refreshLibraries} disabled={busy || refreshing}><Icon name="refresh" className={refreshing ? 'animate-spin' : ''} /></button></div>
            <div className="flex items-center gap-2"><select id="library" className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-xs text-slate-800" disabled={busy || !libraries.length} value={libraryId} onChange={event => { setLibraryId(event.target.value); setJob(null); setError('') }}><option value="" disabled>Choose a library</option>{libraryId && !libraries.some(lib => lib.id === libraryId) && <option value={libraryId} disabled>Library unavailable — choose another</option>}{libraries.map(lib => <option key={lib.id} value={lib.id}>{lib.name}</option>)}</select><span className="flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1.5 text-[11px] font-medium text-blue-600"><Icon name="inbox" className="!h-3.5 !w-3.5" />Inbox</span></div>
            {libraryError && <p role="alert" className="mt-2 text-[11px] leading-relaxed text-red-600">{libraryError}</p>}
            {!libraryError && !libraries.length && <p className="mt-2 text-[11px] text-slate-500">Create a library in ResearchOS, then refresh.</p>}
          </div>
          {error && !job?.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs leading-relaxed text-red-700">{error}</p>}
          <JobResult job={job} />
          <button type="submit" className="primary w-full" disabled={busy || !detected || !libraries.some(lib => lib.id === libraryId) || Boolean(libraryError)}>{busy ? <span className="spinner" /> : <Icon name="inbox" />}{busy ? 'Saving to Inbox…' : job?.status === 'saved' ? 'Save again' : 'Save to Inbox'}{!busy && <Icon name="arrow" className="ml-auto" />}</button>
          {busy && <p className="text-center text-[11px] text-slate-500">You can close this popup while ResearchOS imports the item.</p>}
          {!busy && meta && <p className="text-center text-[11px] text-slate-500">{meta.label} metadata is fetched by ResearchOS.</p>}
        </form>
        {recent.length > 0 && <section className="border-t border-slate-200 pt-3"><h2 className="mb-2 text-[10px] font-medium uppercase tracking-wider text-slate-500">Recently captured</h2><div className="space-y-1">{recent.slice(0, 3).map(entry => <button key={entry.id} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-2 text-left hover:bg-slate-50" onClick={() => openTab(entry.url)}><Icon name={TYPE_META[entry.type]?.icon} className={TYPE_META[entry.type]?.color} /><span className="min-w-0 flex-1 truncate text-xs text-slate-700">{entry.title}</span><Icon name="external" className="!h-3 !w-3 text-slate-400" /></button>)}</div></section>}
      </main>}
    <footer className="mt-auto flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
      <button aria-label="Connection settings" title="Connection settings" className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500 hover:text-blue-600 disabled:opacity-50" onClick={() => setShowSettings(true)} disabled={loading || busy}><Icon name="settings" className="!h-3.5 !w-3.5" /><span className="truncate">{settings.connected ? 'Connected' : 'Connection settings'}</span>{settings.connected && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}</button>
      <select aria-label="Color theme" className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600" value={theme} onChange={event => setTheme(event.target.value)}><option value="system">System theme</option><option value="light">Light theme</option><option value="dark">Dark theme</option></select>
    </footer>
  </div>
}
