import { requestApi } from './api'

export const annotationNeedsAction = job => ['awaiting_confirmation', 'partial'].includes(job?.annotationStatus)

export async function collectionsFor(config, libraryId) {
  if (typeof libraryId !== 'string' || !libraryId) throw new Error('Choose a library first.')
  const collections = await requestApi(config, `/api/collections?library_id=${encodeURIComponent(libraryId)}`)
  if (!Array.isArray(collections)) throw new Error('Could not load the library’s collections.')
  return collections.filter(collection => collection && typeof collection.id === 'string' &&
    typeof collection.name === 'string' && (collection.libraryId ?? collection.library_id) === libraryId)
}

export function collectionOptions(collections) {
  const byId = new Map(collections.map(collection => [collection.id, collection]))
  return collections.map(collection => {
    const names = [collection.name]
    const visited = new Set([collection.id])
    let parent = byId.get(collection.parentId ?? collection.parent_id)
    while (parent && !visited.has(parent.id)) {
      visited.add(parent.id)
      names.unshift(parent.name)
      parent = byId.get(parent.parentId ?? parent.parent_id)
    }
    return { id: collection.id, label: names.join(' / ') }
  }).sort((a, b) => a.label.localeCompare(b.label))
}

export function annotationOperations(input = {}, collections = []) {
  const collectionIds = [...new Set(input.collectionIds || [])]
  const options = new Map(collectionOptions(collections).map(option => [option.id, option.label]))
  if (collectionIds.some(id => !options.has(id))) {
    throw new Error('A selected collection is no longer available in this library. Refresh collections and try again.')
  }
  const operations = collectionIds.map(id => ({ kind: 'collection', value: id, label: options.get(id), status: 'pending' }))
  const tags = [...new Set((input.tags || []).map(tag => tag.trim()).filter(Boolean))]
  if (tags.length) operations.push({ kind: 'tags', value: tags, label: `Tags: ${tags.join(', ')}`, status: 'pending' })
  const note = (input.note || '').trim()
  if (note) operations.push({ kind: 'note', value: note, label: 'Capture note', status: 'pending' })
  return operations
}

function noteHtml(text) {
  return text.split(/\r?\n/).map(line => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join('')
}

const apiSegment = { paper: 'papers', website: 'websites', github: 'github-repos' }

function itemPath(job) {
  return `/api/${apiSegment[job.type]}/${encodeURIComponent(job.itemId)}`
}

export async function verifyAnnotationTarget(config, job) {
  const item = await requestApi(config, itemPath(job))
  if (item?.id !== job.itemId || (item.libraryId ?? item.library_id) !== job.libraryId) {
    throw new Error('The saved item is no longer available in the selected library.')
  }
}

export async function applyAnnotation(config, job, operation) {
  if (operation.kind === 'note') {
    // The existing note endpoint accepts a client request ID, making an explicit
    // retry safe even when the original response was lost.
    const note = await requestApi(config, `${itemPath(job)}/notes`, {
      name: 'Capture note', type: 'file', content: noteHtml(operation.value), clientRequestId: job.id,
    })
    if (typeof note?.id !== 'string') throw new Error('The server did not confirm the capture note.')
    return
  }
  const body = {
    items: [{ id: job.itemId, itemType: job.type === 'github' ? 'github_repo' : job.type }],
    libraryId: job.libraryId,
    ...(operation.kind === 'collection'
      ? { action: 'add_to_collection', collectionId: operation.value }
      : { action: 'add_tags', tags: operation.value }),
  }
  const result = await requestApi(config, '/api/batch/items', body)
  if (!result?.succeededIds?.includes(job.itemId)) {
    throw new Error(result?.failed?.find(item => item.id === job.itemId)?.detail || 'The server did not confirm this annotation.')
  }
}
