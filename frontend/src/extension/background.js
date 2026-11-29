import { DEFAULT_SETTINGS, importRequest, itemUrl, normalizeBase } from './core'
import { requestApi } from './api'
import { getContextCapture, listenForContextMenus } from './contextMenu'

listenForContextMenus()

let activeSave = false

// A terminated worker cannot know whether a POST committed. Never replay it.
const ready = chrome.storage.local.get('job').then(async ({ job }) => {
  // Clear badges left behind by earlier extension versions. Save feedback lives
  // in the popup, where it can be understood alongside the captured item.
  await chrome.action.setBadgeText({ text: '' })
  if (job?.status === 'saving') {
    await chrome.storage.local.set({ job: { ...job, status: 'uncertain', error: 'The previous save was interrupted. Check your Inbox before trying again.' } })
  }
})

async function settings() {
  const stored = await chrome.storage.local.get('settings')
  return { ...DEFAULT_SETTINGS, ...stored.settings }
}

async function librariesFor(config) {
  const libraries = await requestApi(config, '/api/libraries')
  if (!Array.isArray(libraries) || libraries.some(lib => typeof lib.id !== 'string' || typeof lib.name !== 'string')) {
    throw new Error('This address is not a compatible ResearchOS API. Use the backend address, usually http://localhost:8000.')
  }
  return libraries
}

async function connect(input) {
  if (activeSave) throw new Error('Wait for the current save to finish before changing connections.')
  const previous = await settings()
  const backendUrl = normalizeBase(input.backendUrl).replace(/\/api$/, '')
  const config = { ...DEFAULT_SETTINGS, backendUrl, frontendUrl: normalizeBase(input.frontendUrl), connected: true }
  const libraries = await librariesFor(config)
  if (!libraries.length) throw new Error('Create a library in ResearchOS first, then reconnect.')
  config.libraryId = backendUrl === previous.backendUrl && libraries.some(lib => lib.id === previous.libraryId) ? previous.libraryId : libraries[0].id
  await chrome.storage.local.set({ settings: config })
  // History belongs to one server and is never carried into a different database.
  if (backendUrl !== previous.backendUrl) await chrome.storage.local.remove(['job', 'recent'])
  return { settings: config, libraries }
}

async function saveItem(input) {
  if (activeSave) throw new Error('An item is already being saved. Please wait.')
  activeSave = true
  let job
  try {
    const config = await settings()
    if (!config.connected) throw new Error('Connect to ResearchOS before saving.')
    const request = importRequest(input.identifier, input.mode, input.libraryId)
    const libraries = await librariesFor(config)
    const library = libraries.find(lib => lib.id === input.libraryId)
    if (!library) throw new Error('This library is no longer available. Reopen the extension and choose another library.')
    job = {
      id: crypto.randomUUID(), status: 'saving', identifier: input.identifier.trim(), type: request.type,
      libraryId: library.id, libraryName: library.name, startedAt: Date.now(), frontendUrl: config.frontendUrl,
    }
    await chrome.storage.local.set({ job, settings: { ...config, libraryId: library.id } })
    const item = await requestApi(config, request.path, request.body)
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') {
      throw Object.assign(new Error('The server did not return a saved item. Check your Inbox before trying again.'), { uncertain: true })
    }
    job = {
      ...job, status: item.already_exists ? 'duplicate' : 'saved', title: item.title,
      itemId: item.id, itemStatus: item.status, itemLibraryId: item.library_id,
      url: itemUrl(config.frontendUrl, request.type, item.id), finishedAt: Date.now(),
    }
    const { recent = [] } = await chrome.storage.local.get('recent')
    await chrome.storage.local.set({ job, recent: [job, ...recent.filter(entry => entry.url !== job.url)].slice(0, 5) })
    return job
  } catch (error) {
    if (job) {
      job = { ...job, status: error.uncertain ? 'uncertain' : 'error', error: error.message, finishedAt: Date.now() }
      await chrome.storage.local.set({ job })
    }
    throw error
  } finally { activeSave = false }
}

export async function handleMessage(message) {
  await ready
  switch (message?.type) {
    case 'GET_STATE': {
      const state = await chrome.storage.local.get(['job', 'recent'])
      return { ...state, settings: await settings() }
    }
    case 'CONNECT': return connect(message.settings)
    case 'GET_CONTEXT_CAPTURE': return getContextCapture(message.id)
    case 'LIBRARIES': return librariesFor(await settings())
    case 'SAVE': return saveItem(message)
    default: throw new Error('Unknown ResearchOS extension command.')
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only our own extension pages can issue API operations, never website scripts.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false
  handleMessage(message).then(data => respond({ ok: true, data }), error => respond({ ok: false, error: error.message }))
  return true
})
