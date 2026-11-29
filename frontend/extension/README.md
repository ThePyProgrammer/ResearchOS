# ResearchOS Chrome extension

Save papers, DOIs, arXiv IDs, websites, and GitHub repositories to a ResearchOS library's **Inbox**, using the same imports and duplicate detection as Quick Add in the app. The popup shares the app's Tailwind color palette and theme provider, with light, dark, and system modes.

## Build and install

From the repository root:

```sh
cd frontend
npm ci
npm run build:extension
```

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `frontend/extension/dist`.
3. Pin **ResearchOS — Save to Inbox** in Chrome's extensions menu.
4. Open the popup and connect it to your running ResearchOS backend (default `http://localhost:8000`) and app (default `http://localhost:5173`). Allow Chrome's request for access to your server.
5. Choose the destination library and click **Save to Inbox**.

Rebuild and click **Reload** on `chrome://extensions` after changing the source. No additional npm dependency is required. For an existing database, run [`038_library_scoped_github_urls.sql`](../../backend/migrations/038_library_scoped_github_urls.sql) in the Supabase SQL editor, then restart the backend. This removes the old global GitHub URL constraint so the same repository can be saved independently in different libraries; duplicates within a library remain blocked. Fresh installs using `schema.sql` already include the corrected indexes.

## Capturing research

- Click the toolbar icon or press **Alt+Shift+S** to open the popup. Customize the shortcut at `chrome://extensions/shortcuts`.
- The extension uses the current page's URL and explicit scholarly metadata such as `citation_doi`. A selected DOI, arXiv identifier, or URL takes precedence.
- Paste an identifier or URL to save something other than the current page.
- **Auto** recognizes DOI/arXiv, OpenReview, Zenodo, PDF and GitHub links. Use **Paper** for publisher pages without scholarly metadata, **Website** to keep a page as a website, or **GitHub** for a repository. Chrome-internal pages and local files cannot be captured; paste a public identifier instead.
- Every new item uses the existing backend import endpoint and starts with `status="inbox"`. Existing duplicates retain their reading status. The extension does not move read items back to Inbox.
- Imports run in the extension service worker and normally finish even if the popup closes. Reopen the popup to see the result and recent captures. Import results do not add persistent toolbar badges while browsing other pages.
- The last five successful imports or duplicate results are stored locally; the popup shows the latest three. Switching to another backend clears that history. Theme preference is stored separately in the extension; its colors match the app, but its preference does not sync to the app's browser tab.

## Connections and privacy

The backend writes to the same Supabase database configured for your ResearchOS app. Do not enter Supabase credentials into the extension. Keep the backend running when saving. Hosted installations can enter their own HTTPS backend and app URLs, including a path prefix. A trailing `/api` on the backend address is accepted and normalized.

The extension follows this repository's current unauthenticated backend API. Deployments behind an additional sign-in proxy or custom token authentication need a corresponding authentication integration; this extension does not copy browser sessions or store database keys.

Required permissions are `activeTab`, `scripting`, and `storage`. Page metadata is read only when opening the popup. Server access is requested for the configured hostname on connection; Chrome host permissions cover that host's ports, but fetches use the exact configured URL. No permanent access to every page, browsing history, third-party fonts, or analytics is requested. Only the identifier/URL and library ID are sent to ResearchOS. The backend's usual metadata and AI behavior still applies.

If a request loses its connection, times out, or the browser stops during a save, the result may be uncertain even if ResearchOS completed the import. Check Inbox before retrying. The extension never automatically replays a write. Requests time out after 25 seconds to respect Chrome's service-worker fetch limit.

## Validation

```sh
cd frontend
npm run test:run -- src/extension
npx playwright install chromium
npm run test:extension
```

The browser test loads a disposable copy of the built Manifest V3 extension in Chromium and uses a local mock API, without contacting your database. It grants only the mock server's host in that disposable copy, since headless Chromium cannot display Chrome's native optional-permission prompt. It verifies service-worker imports for all three item types, library selection, duplicate handling, real script injection, theme persistence, and light/dark screenshots. The shipped manifest retains optional server access only. Browser output is under `frontend/test-results/extension`.

Chrome references: [host permissions and network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [runtime permission requests](https://developer.chrome.com/docs/extensions/reference/api/permissions), and [service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
