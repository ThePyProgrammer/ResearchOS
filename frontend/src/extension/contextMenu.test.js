import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONTEXT_MENU_ID, captureContextTarget, clearContextCapture, getContextCapture,
  listenForContextMenus, openContextCapture, registerContextMenu,
} from './contextMenu'

let session
const containingPage = { id: 7, url: 'https://example.org/reading-list', title: 'Reading list' }

beforeEach(() => {
  session = {}
  vi.stubGlobal('chrome', {
    runtime: { getURL: path => `chrome-extension://researchos/${path}`, onInstalled: { addListener: vi.fn() } },
    contextMenus: {
      removeAll: vi.fn(async () => {}),
      create: vi.fn((_entry, callback) => { callback() }),
      onClicked: { addListener: vi.fn() },
    },
    scripting: { executeScript: vi.fn(async () => [{ result: { url: containingPage.url, title: 'Article', doi: '10.1000/article' } }]) },
    windows: { create: vi.fn(async () => ({ id: 12 })), onRemoved: { addListener: vi.fn() } },
    storage: { session: {
      get: vi.fn(async key => key === null ? { ...session } : { [key]: session[key] }),
      set: vi.fn(async values => { Object.assign(session, values) }),
      remove: vi.fn(async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) delete session[key] }),
    } },
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('context-menu registration', () => {
  it('replaces menu entries on install/update and registers all capture contexts', async () => {
    await registerContextMenu()
    await registerContextMenu()
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(2)
    expect(chrome.contextMenus.create).toHaveBeenLastCalledWith(expect.objectContaining({
      id: CONTEXT_MENU_ID, title: 'Save to ResearchOS', contexts: ['page', 'link', 'selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    }), expect.any(Function))
    expect(chrome.contextMenus.removeAll.mock.invocationCallOrder[1]).toBeLessThan(chrome.contextMenus.create.mock.invocationCallOrder[1])
  })

  it('registers installation, click, and window cleanup listeners', async () => {
    listenForContextMenus()
    expect(chrome.runtime.onInstalled.addListener).toHaveBeenCalledOnce()
    expect(chrome.contextMenus.onClicked.addListener).toHaveBeenCalledOnce()
    expect(chrome.windows.onRemoved.addListener).toHaveBeenCalledOnce()
    const onClicked = chrome.contextMenus.onClicked.addListener.mock.calls[0][0]
    onClicked({ menuItemId: CONTEXT_MENU_ID, linkUrl: 'https://github.com/owner/repo' }, containingPage)
    await vi.waitFor(() => expect(chrome.windows.create).toHaveBeenCalledOnce())
    expect(Object.values(session)[0].identifier).toBe('https://github.com/owner/repo')
  })

  it('reports registration errors instead of leaving them in an unchecked callback', async () => {
    chrome.runtime.lastError = { message: 'Registration failed' }
    await expect(registerContextMenu()).rejects.toThrow('Registration failed')
  })
})

describe('context-menu targets', () => {
  it('captures the clicked page scholarly metadata', async () => {
    const capture = await captureContextTarget({ pageUrl: containingPage.url, frameId: 0 }, containingPage)
    expect(capture).toMatchObject({ context: 'page', identifier: '10.1000/article', source: { type: 'paper' } })
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7, frameIds: [0] } }))
  })

  it('uses the clicked link rather than metadata from its containing page', async () => {
    const capture = await captureContextTarget({ linkUrl: 'https://github.com/owner/repo/tree/main', pageUrl: containingPage.url }, containingPage)
    expect(capture).toMatchObject({ context: 'link', identifier: 'https://github.com/owner/repo', source: { type: 'github', reason: 'Right-clicked link' } })
    expect(capture.page.title).not.toBe(containingPage.title)
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled()
  })

  it('uses selected identifiers, including when they are selected inside a link', async () => {
    const capture = await captureContextTarget({ selectionText: ' DOI: 10.1000/selected ', linkUrl: 'https://example.org/other', pageUrl: containingPage.url }, containingPage)
    expect(capture).toMatchObject({ context: 'selection', identifier: '10.1000/selected', source: { type: 'paper' } })
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled()
  })

  it('keeps an invalid selection editable instead of silently substituting the page', async () => {
    const capture = await captureContextTarget({ selectionText: 'ordinary prose', pageUrl: containingPage.url }, containingPage)
    expect(capture).toMatchObject({ identifier: 'ordinary prose', source: null, error: expect.stringContaining('Edit the input') })
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled()
  })

  it('uses a frame URL and metadata from that frame for a page click inside an iframe', async () => {
    await captureContextTarget({ pageUrl: containingPage.url, frameUrl: 'https://publisher.org/article', frameId: 3 }, containingPage)
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7, frameIds: [3] } }))
  })

  it('falls back to the original PDF URL when script injection is blocked', async () => {
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access viewer'))
    expect(await captureContextTarget({ pageUrl: 'https://example.org/paper.pdf' }, containingPage)).toMatchObject({ identifier: 'https://example.org/paper.pdf', source: { type: 'paper' } })
  })
})

describe('capture-window transport', () => {
  it('isolates captures and keeps raw targets out of window URLs', async () => {
    await openContextCapture({ menuItemId: CONTEXT_MENU_ID, selectionText: '10.1000/first' }, containingPage)
    await openContextCapture({ menuItemId: CONTEXT_MENU_ID, linkUrl: 'https://example.org/second' }, containingPage)
    const urls = chrome.windows.create.mock.calls.map(([options]) => options.url)
    const ids = urls.map(url => new URL(url).searchParams.get('capture'))
    expect(ids[0]).not.toBe(ids[1])
    expect(urls[0]).not.toContain('10.1000')
    expect(await getContextCapture(ids[0])).toMatchObject({ identifier: '10.1000/first' })
    expect(await getContextCapture(ids[1])).toMatchObject({ identifier: 'https://example.org/second' })
  })

  it('clears a closed capture window without deleting unrelated session data', async () => {
    await openContextCapture({ menuItemId: CONTEXT_MENU_ID, selectionText: '10.1000/first' }, containingPage)
    session.unrelated = { windowId: 12 }
    await clearContextCapture(12)
    expect(session).toEqual({ unrelated: { windowId: 12 } })
  })

  it('cleans up when Chrome cannot open the capture window', async () => {
    chrome.windows.create.mockRejectedValue(new Error('Window unavailable'))
    await expect(openContextCapture({ menuItemId: CONTEXT_MENU_ID, selectionText: '10.1000/first' }, containingPage)).rejects.toThrow('Window unavailable')
    expect(session).toEqual({})
  })

  it('rejects missing captures and ignores clicks on other menu items', async () => {
    await expect(getContextCapture('invalid')).rejects.toThrow('invalid')
    await expect(getContextCapture(crypto.randomUUID())).rejects.toThrow('no longer available')
    await openContextCapture({ menuItemId: 'another-extension-menu', pageUrl: containingPage.url }, containingPage)
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })
})
