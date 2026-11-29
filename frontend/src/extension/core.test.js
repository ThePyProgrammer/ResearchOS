import { describe, expect, it } from 'vitest'
import { apiError, detectSource, extractDoi, importRequest, itemUrl, normalizeBase, permissionOrigin, sourceFromPage } from './core'

describe('extension source detection', () => {
  it.each([
    ['10.1038/s41586-024-07487-w', 'paper'],
    ['DOI: 10.1000/test', 'paper'],
    ['https://doi.org/10.1000/test', 'paper'],
    ['2303.01234v2', 'paper'],
    ['arXiv:2303.01234', 'paper'],
    ['https://arxiv.org/html/2303.01234v2', 'paper'],
    ['https://openreview.net/forum?id=abc', 'paper'],
    ['https://zenodo.org/records/123456', 'paper'],
    ['https://example.org/paper.pdf?download=1', 'paper'],
    ['https://publisher.org/doi/10.1000/abc', 'paper'],
    ['https://github.com/owner/repo/tree/main', 'github'],
    ['https://example.org/article', 'website'],
    ['https://github.com/owner', 'website'],
    ['https://github.com.evil.test/owner/repo', 'website'],
    ['chrome://extensions', undefined],
    ['file:///private/paper.pdf', undefined],
    ['javascript:alert(1)', undefined],
    ['https://user:password@example.org', undefined],
  ])('classifies %s as %s', (value, type) => {
    expect(detectSource(value)?.type).toBe(type)
  })

  it('preserves DOI suffixes and normalizes repository and HTML reader URLs', () => {
    expect(extractDoi('https://doi.org/10.1000%2Ffoo(1)?utm_source=test')).toBe('10.1000/foo(1)')
    expect(detectSource('https://github.com/owner/repo.git/issues/1').identifier).toBe('https://github.com/owner/repo')
    expect(detectSource('https://arxiv.org/html/2303.01234v2').identifier).toBe('https://arxiv.org/abs/2303.01234v2')
  })

  it('prefers an explicit selection, then scholarly metadata, then the page URL', () => {
    const page = { url: 'https://publisher.test/article', doi: '10.1000/article', selection: '10.1000/selected' }
    expect(sourceFromPage(page).identifier).toBe('10.1000/selected')
    expect(sourceFromPage({ ...page, selection: 'ordinary selected text' }).identifier).toBe('10.1000/article')
    expect(sourceFromPage({ url: page.url }).type).toBe('website')
    expect(sourceFromPage({ url: 'chrome://newtab' })).toBeNull()
    expect(sourceFromPage({ url: page.url, paperUrl: 'javascript:alert(1)' }).type).toBe('website')
  })

  it('keeps GitHub repositories as repos when CITATION metadata includes a DOI', () => {
    expect(sourceFromPage({ url: 'https://github.com/owner/repo', doi: '10.1000/software' }).type).toBe('github')
  })
})

describe('extension API contracts', () => {
  it('uses existing import endpoints and always passes a library ID', () => {
    expect(importRequest('doi:10.1000/paper', 'auto', 'lib_1')).toEqual({ type: 'paper', path: '/api/papers/import', body: { identifier: '10.1000/paper', library_id: 'lib_1' } })
    expect(importRequest('https://example.org', 'auto', 'lib_2')).toMatchObject({ path: '/api/websites/import', body: { url: 'https://example.org', library_id: 'lib_2' } })
    expect(importRequest('https://github.com/owner/repo/issues', 'auto', 'lib_2')).toMatchObject({ path: '/api/github-repos/import', body: { url: 'https://github.com/owner/repo', library_id: 'lib_2' } })
    expect(importRequest('https://publisher.org/article', 'paper', 'lib_2').path).toBe('/api/papers/import')
    expect(importRequest('https://arxiv.org/abs/2303.01234', 'website', 'lib_2').path).toBe('/api/websites/import')
    expect(() => importRequest('10.1000/paper', 'auto', '')).toThrow('destination library')
    expect(() => importRequest('10.1000/paper', 'website', 'lib_1')).toThrow('full http')
    expect(() => importRequest('https://example.org', 'github', 'lib_1')).toThrow('GitHub repository')
  })

  it('validates server URLs and constructs host permissions without port numbers', () => {
    expect(normalizeBase(' http://localhost:8000/ ')).toBe('http://localhost:8000')
    expect(permissionOrigin('http://localhost:8000')).toBe('http://localhost/*')
    expect(permissionOrigin('https://example.org/research')).toBe('https://example.org/*')
    for (const invalid of ['file:///tmp', 'https://user:secret@example.org', 'https://example.org?token=secret', 'https://example.org/#fragment']) expect(() => normalizeBase(invalid)).toThrow()
    expect(itemUrl('https://example.org/app/', 'github', 'repo/123')).toBe('https://example.org/app/library/github-repo/repo%2F123')
  })

  it('makes FastAPI validation and server errors readable', () => {
    expect(apiError({ detail: [{ msg: 'Invalid URL' }] }, 422)).toBe('Invalid URL')
    expect(apiError({ detail: 'Rate limited' }, 429)).toBe('Rate limited')
    expect(apiError({}, 500)).toContain('500')
  })
})
