import { DEFAULT_SETTINGS, importRequest, itemUrl, normalizeBase } from './core'
import { requestApi } from './api'
import { getContextCapture, listenForContextMenus } from './contextMenu'
import { annotationNeedsAction, annotationOperations, applyAnnotation, collectionsFor, verifyAnnotationTarget } from './annotations'

listenForContextMenus()

let activeSave = false

// A terminated worker cannot know whether a POST committed. Never replay it.
const ready = chrome.storage.local.get('job').then(async ({ job }) => {
  // Clear badges left behind by earlier extension versions. Save feedback lives
  // in the popup, where it can be understood alongside the captured item.
  await chrome.action.setBadgeText({ text: '' })
  if (job?.status === 'saving') {
    await chrome.storage.local.set({ job: { ...job, status: 'uncertain', error: 'The previous save was interrupted. Check your Inbox before trying again.' } })
  } else if (job?.annotationStatus === 'applying') {
    const annotations = job.annotations.map(operation => operation.status === 'saved' ? operation : {
      ...operation, status: 'failed', error: 'Annotation interrupted. Retry to confirm it was saved.',
    })
    const annotationStatus = annotations.some(operation => operation.status === 'failed') ? 'partial' : 'complete'
    await chrome.storage.local.set({ job: { ...job, annotations, annotationStatus } })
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
  activeSave = true
  try {
    const previous = await settings()
    const backendUrl = normalizeBase(input.backendUrl).replace(/\/api$/, '')
    const { job } = await chrome.storage.local.get('job')
    if (backendUrl !== previous.backendUrl && annotationNeedsAction(job)) {
      throw new Error('Resolve the pending annotations before changing servers.')
    }
    const config = { ...DEFAULT_SETTINGS, backendUrl, frontendUrl: normalizeBase(input.frontendUrl), connected: true }
    const libraries = await librariesFor(config)
    if (!libraries.length) throw new Error('Create a library in ResearchOS first, then reconnect.')
    config.libraryId = backendUrl === previous.backendUrl && libraries.some(lib => lib.id === previous.libraryId) ? previous.libraryId : libraries[0].id
    await chrome.storage.local.set({ settings: config })
    // History belongs to one server and is never carried into a different database.
    if (backendUrl !== previous.backendUrl) await chrome.storage.local.remove(['job', 'recent'])
    return { settings: config, libraries }
  } finally { activeSave = false }
}

async function saveItem(input) {
  if (activeSave) throw new Error('An item is already being saved. Please wait.')
  activeSave = true
  let job
  try {
    const config = await settings()
    if (!config.connected) throw new Error('Connect to ResearchOS before saving.')
    const { job: previousJob } = await chrome.storage.local.get('job')
    if (annotationNeedsAction(previousJob)) throw new Error('Finish or dismiss the previous item’s annotations before saving another item.')
    const request = importRequest(input.identifier, input.mode, input.libraryId)
    const libraries = await librariesFor(config)
    const library = libraries.find(lib => lib.id === input.libraryId)
    if (!library) throw new Error('This library is no longer available. Reopen the extension and choose another library.')
    const selectedCollections = input.annotations?.collectionIds?.length ? await collectionsFor(config, library.id) : []
    const annotations = annotationOperations(input.annotations, selectedCollections)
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
      itemId: item.id, itemStatus: item.status, itemLibraryId: item.libraryId ?? item.library_id,
      url: itemUrl(config.frontendUrl, request.type, item.id), finishedAt: Date.now(),
    }
    const { recent = [] } = await chrome.storage.local.get('recent')
    const entry = job
    if (annotations.length) job = { ...job, annotations, annotationStatus: item.already_exists ? 'awaiting_confirmation' : 'applying' }
    await chrome.storage.local.set({ job, recent: [entry, ...recent.filter(previous => previous.url !== job.url)].slice(0, 5) })
    if (job.annotationStatus === 'applying') job = await runAnnotations(config, job)
    return job
  } catch (error) {
    if (job?.status === 'saving') {
      job = { ...job, status: error.uncertain ? 'uncertain' : 'error', error: error.message, finishedAt: Date.now() }
      await chrome.storage.local.set({ job })
    }
    throw error
  } finally { activeSave = false }
}

async function runAnnotations(config, job) {
  job = { ...job, annotationStatus: 'applying' }
  await chrome.storage.local.set({ job })
  let targetError
  try { await verifyAnnotationTarget(config, job) }
  catch (error) { targetError = error.message }
  for (const operation of job.annotations) {
    if (operation.status === 'saved') continue
    try {
      if (targetError) throw new Error(targetError)
      await applyAnnotation(config, job, operation)
      operation.status = 'saved'
      delete operation.error
      if (operation.kind === 'note') delete operation.value
    } catch (error) {
      operation.status = 'failed'
      operation.error = error.uncertain ? 'The server did not confirm this annotation. Retry to check or complete it.' : error.message
    }
    await chrome.storage.local.set({ job })
  }
  job.annotationStatus = job.annotations.some(operation => operation.status === 'failed') ? 'partial' : 'complete'
  await chrome.storage.local.set({ job })
  return job
}

async function resolveAnnotations(input) {
  if (activeSave) throw new Error('An item is already being saved. Please wait.')
  activeSave = true
  try {
    const { job } = await chrome.storage.local.get('job')
    if (job?.id !== input.jobId || !annotationNeedsAction(job)) throw new Error('This annotation request is no longer available.')
    if (input.type === 'DISMISS_ANNOTATIONS') {
      const annotations = job.annotations.map(operation => operation.status === 'saved' ? operation : {
        kind: operation.kind, label: operation.label, status: 'skipped',
      })
      const updated = { ...job, annotations, annotationStatus: 'dismissed' }
      await chrome.storage.local.set({ job: updated })
      return updated
    }
    if ((input.type === 'APPLY_ANNOTATIONS') !== (job.annotationStatus === 'awaiting_confirmation')) {
      throw new Error('Choose the appropriate action for this item’s annotations.')
    }
    return await runAnnotations(await settings(), job)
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
    case 'COLLECTIONS': return collectionsFor(await settings(), message.libraryId)
    case 'SAVE': return saveItem(message)
    case 'APPLY_ANNOTATIONS':
    case 'RETRY_ANNOTATIONS':
    case 'DISMISS_ANNOTATIONS': return resolveAnnotations(message)
    default: throw new Error('Unknown ResearchOS extension command.')
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only our own extension pages can issue API operations, never website scripts.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false
  handleMessage(message).then(data => respond({ ok: true, data }), error => respond({ ok: false, error: error.message }))
  return true
})
