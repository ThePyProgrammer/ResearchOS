import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../context/ThemeContext'
import App from './App'
import { DEFAULT_SETTINGS } from './core'

vi.mock('./capture', () => ({ captureActivePage: vi.fn(async () => ({ url: 'https://example.org/article', title: 'An interesting article' })) }))

let listeners, saved, connected
const library = { id: 'lib_1', name: 'My Library' }
const mount = () => render(<ThemeProvider><App /></ThemeProvider>)

beforeEach(() => {
  connected = true
  saved = null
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

  it('disables saving when the destination library has been deleted', async () => {
    chrome.runtime.sendMessage.mockImplementation(async message => {
      if (message.type === 'GET_STATE') return { ok: true, data: { settings: { ...DEFAULT_SETTINGS, connected: true, libraryId: 'deleted' } } }
      return { ok: true, data: [library] }
    })
    mount()
    await screen.findByRole('heading', { name: 'Save to Inbox' })
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Save to library'), { target: { value: library.id } })
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeEnabled()
  })
})
