import { readPageMetadata } from './capture'
import { detectSource, httpUrl, sourceFromPage } from './core'

export const CONTEXT_MENU_ID = 'researchos-save-to-inbox'
const CAPTURE_PREFIX = 'researchos.contextCapture.'

export async function registerContextMenu() {
  await chrome.contextMenus.removeAll()
  await new Promise((resolve, reject) => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'Save to ResearchOS',
      contexts: ['page', 'link', 'selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    }, () => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve()
    })
  })
}

export async function captureContextTarget(info, tab) {
  // An explicit selection/link must never fall back to its containing page.
  const context = info.selectionText?.trim() ? 'selection' : info.linkUrl ? 'link' : 'page'
  const raw = context === 'selection' ? info.selectionText.trim()
    : context === 'link' ? info.linkUrl : info.frameUrl || info.pageUrl || tab?.url || ''
  let page = { url: context === 'selection' ? '' : raw, title: context === 'page' && !info.frameUrl ? tab?.title || raw : raw }
  if (context === 'page' && httpUrl(raw) && Number.isInteger(tab?.id)) {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, ...(Number.isInteger(info.frameId) ? { frameIds: [info.frameId] } : {}) },
        func: readPageMetadata,
      })
      if (injection?.result) page = { ...page, ...injection.result, selection: '' }
    } catch { /* Restricted pages and PDF viewers can still use the original URL. */ }
  }
  const source = context === 'page' ? sourceFromPage(page) : detectSource(raw)
  const reason = { page: 'Current page', link: 'Right-clicked link', selection: 'Selected text' }[context]
  return {
    context, page,
    identifier: source?.identifier || raw,
    source: source ? { ...source, reason, buttonLabel: { page: 'Use this page', link: 'Use this link', selection: 'Use this selection' }[context] } : null,
    error: source ? '' : 'This capture is not a supported DOI, arXiv ID, or HTTP/HTTPS URL. Edit the input before saving.',
  }
}

export async function openContextCapture(info, tab) {
  if (info.menuItemId !== CONTEXT_MENU_ID) return
  const capture = await captureContextTarget(info, tab)
  const id = crypto.randomUUID()
  const key = `${CAPTURE_PREFIX}${id}`
  // Session storage keeps targets out of URLs and gives each capture window its
  // own input, even if another context-menu action is triggered immediately.
  await chrome.storage.session.set({ [key]: capture })
  try {
    const window = await chrome.windows.create({
      url: chrome.runtime.getURL(`popup.html?capture=${id}`),
      type: 'popup', width: 420, height: 680, focused: true,
    })
    await chrome.storage.session.set({ [key]: { ...capture, windowId: window.id } })
  } catch (error) {
    await chrome.storage.session.remove(key)
    throw error
  }
}

export async function getContextCapture(id) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('This capture link is invalid. Choose Save to ResearchOS again.')
  const key = `${CAPTURE_PREFIX}${id}`
  const stored = await chrome.storage.session.get(key)
  if (!stored[key]) throw new Error('This capture is no longer available. Choose Save to ResearchOS again.')
  return stored[key]
}

export async function clearContextCapture(windowId) {
  const stored = await chrome.storage.session.get(null)
  const keys = Object.keys(stored).filter(key => key.startsWith(CAPTURE_PREFIX) && stored[key].windowId === windowId)
  if (keys.length) await chrome.storage.session.remove(keys)
}

export function listenForContextMenus() {
  chrome.runtime.onInstalled.addListener(() => {
    registerContextMenu().catch(error => console.error('Could not register ResearchOS context menu:', error.message))
  })
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    openContextCapture(info, tab).catch(error => console.error('Could not open ResearchOS capture:', error.message))
  })
  chrome.windows.onRemoved.addListener(windowId => {
    clearContextCapture(windowId).catch(error => console.error('Could not clear ResearchOS capture:', error.message))
  })
}
