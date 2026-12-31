import { useEffect, useState } from 'react'
import { useTheme } from '../context/ThemeContext'
import { captureActivePage } from './capture'
import { DEFAULT_SETTINGS, TYPE_META, detectSource, normalizeBase, permissionOrigin, sourceFromPage } from './core'
import { annotationNeedsAction, collectionOptions } from './annotations'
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

function OrganizationFields({ open, onToggle, busy, collectionState, collectionIds, onCollections, tags, onTags, note, onNote, onRefresh }) {
  const tagCount = new Set(tags.split(',').map(tag => tag.trim()).filter(Boolean)).size
  const summary = [
    collectionIds.length ? `${collectionIds.length} collection${collectionIds.length === 1 ? '' : 's'}` : '',
    tagCount ? `${tagCount} tag${tagCount === 1 ? '' : 's'}` : '',
    note.trim() ? 'note' : '',
  ].filter(Boolean).join(' · ')
  return <section className="rounded-xl border border-slate-200 p-3">
    <button type="button" aria-expanded={open} aria-controls="capture-organization" className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-700" onClick={onToggle}>
      <span>Organize &amp; add a note <span className="font-normal text-slate-500">{!open && summary ? `(${summary})` : '(optional)'}</span></span><span aria-hidden="true">{open ? '−' : '+'}</span>
    </button>
    {open && <div id="capture-organization" className="mt-3 space-y-3">
      <fieldset className="relative" disabled={busy}>
        <legend className="text-xs font-medium text-slate-700">Collections</legend>
        <button type="button" aria-label="Refresh collections" className="absolute -top-4 right-0 text-slate-500 hover:text-blue-600" onClick={onRefresh} disabled={busy || collectionState.loading}><Icon name="refresh" /></button>
        {collectionState.loading ? <p className="mt-2 text-xs text-slate-500">Loading collections…</p> : collectionState.error ?
          <p role="alert" className="mt-2 text-xs text-red-600">{collectionState.error}</p> : collectionState.collections.length ?
          <div className="mt-2 overflow-hidden rounded-lg bg-slate-50">
            <div className="collection-scroll max-h-36 space-y-1 overflow-y-auto p-2">
              {collectionOptions(collectionState.collections).map(option => <label key={option.id} className="flex items-start gap-2 rounded p-1 text-xs text-slate-700">
                <input type="checkbox" className="mt-0.5 shrink-0 accent-blue-600" checked={collectionIds.includes(option.id)} onChange={event => { const checked = event.target.checked; onCollections(current => checked ? [...current, option.id] : current.filter(id => id !== option.id)) }} />
                <span className="break-words">{option.label}</span>
              </label>)}
            </div>
          </div> : <p className="mt-2 text-xs text-slate-500">No collections in this library.</p>}
        {collectionState.error && collectionIds.length > 0 && <button type="button" className="mt-2 text-xs text-blue-600 hover:underline" onClick={() => onCollections([])}>Clear selected collections</button>}
      </fieldset>
      <label className="block text-xs font-medium text-slate-700">Tags
        <input className="field mt-1.5" placeholder="e.g. retrieval, survey" value={tags} onChange={event => onTags(event.target.value)} disabled={busy} />
        <span className="mt-1 block text-[11px] font-normal text-slate-500">Separate tags with commas.</span>
      </label>
      <label className="block text-xs font-medium text-slate-700">Capture note
        <textarea className="field mt-1.5 resize-y" rows={3} value={note} onChange={event => onNote(event.target.value)} placeholder="Why is this worth saving?" disabled={busy} />
      </label>
    </div>}
  </section>
}

function JobResult({ job, onAction, busy }) {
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
        {job.url && <button type="button" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline" onClick={() => openTab(job.url)}>Open in ResearchOS<Icon name="external" className="!h-3 !w-3" /></button>}
        {job.annotations?.length > 0 && <div className="mt-3 space-y-2 border-t border-slate-200 pt-2">
          {job.annotationStatus === 'awaiting_confirmation' && <p className="text-xs font-medium text-slate-700">Add these annotations to the existing item?</p>}
          {job.annotationStatus === 'applying' && <p className="text-xs text-slate-600">Saving annotations…</p>}
          {job.annotationStatus === 'partial' && <p role="alert" className="text-xs font-medium text-amber-700">Some annotations need attention. The item was saved.</p>}
          <ul className="space-y-1 text-[11px] text-slate-600">
            {job.annotations.map((operation, index) => <li key={index} className="break-words">
              <span>{operation.label}</span> {operation.status !== 'pending' && <span className={operation.status === 'failed' ? 'font-medium text-red-600' : 'text-slate-500'}>· {operation.status}</span>}
              {operation.kind === 'note' && job.annotationStatus === 'awaiting_confirmation' && <p className="line-clamp-3 text-slate-500">{operation.value}</p>}
              {operation.error && <p className="text-red-600">{operation.error}</p>}
            </li>)}
          </ul>
          {annotationNeedsAction(job) && <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className="rounded bg-blue-600 px-2.5 py-2 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={busy} onClick={() => onAction(job.annotationStatus === 'awaiting_confirmation' ? 'APPLY_ANNOTATIONS' : 'RETRY_ANNOTATIONS', job.id)}>{job.annotationStatus === 'awaiting_confirmation' ? 'Add annotations to existing item' : 'Retry failed annotations'}</button>
            <button type="button" className="rounded border border-slate-200 px-2.5 py-2 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50" disabled={busy} onClick={() => onAction('DISMISS_ANNOTATIONS', job.id)}>{job.annotationStatus === 'awaiting_confirmation' ? 'Skip annotations' : 'Dismiss remaining annotations'}</button>
          </div>}
        </div>}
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
  const [organizationOpen, setOrganizationOpen] = useState(false)
  const [collectionIds, setCollectionIds] = useState([])
  const [tags, setTags] = useState('')
  const [note, setNote] = useState('')
  const [collectionState, setCollectionState] = useState({ libraryId: '', collections: [], loading: false, error: '' })
  const [collectionRefresh, setCollectionRefresh] = useState(0)
  const busy = submitting || job?.status === 'saving' || job?.annotationStatus === 'applying'
  const needsAction = annotationNeedsAction(job)
  const validLibraryId = libraries.some(lib => lib.id === libraryId) ? libraryId : ''
  const currentCollections = collectionState.libraryId === libraryId ? collectionState : { collections: [], loading: Boolean(validLibraryId), error: '' }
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
          if (state.job && (state.job.status === 'saving' || state.job.annotationStatus === 'applying' || annotationNeedsAction(state.job) || state.job.identifier === (capture.identifier ?? source?.identifier) ||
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

  useEffect(() => {
    if (!organizationOpen || !validLibraryId) return
    let active = true
    setCollectionState({ libraryId: validLibraryId, collections: [], loading: true, error: '' })
    command('COLLECTIONS', { libraryId: validLibraryId }).then(collections => {
      if (!active) return
      setCollectionState({ libraryId: validLibraryId, collections, loading: false, error: '' })
      setCollectionIds(current => current.filter(id => collections.some(collection => collection.id === id)))
    }).catch(err => {
      if (active) setCollectionState({ libraryId: validLibraryId, collections: [], loading: false, error: err.message })
    })
    return () => { active = false }
  }, [organizationOpen, validLibraryId, collectionRefresh, settings.backendUrl])

  async function refreshLibraries() {
    setRefreshing(true)
    setLibraryError('')
    try { setLibraries(await command('LIBRARIES')) }
    catch (err) { setLibraryError(err.message) }
    finally { setRefreshing(false) }
  }

  function editIdentifier(value) {
    setIdentifier(value)
    setJob(current => annotationNeedsAction(current) ? current : null)
    setError('')
  }

  function changeLibrary(value) {
    setLibraryId(value)
    setCollectionIds([])
    setJob(current => annotationNeedsAction(current) ? current : null)
    setError('')
  }

  async function save(event) {
    event.preventDefault()
    if (busy || needsAction || !identifier.trim()) return
    setSubmitting(true)
    setError('')
    setJob(null)
    try {
      const annotations = { collectionIds, tags: tags.split(',').map(tag => tag.trim()).filter(Boolean), note: note.trim() }
      const result = await command('SAVE', { identifier, mode, libraryId, ...(collectionIds.length || annotations.tags.length || annotations.note ? { annotations } : {}) })
      setJob(result)
      if (result.status === 'saved' || result.status === 'duplicate') {
        setCollectionIds([])
        setTags('')
        setNote('')
      }
    }
    catch (err) { setError(err.message) }
    finally { setSubmitting(false) }
  }

  async function resolveAnnotations(type, jobId) {
    setSubmitting(true)
    setError('')
    try { setJob(await command(type, { jobId })) }
    catch (err) { setError(err.message) }
    finally { setSubmitting(false) }
  }

  function connected(result) {
    if (result.settings.backendUrl !== settings.backendUrl) setRecent([])
    setSettings(result.settings)
    setLibraryId(result.settings.libraryId)
    setCollectionIds([])
    setCollectionRefresh(value => value + 1)
    setLibraries(result.libraries)
    setJob(current => annotationNeedsAction(current) ? current : null)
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
            <fieldset className="mt-2 flex gap-1 rounded-lg bg-slate-100 p-1" disabled={busy}><legend className="sr-only">Save as</legend>{['auto', 'paper', 'website', 'github'].map(value => <label key={value} className={`flex flex-1 cursor-pointer items-center justify-center rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${mode === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}><input className="sr-only" type="radio" name="item-type" value={value} checked={mode === value} onChange={() => { setMode(value); setJob(current => annotationNeedsAction(current) ? current : null); setError('') }} /><span>{value === 'auto' ? 'Auto' : TYPE_META[value].label}</span></label>)}</fieldset>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between"><label htmlFor="library" className="text-[10px] font-medium uppercase tracking-wider text-slate-500">Save to library</label><button type="button" aria-label="Refresh libraries" className="rounded text-slate-400 hover:text-blue-600 disabled:opacity-50" onClick={refreshLibraries} disabled={busy || refreshing}><Icon name="refresh" className={refreshing ? 'animate-spin' : ''} /></button></div>
            <div className="flex items-center gap-2"><select id="library" className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-xs text-slate-800" disabled={busy || !libraries.length} value={libraryId} onChange={event => changeLibrary(event.target.value)}><option value="" disabled>Choose a library</option>{libraryId && !libraries.some(lib => lib.id === libraryId) && <option value={libraryId} disabled>Library unavailable — choose another</option>}{libraries.map(lib => <option key={lib.id} value={lib.id}>{lib.name}</option>)}</select><span className="flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1.5 text-[11px] font-medium text-blue-600"><Icon name="inbox" className="!h-3.5 !w-3.5" />Inbox</span></div>
            {libraryError && <p role="alert" className="mt-2 text-[11px] leading-relaxed text-red-600">{libraryError}</p>}
            {!libraryError && !libraries.length && <p className="mt-2 text-[11px] text-slate-500">Create a library in ResearchOS, then refresh.</p>}
          </div>
          <OrganizationFields open={organizationOpen} onToggle={() => setOrganizationOpen(open => !open)} busy={busy} collectionState={currentCollections} collectionIds={collectionIds} onCollections={setCollectionIds} tags={tags} onTags={setTags} note={note} onNote={setNote} onRefresh={() => setCollectionRefresh(value => value + 1)} />
          {error && !job?.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs leading-relaxed text-red-700">{error}</p>}
          <JobResult job={job} onAction={resolveAnnotations} busy={busy} />
          <button type="submit" className="primary w-full" disabled={busy || needsAction || !detected || !validLibraryId || Boolean(libraryError)}>{busy ? <span className="spinner" /> : <Icon name="inbox" />}{busy ? (job?.annotationStatus === 'applying' ? 'Saving annotations…' : 'Saving to Inbox…') : job?.status === 'saved' ? 'Save again' : 'Save to Inbox'}{!busy && <Icon name="arrow" className="ml-auto" />}</button>
          {busy && <p className="text-center text-[11px] text-slate-500">{job?.annotationStatus === 'applying' ? 'You can close this popup while ResearchOS saves your annotations.' : 'You can close this popup while ResearchOS imports the item.'}</p>}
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
