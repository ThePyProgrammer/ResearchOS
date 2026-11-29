import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../context/ThemeContext'
import App from './App'
import { DEFAULT_SETTINGS } from './core'
import { captureActivePage } from './capture'

vi.mock('./capture', () => ({ captureActivePage: vi.fn(async () => ({ url: 'https://example.org/article', title: 'An interesting article' })) }))

let listeners, saved, connected, capture
const library = { id: 'lib_1', name: 'My Library' }
const mount = () => render(<ThemeProvider><App /></ThemeProvider>)

beforeEach(() => {
  connected = true
  saved = null
  capture = { identifier: '10.1000/selected', context: 'selection', page: { title: '10.1000/selected' }, source: { type: 'paper', identifier: '10.1000/selected', reason: 'Selected text', buttonLabel: 'Use this selection' } }
  listeners = new Set()
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal('chrome', {
    permissions: { request: vi.fn(async () => true) },
    tabs: { create: vi.fn() },
    storage: { onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) } },
    runtime: { sendMessage: vi.fn(async message => {
      if (message.type === 'GET_STATE') return { ok: true, data: { settings: { ...DEFAULT_SETTINGS, connected, libraryId: library.id } } }
      if (message.type === 'LIBRARIES') return { ok: true, data: [library] }
      if (message.type === 'GET_CONTEXT_CAPTURE') return { ok: true, data: capture }
      if (message.type === 'CONNECT') return { ok: true, data: { settings: { ...DEFAULT_SETTINGS, ...message.settings, connected: true, libraryId: library.id }, libraries: [library] } }
      if (message.type === 'SAVE') {
        saved = message
        return { ok: true, data: { id: 'job_1', status: 'saved', title: 'An interesting article', libraryName: library.name, url: 'http://localhost:5173/library/website/w_1' } }
      }
    }) },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.classList.remove('dark')
  localStorage.clear()
  window.history.replaceState({}, '', '/')
})

describe('extension popup', () => {
  it('prefills the page, lets the user save into Inbox, and opens the saved item', async () => {
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('https://example.org/article')
    expect(screen.getByLabelText('Save to library')).toHaveValue(library.id)
    fireEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }))
    await screen.findByText('Saved to Inbox')
    expect(saved).toMatchObject({ identifier: 'https://example.org/article', mode: 'auto', libraryId: library.id })
    fireEvent.click(screen.getByRole('button', { name: 'Open in ResearchOS' }))
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'http://localhost:5173/library/website/w_1' })
  })

  it('supports explicit type overrides and blocks unsupported identifiers', async () => {
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    fireEvent.change(screen.getByLabelText('DOI, arXiv ID, or URL'), { target: { value: 'https://publisher.org/paper' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Paper' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }))
    await waitFor(() => expect(saved?.mode).toBe('paper'))
    fireEvent.change(screen.getByLabelText('DOI, arXiv ID, or URL'), { target: { value: 'chrome://newtab' } })
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
  })

  it('connects through an explicit host permission request and preserves form input', async () => {
    connected = false
    mount()
    await screen.findByRole('heading', { name: 'Connect your workspace' })
    fireEvent.change(screen.getByLabelText(/Backend address/), { target: { value: 'https://research.example.org/api' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to ResearchOS' }))
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://research.example.org/*'] })
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'CONNECT', settings: expect.objectContaining({ backendUrl: 'https://research.example.org' }) }))
  })

  it('changes and persists light/dark/system themes with the app theme provider', async () => {
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    fireEvent.change(screen.getByLabelText('Color theme'), { target: { value: 'dark' } })
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('researchos.theme')).toBe('dark')
    fireEvent.change(screen.getByLabelText('Color theme'), { target: { value: 'light' } })
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('updates from the background after a save and keeps duplicates separate from success', async () => {
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    act(() => listeners.forEach(fn => fn({ job: { newValue: { status: 'duplicate', title: 'Existing paper', itemStatus: 'read', url: 'http://localhost:5173/library/paper/p_1' } } }, 'local')))
    expect(screen.getByText('Already in your library')).toBeInTheDocument()
    expect(screen.queryByText('Saved to Inbox')).not.toBeInTheDocument()
    expect(screen.getByText(/existing item and its reading status were kept/)).toBeInTheDocument()
  })

  it.each([false, true])('disables saving when the library is deleted (context window: %s)', async contextWindow => {
    if (contextWindow) window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    chrome.runtime.sendMessage.mockImplementation(async message => {
      if (message.type === 'GET_STATE') return { ok: true, data: { settings: { ...DEFAULT_SETTINGS, connected: true, libraryId: 'deleted' } } }
      if (message.type === 'GET_CONTEXT_CAPTURE') return { ok: true, data: capture }
      return { ok: true, data: [library] }
    })
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Save to library'), { target: { value: library.id } })
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeEnabled()
  })

  it('prefills the right-click target and waits for confirmation before importing', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    captureActivePage.mockClear()
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(captureActivePage).not.toHaveBeenCalled()
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('10.1000/selected')
    expect(screen.getByLabelText('Save to library')).toHaveValue(library.id)
    expect(screen.getByText('Selected text')).toBeInTheDocument()
    expect(saved).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }))
    await screen.findByText('Saved to Inbox')
    expect(saved).toMatchObject({ identifier: '10.1000/selected', libraryId: library.id })
  })

  it('retains an invalid selection until the user corrects it', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    capture = { identifier: 'ordinary prose', source: null, error: 'Edit the input before saving.' }
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('ordinary prose')
    expect(screen.getByRole('alert')).toHaveTextContent('Edit the input')
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('DOI, arXiv ID, or URL'), { target: { value: '10.1000/corrected' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeEnabled()
  })

  it('preserves the context target through first-time connection setup', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    connected = false
    mount()
    await screen.findByRole('heading', { name: 'Connect your workspace' })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to ResearchOS' }))
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('10.1000/selected')
    expect(saved).toBeNull()
  })

  it('reports a missing context capture without substituting the active page', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=expired')
    const sendMessage = chrome.runtime.sendMessage.getMockImplementation()
    chrome.runtime.sendMessage.mockImplementation(message => message.type === 'GET_CONTEXT_CAPTURE'
      ? { ok: false, error: 'This capture is no longer available.' } : sendMessage(message))
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent('no longer available')
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
  })

  it('preserves the target and blocks saving when the backend is unavailable', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    const sendMessage = chrome.runtime.sendMessage.getMockImplementation()
    chrome.runtime.sendMessage.mockImplementation(message => message.type === 'LIBRARIES'
      ? { ok: false, error: 'Could not reach ResearchOS.' } : sendMessage(message))
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('10.1000/selected')
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach ResearchOS')
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
    expect(saved).toBeNull()
  })

  it('keeps a new context target while another item finishes saving', async () => {
    window.history.replaceState({}, '', '/popup.html?capture=test-capture')
    const sendMessage = chrome.runtime.sendMessage.getMockImplementation()
    chrome.runtime.sendMessage.mockImplementation(message => message.type === 'GET_STATE'
      ? { ok: true, data: { settings: { ...DEFAULT_SETTINGS, connected: true, libraryId: library.id }, job: { status: 'saving', identifier: '10.1000/other', libraryId: library.id } } }
      : sendMessage(message))
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByLabelText('DOI, arXiv ID, or URL')).toHaveValue('10.1000/selected')
    expect(screen.getByRole('button', { name: 'Saving to Inbox…' })).toBeDisabled()
    expect(saved).toBeNull()
  })
})
