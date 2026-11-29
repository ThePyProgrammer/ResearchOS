import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureActivePage, readPageMetadata } from './capture'

afterEach(() => { document.head.innerHTML = ''; vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('active page capture', () => {
  it('reads explicit scholarly metadata without scraping unrelated citation text', () => {
    document.head.innerHTML = '<title>Publisher title</title><meta name="citation_title" content="Paper title"><meta name="citation_doi" content="10.1000/article"><meta property="og:description" content="Ignored private content">'
    expect(readPageMetadata()).toMatchObject({ title: 'Paper title', doi: '10.1000/article' })
    expect(readPageMetadata()).not.toHaveProperty('description')
  })

  it('falls back to a PDF tab URL when Chrome disallows script injection', async () => {
    vi.stubGlobal('chrome', {
      tabs: { query: vi.fn(async () => [{ id: 1, url: 'https://example.org/paper.pdf', title: 'A PDF' }]) },
      scripting: { executeScript: vi.fn(async () => { throw new Error('Cannot access this page') }) },
    })
    expect(await captureActivePage()).toEqual({ url: 'https://example.org/paper.pdf', title: 'A PDF' })
  })

  it('never injects a script into browser-internal pages', async () => {
    vi.stubGlobal('chrome', {
      tabs: { query: vi.fn(async () => [{ id: 1, url: 'chrome://extensions', title: 'Extensions' }]) },
      scripting: { executeScript: vi.fn() },
    })
    expect(await captureActivePage()).toEqual({ url: 'chrome://extensions', title: 'Extensions' })
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled()
  })
})
