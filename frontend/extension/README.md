# ResearchOS Chrome extension

Save papers, DOIs, arXiv IDs, websites, and GitHub repositories to a ResearchOS library's **Inbox**, using the same imports and duplicate detection as Quick Add in the app. The popup shares the app's Tailwind color palette and theme provider, with light, dark, and system modes.

## Preview

These screenshots show the actual popup running in Chromium with a local demo backend. They use test identifiers and library names rather than private library data.

| Light mode | Dark mode |
| --- | --- |
| ![ResearchOS capture popup in light mode](screenshots/popup-light.png) | ![ResearchOS capture popup in dark mode](screenshots/popup-dark.png) |

Right-click capture opens a separate window with the clicked target and destination library ready for confirmation:

| Light mode | Dark mode |
| --- | --- |
| ![Right-clicked link capture window in light mode](screenshots/context-capture-light.png) | ![Right-clicked link capture window in dark mode](screenshots/context-capture-dark.png) |

The optional organization section lets you choose collections, tags, and a capture note before submitting:

| Light mode | Dark mode |
| --- | --- |
| ![Expanded organization fields in light mode](screenshots/capture-annotations-light.png) | ![Expanded organization fields in dark mode](screenshots/capture-annotations-dark.png) |

## Capabilities

| Capability | Current behavior |
| --- | --- |
| Capture the current page | Prefills from the active tab's URL, selected identifier, or explicit scholarly metadata. |
| Capture with a right-click | Opens the same capture UI in a small window for the clicked page, link, or selected identifier; waits for you to confirm Save. |
| Paste an identifier | Accepts DOIs, arXiv IDs, and HTTP/HTTPS URLs independently of the current page. |
| Choose an item type | Automatically detects papers, websites, and GitHub repositories, with manual type overrides. |
| Choose a destination | Saves new items to Inbox in the selected ResearchOS library. |
| Organize while saving | Optionally choose nested collections, add comma-separated tags, and create a capture note. |
| Fetch metadata | Uses the existing backend import endpoints, including their normal metadata lookup and paper PDF download behavior where supported. |
| Handle duplicates | Shows the existing item without resetting its reading status; website and repository checks respect the selected library. |
| Save in the background | Continues normal imports after the popup closes, persists results, and avoids automatically replaying uncertain writes. |
| Revisit saved items | Opens an imported item in ResearchOS and shows the latest three of five locally stored recent captures. |
| Match the app | Reuses the app's palette and theme provider, with independently persisted light, dark, and system preferences. |
| Connect to a workspace | Supports a configured local or hosted backend and app URL; requests Chrome host access when connecting. |

This is an unpacked Chrome extension that depends on a running ResearchOS backend. It saves through the app's existing import pipeline; it does not add full-page archival, local PDF upload, offline sync, or authentication for protected deployments. Toolbar badges do not persist while browsing unrelated pages.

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
- Right-click a web page, link, or selected DOI/arXiv identifier/URL and choose **Save to ResearchOS**. A small capture window shows that target and your last saved library. Review it and click **Save to Inbox**; opening the window does not import anything automatically.
- Right-clicked links and selections take precedence over the containing page. Invalid selections stay in the input with an explanation so you can correct them. Page captures can use scholarly metadata, including metadata inside a clicked frame where Chrome allows access.
- Each right-click capture has its own temporary target, so opening another capture does not replace one you are reviewing. Closing the capture window clears that target; browser restart or extension reload clears all temporary targets. A capture window restored after that asks you to capture again.
- The extension uses the current page's URL and explicit scholarly metadata such as `citation_doi`. A selected DOI, arXiv identifier, or URL takes precedence.
- Paste an identifier or URL to save something other than the current page.
- **Auto** recognizes DOI/arXiv, OpenReview, Zenodo, PDF and GitHub links. Use **Paper** for publisher pages without scholarly metadata, **Website** to keep a page as a website, or **GitHub** for a repository. Chrome-internal pages and local files cannot be captured; paste a public identifier instead.
- Every new item uses the existing backend import endpoint and starts with `status="inbox"`. Existing duplicates retain their reading status. The extension does not move read items back to Inbox.
- Expand **Organize & add a note** to choose collections in the destination library, add comma-separated tags, or write a short capture note. Collections are refreshed when you change libraries. A capture note becomes a new note attached to the saved item. All fields are optional.
- For a duplicate, review the requested annotations and choose **Add annotations to existing item** or **Skip annotations**. Tags and collection memberships are additive, and notes are created separately. Existing reading status and notes are preserved.
- When an import succeeds and an annotation fails, the item remains saved. Choose **Retry failed annotations** to retry the remaining operations, including a capture note whose response was interrupted. Dismiss remaining annotations if you want to move on.
- Imports run in the extension service worker and normally finish even if the popup closes. Reopen the popup to see the result and recent captures. Import results do not add persistent toolbar badges while browsing other pages.
- The last five successful imports or duplicate results are stored locally; the popup shows the latest three. Switching to another backend clears that history. Theme preference is stored separately in the extension; its colors match the app, but its preference does not sync to the app's browser tab.

## Connections and privacy

The backend writes to the same Supabase database configured for your ResearchOS app. Do not enter Supabase credentials into the extension. Keep the backend running when saving. Hosted installations can enter their own HTTPS backend and app URLs, including a path prefix. A trailing `/api` on the backend address is accepted and normalized.

The extension follows this repository's current unauthenticated backend API. Deployments behind an additional sign-in proxy or custom token authentication need a corresponding authentication integration; this extension does not copy browser sessions or store database keys.

Required permissions are `activeTab`, `scripting`, `storage`, and `contextMenus`. Page metadata is read only when you open the toolbar popup or choose to capture a page from the context menu. Link/selection captures use the explicit target without reading the containing page's metadata. Temporary right-click targets live in extension session storage and are removed when their capture window closes. Server access is requested for the configured hostname on connection; Chrome host permissions cover that host's ports, but fetches use the exact configured URL. No permanent access to every page, browsing history, third-party fonts, or analytics is requested. ResearchOS receives the identifier/URL, library ID, and any annotations you explicitly choose. Pending annotations are kept locally so they can be retried, and capture note text is cleared from the saved job after success or dismissal. The backend's usual metadata and AI behavior still applies.

If a request loses its connection, times out, or the browser stops during a save, the result may be uncertain even if ResearchOS completed the import. Check Inbox before retrying the import. Annotation retries are explicit, use additive metadata operations and a stable note request ID, and never repeat the import. Requests time out after 25 seconds to respect Chrome's service-worker fetch limit.

## Potential future additions

These are ideas for later work, not capabilities included in this release. The order groups related changes rather than committing to a delivery schedule.

| Addition | What it would enable | Implementation considerations |
| --- | --- | --- |
| Batch capture | Import selected tabs, bookmarks, or a pasted list of identifiers. | Show per-item progress, cancellation, duplicate review, and rate limits. |
| PDF attachment upload | Upload a local or already-open PDF when a DOI or public paper link is unavailable. | Use the app's PDF metadata and upload flow, with explicit file selection and size limits. |
| Offline capture queue | Keep unsent captures until the backend is available. | Add server-side idempotency or reconciliation before automatically retrying writes. |
| Full-page snapshots and highlights | Preserve article text, selections, and source context alongside an item. | Define storage, provenance, and a user-approved page-content capture flow. |
| Authentication and workspace profiles | Connect to protected deployments and switch between multiple servers. | Integrate the deployment's auth flow, isolate credentials and history, and support sign-out. |
| Site-specific paper detection | Improve capture from more publisher layouts and richer scholarly metadata. | Add focused adapters and fixtures; keep DOI extraction tied to the actual article. |
| Contextual saved state | Indicate whether the current page is already in the selected library. | Use a read-only lookup, URL/DOI normalization, and library-specific state; never reuse the last import's status globally. |
| Better long-running import progress | Follow slow metadata/PDF imports and recover across browser restarts. | Introduce backend import jobs and status polling rather than extending a single POST indefinitely. |
| Firefox and Edge packages | Make capture available in other browsers. | Verify browser API, Manifest V3, permissions, and packaging compatibility separately. |
| Store distribution and release archives | Install updates without rebuilding or loading the folder manually. | Prepare a privacy disclosure, versioned artifacts, signing, and a release process. |

## Validation

```sh
cd frontend
npm run test:run -- src/extension
npx playwright install chromium
npm run test:extension
```

The browser test loads a disposable copy of the built Manifest V3 extension in Chromium and uses a local mock API, without contacting your database. It grants only the mock server's host in that disposable copy, since headless Chromium cannot display Chrome's native optional-permission prompt. It verifies service-worker imports for all three item types, library selection, duplicate handling, real script injection, theme persistence, and light/dark screenshots. It also checks menu registration and capture-window/session handoff for page, link, and selection intents, including explicit save confirmation and cleanup. Context-menu event handling and target extraction are covered by unit tests rather than automating Chrome's native menu. The shipped manifest retains optional server access only. Browser output is under `frontend/test-results/extension`.

Chrome references: [host permissions and network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [runtime permission requests](https://developer.chrome.com/docs/extensions/reference/api/permissions), and [service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
