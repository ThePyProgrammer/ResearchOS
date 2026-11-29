export const DEFAULT_SETTINGS = {
  backendUrl: 'http://localhost:8000',
  frontendUrl: 'http://localhost:5173',
  libraryId: '',
  connected: false,
}

export const TYPE_META = {
  paper: { label: 'Paper', icon: 'paper', color: 'text-blue-600', bg: 'bg-blue-50' },
  website: { label: 'Website', icon: 'globe', color: 'text-teal-600', bg: 'bg-teal-50' },
  github: { label: 'GitHub', icon: 'github', color: 'text-violet-600', bg: 'bg-violet-50' },
}

export function httpUrl(raw) {
  try {
    const url = new URL(raw)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null
  } catch { return null }
}

export function normalizeBase(raw) {
  const url = httpUrl(raw.trim())
  if (!url || url.search || url.hash) throw new Error('Enter an http:// or https:// address without a query, fragment, or embedded credentials.')
  return url.href.replace(/\/+$/, '')
}

export function permissionOrigin(raw) {
  const url = httpUrl(raw)
  if (!url) throw new Error('Enter a valid ResearchOS server address.')
  // Chrome match patterns do not accept ports; the configured fetch URL keeps it.
  return `${url.protocol}//${url.hostname}/*`
}

export function extractDoi(raw = '') {
  const value = raw.trim().replace(/^doi:\s*/i, '')
  const url = httpUrl(value)
  if (url && /^(?:dx\.)?doi\.org$/i.test(url.hostname)) {
    try { return decodeURIComponent(url.pathname.slice(1)) } catch { return url.pathname.slice(1) }
  }
  return /^10\.\d{4,9}\/\S+$/i.test(value) ? value : null
}

export function detectSource(raw) {
  const value = raw.trim()
  const doi = extractDoi(value)
  if (doi) return { type: 'paper', identifier: doi, label: 'DOI detected' }
  const arxiv = value.replace(/^arxiv:\s*/i, '')
  if (/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i.test(arxiv)) {
    // Legacy arXiv identifiers are supported through their abstract URL.
    return { type: 'paper', identifier: arxiv.includes('/') ? `https://arxiv.org/abs/${arxiv}` : arxiv, label: 'arXiv detected' }
  }
  const url = httpUrl(value)
  if (!url) return null
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'github.com' && /^\/[^/]+\/[^/]+/.test(url.pathname)) {
    const [owner, repo] = url.pathname.slice(1).split('/')
    return { type: 'github', identifier: `https://github.com/${owner}/${repo.replace(/\.git$/, '')}`, label: 'Repository detected' }
  }
  if ((host === 'arxiv.org' && /^\/(abs|pdf|html)\//.test(url.pathname)) ||
      (host === 'openreview.net' && /^\/(forum|pdf)$/.test(url.pathname) && url.searchParams.has('id')) ||
      (host === 'zenodo.org' && /^\/records?\/\d+/.test(url.pathname)) ||
      /\.pdf$/i.test(url.pathname) || /\/10\.\d{4,9}\//.test(url.pathname)) {
    // The backend accepts abs/pdf URLs; normalize arXiv's HTML reader too.
    if (host === 'arxiv.org') url.pathname = url.pathname.replace(/^\/html\//, '/abs/')
    return { type: 'paper', identifier: url.href, label: 'Paper detected' }
  }
  return { type: 'website', identifier: value, label: 'Website detected' }
}

export function sourceFromPage(page) {
  const selected = page.selection?.trim()
  if (selected && selected.length < 2048) {
    const source = detectSource(selected)
    if (source) return { ...source, reason: 'From your selection' }
  }
  const direct = detectSource(page.url || '')
  if (direct?.type === 'github') return { ...direct, reason: 'Current repository' }
  // Only explicit scholarly metadata is considered, never arbitrary DOIs in body text.
  const doi = extractDoi(page.doi || '')
  if (doi) return { type: 'paper', identifier: doi, label: 'DOI detected', reason: 'From page metadata' }
  if (page.arxivId) {
    const source = detectSource(page.arxivId)
    if (source?.type === 'paper') return { ...source, reason: 'From page metadata' }
  }
  if (page.paperUrl && httpUrl(page.paperUrl)) return { type: 'paper', identifier: page.paperUrl, label: 'Paper detected', reason: 'From page metadata' }
  return direct ? { ...direct, reason: 'Current page' } : null
}

export function importRequest(raw, mode, libraryId) {
  const detected = detectSource(raw)
  if (!detected) throw new Error('Enter a DOI, arXiv ID, or a full http:// or https:// URL.')
  const type = mode === 'auto' ? detected.type : mode
  if (!TYPE_META[type]) throw new Error('Choose a supported item type.')
  const value = raw.trim()
  if (type !== 'paper' && !httpUrl(value)) throw new Error('Websites and repositories need a full http:// or https:// URL.')
  if (type === 'github' && detected.type !== 'github') throw new Error('Enter a GitHub repository URL, including its owner and repository name.')
  if (!libraryId) throw new Error('Choose a destination library before saving.')
  const identifier = type === 'paper' && detected.type === 'paper' ? detected.identifier : value
  return {
    type,
    path: `/api/${{ paper: 'papers', website: 'websites', github: 'github-repos' }[type]}/import`,
    body: { [type === 'paper' ? 'identifier' : 'url']: type === 'github' ? detected.identifier : identifier, library_id: libraryId },
  }
}

export function itemUrl(frontendUrl, type, id) {
  const segment = { paper: 'paper', website: 'website', github: 'github-repo' }[type]
  return `${normalizeBase(frontendUrl)}/library/${segment}/${encodeURIComponent(id)}`
}

export function apiError(payload, status) {
  const detail = payload?.detail || payload?.error
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map(entry => entry.msg).filter(Boolean).join('; ') || `HTTP ${status}`
  return detail?.detail || `ResearchOS returned HTTP ${status}.`
}
