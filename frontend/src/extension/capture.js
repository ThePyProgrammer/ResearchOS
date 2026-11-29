// Runs once in the active tab's isolated world after the toolbar is clicked.
// Keep this function self-contained: Chrome serializes it for executeScript.
export function readPageMetadata() {
  const metas = [...document.querySelectorAll('meta[name], meta[property]')]
  const first = (...names) => metas.find(meta => names.includes((meta.name || meta.getAttribute('property') || '').toLowerCase()))?.content?.trim() || ''
  return {
    url: location.href,
    title: first('citation_title', 'og:title') || document.title,
    doi: first('citation_doi', 'dc.identifier.doi', 'dc.identifier', 'prism.doi'),
    arxivId: first('citation_arxiv_id'),
    paperUrl: first('citation_pdf_url', 'citation_abstract_html_url'),
    selection: window.getSelection()?.toString().trim().slice(0, 2048) || '',
  }
}

export async function captureActivePage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab) return { url: '', title: '' }
  const fallback = { url: tab.url || '', title: tab.title || '' }
  if (!/^https?:\/\//i.test(fallback.url)) return fallback
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageMetadata })
    return injection?.result || fallback
  } catch {
    // Chrome's PDF viewer and restricted sites still permit a pasted identifier.
    return fallback
  }
}
