import { apiError, permissionOrigin } from './core'

export async function requestApi(settings, path, body) {
  const allowed = await chrome.permissions.contains({ origins: [permissionOrigin(settings.backendUrl)] })
  if (!allowed) throw new Error('Server access is missing. Open connection settings and reconnect to ResearchOS.')
  let response
  try {
    response = await fetch(`${settings.backendUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      // Finish before Chrome's 30-second service-worker fetch limit.
      signal: AbortSignal.timeout(25000),
    })
  } catch (error) {
    const uncertain = Boolean(body)
    const message = uncertain
      ? 'The server did not confirm this save. Check your Inbox before trying again; the import may have completed.'
      : 'Could not reach ResearchOS. Check the server address and make sure the backend is running.'
    throw Object.assign(new Error(message), { uncertain, cause: error })
  }
  let data
  try { data = await response.json() } catch {
    throw Object.assign(new Error('The server returned an unreadable response. Check the backend address.'), { uncertain: Boolean(body) })
  }
  if (!response.ok) throw Object.assign(new Error(apiError(data, response.status)), { uncertain: Boolean(body) && response.status >= 500 })
  return data
}
