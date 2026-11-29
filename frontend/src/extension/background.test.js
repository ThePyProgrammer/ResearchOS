import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from './core'

let stored, chromeMock, handler
const library = { id: 'lib_1', name: 'My Library' }
const item = { id: 'p_1', title: 'A useful paper', library_id: library.id, status: 'inbox', already_exists: false }
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

async function load() {
  vi.resetModules()
  return (await import('./background')).handleMessage
}

beforeEach(() => {
  stored = { settings: { ...DEFAULT_SETTINGS, connected: true, libraryId: library.id } }
  chromeMock = {
    runtime: { id: 'extension-id', getURL: path => `chrome-extension://extension-id/${path}`, onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() } },
    contextMenus: { onClicked: { addListener: vi.fn() } },
    windows: { onRemoved: { addListener: vi.fn() } },
    permissions: { contains: vi.fn(async () => true) },
    storage: { local: {
      get: vi.fn(async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(stored[key])]))),
      set: vi.fn(async values => { Object.assign(stored, structuredClone(values)) }),
      remove: vi.fn(async keys => { for (const key of keys) delete stored[key] }),
    } },
    action: { setBadgeText: vi.fn(async () => {}), setBadgeBackgroundColor: vi.fn(async () => {}) },
  }
  vi.stubGlobal('chrome', chromeMock)
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => response(options.method === 'POST' ? item : [library])))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('background imports', () => {
  it('persists success and recent history using the selected library and existing backend API', async () => {
    handler = await load()
    const result = await handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })
    expect(fetch).toHaveBeenLastCalledWith('http://localhost:8000/api/papers/import', expect.objectContaining({ method: 'POST', body: JSON.stringify({ identifier: '10.1000/paper', library_id: library.id }), credentials: 'omit', redirect: 'error' }))
    expect(result).toMatchObject({ status: 'saved', itemId: item.id, libraryName: library.name, url: 'http://localhost:5173/library/paper/p_1' })
    expect(stored.job.status).toBe('saved')
    expect(stored.recent).toHaveLength(1)
  })

  it('reports duplicates without changing their existing status', async () => {
    fetch.mockImplementation(async (_url, options) => response(options.method === 'POST' ? { ...item, status: 'read', already_exists: true } : [library]))
    handler = await load()
    expect(await handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })).toMatchObject({ status: 'duplicate', itemStatus: 'read' })
    expect(fetch.mock.calls.filter(([, opts]) => opts.method !== 'GET')).toHaveLength(1)
  })

  it('blocks concurrent saves and never submits to a missing library', async () => {
    handler = await load()
    let finish
    fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const saving = handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await expect(handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })).rejects.toThrow('already being saved')
    finish(response([]))
    await expect(saving).rejects.toThrow('no longer available')
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(false)
  })

  it('keeps an uncertain result after transport failure and never retries the POST', async () => {
    fetch.mockImplementation(async (_url, options) => {
      if (options.method === 'POST') throw new Error('Connection lost')
      return response([library])
    })
    handler = await load()
    await expect(handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })).rejects.toThrow('may have completed')
    expect(stored.job.status).toBe('uncertain')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('recovers interrupted saves without replaying them after a worker restart', async () => {
    stored.job = { status: 'saving', identifier: '10.1000/paper' }
    handler = await load()
    expect((await handler({ type: 'GET_STATE' })).job).toMatchObject({ status: 'uncertain', error: expect.stringContaining('interrupted') })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('persists readable validation failures', async () => {
    fetch.mockImplementation(async (_url, opts) => opts.method === 'POST' ? response({ detail: [{ msg: 'Invalid identifier' }] }, 422) : response([library]))
    handler = await load()
    await expect(handler({ type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id })).rejects.toThrow('Invalid identifier')
    expect(stored.job.status).toBe('error')
  })

  it('requires server permissions and leaves a working connection intact if reconnecting fails', async () => {
    chromeMock.permissions.contains.mockResolvedValue(false)
    handler = await load()
    await expect(handler({ type: 'CONNECT', settings: { backendUrl: 'https://new.example.org', frontendUrl: 'https://new.example.org' } })).rejects.toThrow('Server access is missing')
    expect(stored.settings.backendUrl).toBe(DEFAULT_SETTINGS.backendUrl)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects messages from web pages and content scripts', async () => {
    await load()
    const listener = chromeMock.runtime.onMessage.addListener.mock.calls[0][0]
    const respond = vi.fn()
    expect(listener({ type: 'SAVE' }, { id: 'extension-id', url: 'https://example.org' }, respond)).toBe(false)
    expect(listener({ type: 'SAVE' }, { id: 'other-extension', url: 'chrome-extension://other-extension/popup.html' }, respond)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})
