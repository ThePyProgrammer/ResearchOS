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

describe('capture annotations', () => {
  const parent = { id: 'c_parent', name: 'Research', libraryId: library.id }
  const child = { id: 'c_child', name: 'Papers', parentId: parent.id, libraryId: library.id }
  const other = { id: 'c_other', name: 'Other library', libraryId: 'lib_2' }
  const capture = {
    type: 'SAVE', identifier: '10.1000/paper', mode: 'auto', libraryId: library.id,
    annotations: { collectionIds: [child.id], tags: ['survey', ' survey '], note: 'Why <this> matters & more' },
  }

  function mockApi({ duplicate = false, failNote = false, failTags = false, missingTarget = false } = {}) {
    const writes = []
    fetch.mockImplementation(async (url, opts) => {
      const path = new URL(url).pathname
      if (opts.method === 'GET') {
        if (path === '/api/libraries') return response([library])
        if (path === '/api/collections') return response([parent, child, other])
        if (missingTarget) return response({ detail: 'Item not found' }, 404)
        return response({ ...item, libraryId: library.id })
      }
      const body = JSON.parse(opts.body)
      writes.push({ path, body })
      if (path.endsWith('/import')) return response({ ...item, already_exists: duplicate, status: duplicate ? 'read' : 'inbox' })
      if (path.endsWith('/notes')) {
        if (failNote) throw new Error('response lost')
        return response({ id: 'note_1' }, 201)
      }
      if (body.action === 'add_tags' && failTags) return response({ succeededIds: [], failed: [{ id: item.id, detail: 'Concurrent edit' }] })
      return response({ succeededIds: [item.id], failed: [] })
    })
    return writes
  }

  it('loads only the selected library’s nested collections and rejects a foreign collection before import', async () => {
    const writes = mockApi()
    handler = await load()
    expect(await handler({ type: 'COLLECTIONS', libraryId: library.id })).toEqual([parent, child])
    expect(fetch).toHaveBeenLastCalledWith('http://localhost:8000/api/collections?library_id=lib_1', expect.objectContaining({ method: 'GET' }))
    await expect(handler({ ...capture, annotations: { collectionIds: [other.id] } })).rejects.toThrow('no longer available')
    expect(writes).toEqual([])
  })

  it('applies optional additions to a new Inbox item and creates a separate escaped note', async () => {
    const writes = mockApi()
    handler = await load()
    const result = await handler(capture)
    expect(result).toMatchObject({ status: 'saved', itemStatus: 'inbox', annotationStatus: 'complete' })
    expect(writes.map(write => write.path)).toEqual(['/api/papers/import', '/api/batch/items', '/api/batch/items', '/api/papers/p_1/notes'])
    expect(writes[1].body).toEqual({ action: 'add_to_collection', collectionId: child.id, items: [{ id: item.id, itemType: 'paper' }], libraryId: library.id })
    expect(writes[2].body).toMatchObject({ action: 'add_tags', tags: ['survey'] })
    expect(writes[3].body).toEqual({ name: 'Capture note', type: 'file', content: '<p>Why &lt;this&gt; matters &amp; more</p>', clientRequestId: result.id })
    expect(stored.recent[0]).not.toHaveProperty('annotations')
    expect(stored.job.annotations.every(operation => operation.status === 'saved')).toBe(true)
    expect(stored.job.annotations.at(-1)).not.toHaveProperty('value')
  })

  it('requires an explicit duplicate decision and rejects stale requests', async () => {
    const writes = mockApi({ duplicate: true })
    handler = await load()
    const result = await handler(capture)
    expect(result).toMatchObject({ status: 'duplicate', itemStatus: 'read', annotationStatus: 'awaiting_confirmation' })
    expect(writes).toHaveLength(1)
    await expect(handler({ type: 'APPLY_ANNOTATIONS', jobId: 'other' })).rejects.toThrow('no longer available')
    await expect(handler(capture)).rejects.toThrow('previous item')
    const applied = await handler({ type: 'APPLY_ANNOTATIONS', jobId: result.id })
    expect(applied).toMatchObject({ status: 'duplicate', itemStatus: 'read', annotationStatus: 'complete' })
    expect(writes).toHaveLength(4)
  })

  it('can skip duplicate annotations without any annotation writes', async () => {
    const writes = mockApi({ duplicate: true })
    handler = await load()
    const result = await handler(capture)
    const skipped = await handler({ type: 'DISMISS_ANNOTATIONS', jobId: result.id })
    expect(skipped.annotationStatus).toBe('dismissed')
    expect(skipped.annotations.every(operation => operation.status === 'skipped')).toBe(true)
    expect(writes).toHaveLength(1)
  })

  it('reports partial success and retries only the failed annotations with the original note request ID', async () => {
    const writes = mockApi({ failNote: true, failTags: true })
    handler = await load()
    const result = await handler(capture)
    expect(result).toMatchObject({ status: 'saved', annotationStatus: 'partial' })
    expect(result.annotations.map(operation => operation.status)).toEqual(['saved', 'failed', 'failed'])
    expect(writes[3].body.clientRequestId).toBe(result.id)
    const retries = mockApi()
    handler = await load()
    const retried = await handler({ type: 'RETRY_ANNOTATIONS', jobId: result.id })
    expect(retried.annotationStatus).toBe('complete')
    expect(retries).toEqual(writes.slice(2))
  })

  it('recovers a worker interruption after import without replaying writes automatically', async () => {
    const writes = mockApi()
    stored.job = { id: 'job', status: 'saved', annotationStatus: 'applying', annotations: [
      { kind: 'tags', status: 'saved', value: ['survey'] }, { kind: 'note', status: 'pending', value: 'note' },
    ] }
    handler = await load()
    const result = await handler({ type: 'GET_STATE' })
    expect(result.job.annotationStatus).toBe('partial')
    expect(result.job.annotations.map(operation => operation.status)).toEqual(['saved', 'failed'])
    expect(writes).toEqual([])
  })

  it('recovers a completed annotation job if the worker stopped before recording the final status', async () => {
    const writes = mockApi()
    stored.job = { id: 'job', status: 'saved', annotationStatus: 'applying', annotations: [
      { kind: 'tags', status: 'saved', value: ['survey'] }, { kind: 'note', status: 'saved' },
    ] }
    handler = await load()
    expect((await handler({ type: 'GET_STATE' })).job.annotationStatus).toBe('complete')
    expect(writes).toEqual([])
  })

  it('never writes annotations when the imported item is no longer accessible', async () => {
    const writes = mockApi({ missingTarget: true })
    handler = await load()
    const result = await handler(capture)
    expect(result).toMatchObject({ status: 'saved', annotationStatus: 'partial' })
    expect(writes).toHaveLength(1)
  })

  it.each([
    ['website', 'https://example.org/article', 'websites', 'website'],
    ['github', 'https://github.com/owner/repo', 'github-repos', 'github_repo'],
  ])('uses the correct annotation endpoints for %s items', async (mode, identifier, segment, itemType) => {
    const writes = mockApi()
    handler = await load()
    const result = await handler({ ...capture, mode, identifier })
    expect(result.annotationStatus).toBe('complete')
    expect(writes[0].path).toBe(`/api/${segment}/import`)
    expect(writes[1].body.items).toEqual([{ id: item.id, itemType }])
    expect(writes[3].path).toBe(`/api/${segment}/${item.id}/notes`)
  })

  it('protects pending annotations from switching backend servers', async () => {
    const writes = mockApi({ duplicate: true })
    handler = await load()
    await handler(capture)
    await expect(handler({ type: 'CONNECT', settings: { backendUrl: 'https://other.example.org', frontendUrl: 'https://other.example.org' } })).rejects.toThrow('Resolve the pending annotations')
    expect(stored.settings.backendUrl).toBe(DEFAULT_SETTINGS.backendUrl)
    expect(writes).toHaveLength(1)
  })
})
