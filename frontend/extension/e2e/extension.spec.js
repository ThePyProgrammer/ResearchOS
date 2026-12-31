import { test, expect, chromium } from '@playwright/test'
import { createServer } from 'node:http'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

test('unpacked extension connects, imports all item types, handles duplicates, and persists themes', async ({}, testInfo) => {
  const imported = []
  const annotations = []
  const libraries = [{ id: 'lib_1', name: 'My Library' }, { id: 'lib_2', name: 'Reading Group' }]
  const server = createServer(async (request, response) => {
    if (request.url === '/article') {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<title>Research article</title><meta name="citation_doi" content="10.1000/browser-test"><h1>A paper worth keeping</h1>')
      return
    }
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/api/libraries') { response.end(JSON.stringify(libraries)); return }
    if (request.url === '/api/collections?library_id=lib_2') {
      response.end(JSON.stringify([
        { id: 'c_parent', name: 'Research', libraryId: 'lib_2' },
        { id: 'c_child', name: 'Reading', parentId: 'c_parent', libraryId: 'lib_2' },
        ...['References', 'Related work', 'Replication', 'Results', 'Surveys', 'Theory', 'Writing'].map((name, index) => ({
          id: `c_${index}`, name, parentId: 'c_parent', libraryId: 'lib_2',
        })),
      ]))
      return
    }
    if (request.url === '/api/papers/item_1' && request.method === 'GET') {
      response.end(JSON.stringify({ id: 'item_1', libraryId: 'lib_2' }))
      return
    }
    if (['/api/batch/items', '/api/papers/item_1/notes'].includes(request.url) && request.method === 'POST') {
      let body = ''
      for await (const part of request) body += part
      annotations.push({ path: request.url, body: JSON.parse(body) })
      response.end(JSON.stringify(request.url === '/api/batch/items' ? { succeededIds: ['item_1'], failed: [] } : { id: 'note_1' }))
      return
    }
    if (/^\/api\/(papers|websites|github-repos)\/import$/.test(request.url) && request.method === 'POST') {
      let body = ''
      for await (const part of request) body += part
      const data = JSON.parse(body)
      const duplicate = imported.some(entry => entry.path === request.url && JSON.stringify(entry.body) === body)
      imported.push({ path: request.url, body: data })
      response.writeHead(duplicate ? 200 : 201)
      response.end(JSON.stringify({ id: 'item_1', title: 'A paper worth keeping', status: duplicate ? 'read' : 'inbox', library_id: data.library_id, already_exists: duplicate }))
      return
    }
    response.writeHead(404)
    response.end(JSON.stringify({ detail: 'Not found' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  let context
  try {
    // Only this disposable copy gets an already-granted test-server permission.
    // The shipped manifest requests server access through the user's Connect gesture.
    const extensionPath = testInfo.outputPath('unpacked')
    await mkdir(extensionPath, { recursive: true })
    await cp(fileURLToPath(new URL('../dist/', import.meta.url)), extensionPath, { recursive: true })
    const manifestPath = `${extensionPath}/manifest.json`
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(manifest.host_permissions).toBeUndefined()
    manifest.host_permissions = ['http://127.0.0.1/*']
    await writeFile(manifestPath, JSON.stringify(manifest))
    context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: 'chromium', headless: true,
      viewport: { width: 400, height: 680 },
      ignoreDefaultArgs: ['--hide-scrollbars'],
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    })
    let [worker] = context.serviceWorkers()
    if (!worker) worker = await context.waitForEvent('serviceworker')
    const extensionId = worker.url().split('/')[2]
    const popup = await context.newPage()
    const errors = []
    popup.on('pageerror', error => errors.push(error.message))
    await popup.goto(`chrome-extension://${extensionId}/popup.html`)
    await expect(popup.getByRole('heading', { name: 'Connect your workspace' })).toBeVisible()
    await popup.getByLabel(/Backend address/).fill(base)
    await popup.getByLabel(/App address/).fill(base)
    await popup.getByRole('button', { name: 'Connect to ResearchOS' }).click()
    await expect(popup.getByRole('heading', { name: 'Save to Inbox' })).toBeVisible()

    // Real script injection in the same isolated world used by activeTab capture.
    const article = await context.newPage()
    await article.goto(`${base}/article`)
    const captured = await worker.evaluate(async origin => {
      const [tab] = await chrome.tabs.query({ url: `${origin}/article` })
      const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ doi: document.querySelector('meta[name="citation_doi"]').content, title: document.title }) })
      return result.result
    }, base)
    expect(captured.doi).toBe('10.1000/browser-test')
    await article.close()

    await popup.getByLabel('DOI, arXiv ID, or URL').fill(captured.doi)
    await popup.getByLabel('Save to library').selectOption('lib_2')
    await popup.getByLabel('Color theme').selectOption('light')
    await expect(popup.locator('html')).not.toHaveClass('dark')
    await popup.screenshot({ path: testInfo.outputPath('popup-light.png'), animations: 'disabled' })
    await popup.getByLabel('Color theme').selectOption('dark')
    await expect(popup.locator('html')).toHaveClass('dark')
    await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(30, 30, 30)')
    await popup.screenshot({ path: testInfo.outputPath('popup-dark.png'), animations: 'disabled' })
    await popup.getByRole('button', { name: /Organize/ }).click()
    await popup.getByRole('checkbox', { name: 'Research / Reading' }).check()
    const collectionList = popup.locator('.collection-scroll')
    await expect.poll(() => collectionList.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
    expect(await collectionList.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar').width)).toBe('6px')
    expect(await collectionList.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-thumb').borderRadius)).toBe('999px')
    await collectionList.evaluate(element => { element.scrollTop = element.scrollHeight })
    expect(await collectionList.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await collectionList.evaluate(element => { element.scrollTop = 0 })
    await popup.getByLabel(/Tags/).fill('survey, useful')
    await popup.getByLabel('Capture note').fill('Compare with current work.')
    await collectionList.hover()
    const darkThumb = await collectionList.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor)
    await popup.locator('#root').screenshot({ path: testInfo.outputPath('capture-annotations-dark.png'), animations: 'disabled' })
    await popup.getByLabel('Color theme').selectOption('light')
    await expect(popup.locator('html')).not.toHaveClass('dark')
    expect(await collectionList.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor)).not.toBe(darkThumb)
    await collectionList.hover()
    await popup.locator('#root').screenshot({ path: testInfo.outputPath('capture-annotations-light.png'), animations: 'disabled' })
    await popup.getByLabel('Color theme').selectOption('dark')
    await popup.getByRole('button', { name: 'Save to Inbox', exact: true }).click()
    await expect(popup.getByText('Saved to Inbox', { exact: true })).toBeVisible()
    expect(imported[0]).toEqual({ path: '/api/papers/import', body: { identifier: '10.1000/browser-test', library_id: 'lib_2' } })
    await expect(popup.getByRole('button', { name: 'Save again' })).toBeEnabled()
    expect(annotations).toEqual([
      { path: '/api/batch/items', body: { items: [{ id: 'item_1', itemType: 'paper' }], libraryId: 'lib_2', action: 'add_to_collection', collectionId: 'c_child' } },
      { path: '/api/batch/items', body: { items: [{ id: 'item_1', itemType: 'paper' }], libraryId: 'lib_2', action: 'add_tags', tags: ['survey', 'useful'] } },
      { path: '/api/papers/item_1/notes', body: { name: 'Capture note', type: 'file', content: '<p>Compare with current work.</p>', clientRequestId: expect.any(String) } },
    ])

    await popup.getByLabel(/Tags/).fill('follow-up')
    await popup.getByRole('button', { name: 'Save again' }).click()
    await expect(popup.getByText('Already in your library')).toBeVisible()
    await expect(popup.getByText('The existing item and its reading status were kept.')).toBeVisible()
    expect(annotations).toHaveLength(3)
    await popup.getByRole('button', { name: 'Add annotations to existing item' }).click()
    await expect(popup.getByRole('button', { name: 'Save to Inbox', exact: true })).toBeEnabled()
    expect(annotations.at(-1).body).toMatchObject({ action: 'add_tags', tags: ['follow-up'] })

    for (const [identifier, path, normalized] of [
      ['https://example.org/article', '/api/websites/import', 'https://example.org/article'],
      ['https://github.com/owner/repo/tree/main', '/api/github-repos/import', 'https://github.com/owner/repo'],
    ]) {
      await popup.getByLabel('DOI, arXiv ID, or URL').fill(identifier)
      await popup.getByRole('button', { name: 'Save to Inbox', exact: true }).click()
      await expect(popup.getByText('Saved to Inbox', { exact: true })).toBeVisible()
      expect(imported.at(-1)).toEqual({ path, body: { url: normalized, library_id: 'lib_2' } })
    }
    await popup.reload()
    await expect(popup.getByRole('heading', { name: 'Save to Inbox' })).toBeVisible()
    await expect(popup.getByLabel('Save to library')).toHaveValue('lib_2')
    await expect(popup.getByLabel('Color theme')).toHaveValue('dark')

    // Context-menu event handling and target extraction are covered in contextMenu.test.
    // Here exercise the browser/session/window handoff with each resulting intent.
    await worker.evaluate(async () => {
      await chrome.contextMenus.update('researchos-save-to-inbox', { title: 'Save to ResearchOS' })
    })
    for (const [contextType, identifier, type, reason] of [
      ['selection', '10.1000/context-selection', 'paper', 'Selected text'],
      ['link', 'https://example.org/linked-article', 'website', 'Right-clicked link'],
      ['page', '10.1000/context-page', 'paper', 'Current page'],
    ]) {
      const previousImports = imported.length
      const opened = context.waitForEvent('page')
      const captureId = await worker.evaluate(async capture => {
        const id = crypto.randomUUID()
        const key = `researchos.contextCapture.${id}`
        await chrome.storage.session.set({ [key]: capture })
        const window = await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html?capture=${id}`), type: 'popup', width: 420, height: 680 })
        await chrome.storage.session.set({ [key]: { ...capture, windowId: window.id } })
        return id
      }, { context: contextType, identifier, page: { title: identifier }, source: {
        type, identifier, reason,
        buttonLabel: { page: 'Use this page', link: 'Use this link', selection: 'Use this selection' }[contextType],
      }, error: '' })
      const captureWindow = await opened
      await expect(captureWindow.getByRole('heading', { name: 'Save to Inbox' })).toBeVisible()
      await expect(captureWindow.getByLabel('DOI, arXiv ID, or URL')).toHaveValue(identifier)
      await expect(captureWindow.getByLabel('Save to library')).toHaveValue('lib_2')
      await expect(captureWindow.getByText(reason)).toBeVisible()
      await expect(captureWindow.getByRole('button', { name: { page: 'Use this page', link: 'Use this link', selection: 'Use this selection' }[contextType] })).toBeVisible()
      expect(imported.length).toBe(previousImports)
      if (contextType === 'link') {
        for (const theme of ['light', 'dark']) {
          await captureWindow.getByLabel('Color theme').selectOption(theme)
          await captureWindow.locator('#root').screenshot({ path: testInfo.outputPath(`context-capture-${theme}.png`), animations: 'disabled' })
        }
      }
      await captureWindow.getByRole('button', { name: 'Save to Inbox', exact: true }).click()
      await expect(captureWindow.getByText('Saved to Inbox', { exact: true })).toBeVisible()
      expect(imported.at(-1)).toEqual({
        path: type === 'paper' ? '/api/papers/import' : '/api/websites/import',
        body: { [type === 'paper' ? 'identifier' : 'url']: identifier, library_id: 'lib_2' },
      })
      await captureWindow.close()
      await expect.poll(() => worker.evaluate(async id => (await chrome.storage.session.get(`researchos.contextCapture.${id}`))[`researchos.contextCapture.${id}`], captureId)).toBeUndefined()
    }
    expect(errors).toEqual([])
  } finally {
    await context?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
