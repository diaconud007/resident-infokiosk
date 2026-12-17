# Resident InfoKiosk

**A self-hosted digital information kiosk for residential communities.**

Resident InfoKiosk is a web-based digital noticeboard designed for apartment buildings, homeowners' associations, and residential communities. It provides a centrally managed display for PDF notices and announcements, a browser-based administration panel, synchronized slideshow controls, optional Magic FM playback, and basic system-health monitoring.

> **Implementation note:** This documentation describes the application source inspected in release `1.3.2` (repository archive `pm55-infokiosk-v1.3.2.zip`). The current deployment was named **PM55 InfoKiosk**. The project/repository name can be **Resident InfoKiosk** without changing the existing container, service, or data-directory names. Some deployment-specific values (domain name, Tailscale device name, user account, and exact host configuration) must be adapted to the target server.

---

## Table of contents

- [1. Product overview](#1-product-overview)
- [2. High-Level Design (HLD)](#2-high-level-design-hld)
  - [2.1 Architecture diagram](#21-architecture-diagram)
  - [2.2 Main components](#22-main-components)
  - [2.3 Runtime request flows](#23-runtime-request-flows)
  - [2.4 Network ports and trust boundaries](#24-network-ports-and-trust-boundaries)
- [3. Application behaviour and components](#3-application-behaviour-and-components)
  - [3.1 Admin interface](#31-admin-interface)
  - [3.2 Display interface](#32-display-interface)
  - [3.3 PDF processing and rendering](#33-pdf-processing-and-rendering)
  - [3.4 Shared settings and playback state](#34-shared-settings-and-playback-state)
  - [3.5 Magic FM integration](#35-magic-fm-integration)
  - [3.6 Health monitoring and display heartbeat](#36-health-monitoring-and-display-heartbeat)
  - [3.7 Persistent data layout](#37-persistent-data-layout)
- [4. API reference](#4-api-reference)
  - [4.1 API conventions](#41-api-conventions)
  - [4.2 Authentication endpoints](#42-authentication-endpoints)
  - [4.3 Document endpoints](#43-document-endpoints)
  - [4.4 Settings endpoints](#44-settings-endpoints)
  - [4.5 Playback endpoints](#45-playback-endpoints)
  - [4.6 Display heartbeat endpoint](#46-display-heartbeat-endpoint)
  - [4.7 Health endpoints](#47-health-endpoints)
  - [4.8 Magic FM endpoints](#48-magic-fm-endpoints)
  - [4.9 HTTP status codes and common errors](#49-http-status-codes-and-common-errors)
- [5. Server prerequisites](#5-server-prerequisites)
  - [5.1 Recommended host sizing](#51-recommended-host-sizing)
  - [5.2 Supported operating system and packages](#52-supported-operating-system-and-packages)
  - [5.3 Prepare the Ubuntu host](#53-prepare-the-ubuntu-host)
  - [5.4 Docker Engine and Compose plugin](#54-docker-engine-and-compose-plugin)
  - [5.5 Hostname, firewall and network planning](#55-hostname-firewall-and-network-planning)
  - [5.6 Optional TV/display preparation](#56-optional-tvdisplay-preparation)
- [6. Installation](#6-installation)
  - [6.1 Create the application directory](#61-create-the-application-directory)
  - [6.2 Configure the release](#62-configure-the-release)
  - [6.3 Build and start the application](#63-build-and-start-the-application)
  - [6.4 Create the first administrator password](#64-create-the-first-administrator-password)
  - [6.5 Verify the installation](#65-verify-the-installation)
  - [6.6 Open the application](#66-open-the-application)
  - [6.7 Configure the TV display](#67-configure-the-tv-display)
- [7. Maintenance and administration](#7-maintenance-and-administration)
  - [7.1 Change or reset the Admin password](#71-change-or-reset-the-admin-password)
  - [7.2 Install and manage the Magic FM service](#72-install-and-manage-the-magic-fm-service)
  - [7.3 Enable service startup without an interactive login](#73-enable-service-startup-without-an-interactive-login)
  - [7.4 Install and configure Tailscale](#74-install-and-configure-tailscale)
  - [7.5 Configure Tailscale HTTPS with Serve](#75-configure-tailscale-https-with-serve)
  - [7.6 Application operations and useful commands](#76-application-operations-and-useful-commands)
  - [7.7 Logs and diagnostics](#77-logs-and-diagnostics)
- [8. Backup and restore](#8-backup-and-restore)
- [9. Upgrade and rollback](#9-upgrade-and-rollback)
- [10. Security considerations](#10-security-considerations)
- [11. Troubleshooting](#11-troubleshooting)
- [12. Repository structure](#12-repository-structure)
- [13. Configuration reference](#13-configuration-reference)
- [14. Development workflow](#14-development-workflow)
- [15. Known implementation details and limitations](#15-known-implementation-details-and-limitations)
- [16. License](#16-license)

---

# 1. Product overview

Resident InfoKiosk is intended to replace or complement a physical noticeboard with a centrally managed digital display.

### Main capabilities

- Upload, publish, unpublish, reorder, preview, and delete PDF notices.
- Display published PDF documents on a TV or kiosk screen.
- Automatically advance through the pages of published documents.
- Synchronize slideshow state between the Admin panel and Display screen.
- Synchronize display settings between multiple Admin browser sessions.
- Configure the announcement ticker (text, size, speed, colours, and static/scrolling behaviour).
- Configure PDF page interval and zoom.
- Enable an optional Christmas/snowfall visual effect.
- Control Magic FM playback through a host-side `mpv` process.
- Display system component health and the last-seen status of the TV display.
- Protect administrative operations with a single Admin account and server-side sessions.
- Run the web application in Docker while keeping application data on the host filesystem.

### Intended deployment model

The reference implementation is designed for one Linux server per residential community:

- One server hosts the web application and its API.
- One or more browsers can open the Admin interface.
- A TV or kiosk computer opens the Display interface.
- Optional Magic FM audio is played by the server's host operating system.
- Remote administration can be provided securely through a private Tailscale network.

The application is self-hosted. It does not require a third-party SaaS platform for normal operation.

---

# 2. High-Level Design (HLD)

## 2.1 Architecture diagram

```text
                      Administrator browser(s)
                      /infokiosk/admin
                              |
                              | HTTP(S), TCP 8080
                              v
+------------------------------------------------------------------+
|                         Ubuntu Server                             |
|                                                                  |
|  +------------------------------------------------------------+  |
|  | Docker container: pm55-infokiosk                           |  |
|  |                                                            |  |
|  |  Nginx :8080                                                |  |
|  |   - serves React/Vite static assets                         |  |
|  |   - routes /infokiosk/api/* to host API                     |  |
|  |   - applies request limits and basic security headers       |  |
|  +-------------------------------+----------------------------+  |
|                                  |                               |
|                                  | HTTP, loopback only           |
|                                  v                               |
|  +------------------------------------------------------------+  |
|  | Python HTTP API :8765                                       |  |
|  |                                                            |  |
|  |  - Admin authentication and sessions                        |  |
|  |  - PDF document metadata and file operations                |  |
|  |  - settings and playback state                               |  |
|  |  - display heartbeat and health details                     |  |
|  |  - Magic FM process control                                 |  |
|  +----------------------+----------------------+--------------+  |
|                         |                      |                 |
|                         v                      v                 |
|            ~/.local/share/pm55-infokiosk/      mpv process       |
|            data/                               (Magic FM stream)  |
|              - documents/                                         |
|              - documents.json                                      |
|              - settings.json                                       |
|              - playback.json                                       |
|              - admin-auth.json                                     |
|                                                                  |
|  systemd --user: pm55-magicfm.service                             |
+------------------------------------------------------------------+
              ^                              ^
              |                              |
       TV / kiosk browser               Optional remote admin
       /infokiosk/display               via Tailscale
```

The React application is served by Nginx. Nginx forwards API requests to the Python service. The Python service listens only on `127.0.0.1:8765`; it is not intended to be exposed directly to the LAN or Internet.

The Docker container uses host networking (`network_mode: host`). Consequently, Nginx binds to host port `8080`, and the host API is reachable by Nginx through loopback.

## 2.2 Main components

| Component | Technology | Responsibility |
|---|---|---|
| Admin UI | React 18, TypeScript, Vite | Document management, settings, authentication UI, system monitor |
| Display UI | React 18, TypeScript | Full-screen presentation of published PDF pages |
| PDF engine | PDF.js (`pdfjs-dist`) | Loads and rasterizes PDF documents in the browser |
| Static web server / reverse proxy | Nginx | Serves frontend assets and proxies API requests |
| Backend API | Python 3 standard-library HTTP server | Authentication, documents, settings, playback, health, Magic FM control |
| Persistent storage | Host filesystem, JSON metadata | Stores PDFs, document index, settings, playback and credentials |
| Audio player | `mpv` | Plays the Magic FM internet stream |
| Service manager | systemd user unit | Keeps the Magic FM controller running |
| Remote access (optional) | Tailscale | Private network connectivity and optional HTTPS endpoint |

## 2.3 Runtime request flows

### Admin page load

1. The administrator opens `/infokiosk/admin`.
2. Nginx returns the React application.
3. The frontend calls `/infokiosk/api/auth/status`.
4. The backend checks the session cookie and whether an Admin credential hash exists.
5. If the user is not authenticated, the login screen is displayed.
6. After successful login, the backend issues an HttpOnly session cookie.
7. The Admin UI loads document metadata, settings, playback state, Magic FM status, and health details.

### PDF publication and display

1. An authenticated administrator uploads one or more PDF files.
2. The browser sends `multipart/form-data` to `POST /infokiosk/api/documents`.
3. The backend validates the file extension and PDF signature, creates a UUID-based filename, stores the file, and updates `documents.json`.
4. The administrator publishes the document using `PATCH /infokiosk/api/documents/{id}` with `{"published": true}`.
5. The Display browser periodically refreshes the document list.
6. It filters the list to published documents, downloads their PDF files, and renders the pages using PDF.js.
7. The slideshow advances according to the configured page interval while playback is enabled.

### Shared playback

1. Admin or Display sends a partial update to `POST /infokiosk/api/playback`.
2. The backend merges the supplied values with the existing playback state and persists the result.
3. Both interfaces poll the playback endpoint and update their local state.
4. Playback state includes the current page index and whether automatic page advancement is enabled.

### Shared settings

1. Admin sends changed settings to `POST /infokiosk/api/settings`.
2. The backend merges the supplied fields into the stored settings object.
3. Other Admin sessions periodically reload the shared settings.
4. The Display interface periodically reloads settings and applies them to the presentation.

## 2.4 Network ports and trust boundaries

| Port | Bind address | Component | Exposure |
|---|---|---|---|
| TCP 8080 | Host network | Nginx / web application | LAN or Tailscale clients as required |
| TCP 8765 | `127.0.0.1` | Python API and Magic FM controller | Loopback only; do not expose directly |
| TCP 443 | Tailscale Serve, if enabled | HTTPS reverse proxy | Tailnet only, unless separately configured otherwise |

Do not publish port `8765` on the LAN or Internet. The intended access path is through Nginx on port `8080`.

---

# 3. Application behaviour and components

## 3.1 Admin interface

URL:

```text
http://<server-address>:8080/infokiosk/admin
```

The Admin interface is the control plane for the noticeboard.

Typical operations include:

- Uploading PDF files.
- Viewing the document list and preview.
- Publishing or withdrawing a document.
- Changing document order.
- Deleting documents.
- Editing the announcement ticker.
- Changing the page transition interval and zoom.
- Enabling or disabling Christmas Mood.
- Controlling slideshow playback.
- Controlling Magic FM.
- Viewing system health.
- Changing the administrator password.

The application has a single Admin account. There is no role-based access control or multi-user account management in the inspected release.

### Document lifecycle

A newly uploaded document is stored but is not automatically published. Publication is controlled by the `published` property in the document metadata.

- **Uploaded / unpublished:** available in Admin, not shown on the public Display.
- **Published:** included in the Display slideshow.
- **Withdrawn:** remains stored and manageable in Admin, but is excluded from the Display.
- **Deleted:** metadata and PDF file are removed. Deletion is not reversible unless a backup exists.

Document ordering is stored in the `order` property. The Display uses the same ordering when constructing the slideshow.

## 3.2 Display interface

URL:

```text
http://<server-address>:8080/infokiosk/display
```

The Display interface is intended for a TV or dedicated kiosk browser.

It:

- Loads published PDF documents.
- Converts PDF pages to browser-rendered images.
- Builds a single sequence of pages across all published documents.
- Advances automatically when playback is enabled.
- Synchronizes page position and playback state with Admin.
- Periodically reloads document metadata and shared settings.
- Sends a heartbeat to the backend every 10 seconds.
- Displays the Magic FM playback indicator.
- Supports display controls such as previous/next page, play/pause, fit-to-screen, and fullscreen.
- Can show the optional snowfall overlay.

The Display route is public by design. Do not treat it as an authenticated administrative interface.

## 3.3 PDF processing and rendering

PDF files are uploaded unchanged and stored on the server. PDF.js runs in the browser and renders pages to a canvas. The application then creates an image representation for display.

The shared PDF render scale is defined in:

```text
src/pdfRenderConfig.ts
```

In release 1.3.2 the value is:

```ts
export const PDF_RENDER_SCALE = 2;
```

A higher render scale improves text and table sharpness but increases memory use and rendering time. Large PDFs and low-powered kiosk devices may need more time and memory.

The application caches a small number of rendered pages in browser memory. This cache is not persistent storage.

## 3.4 Shared settings and playback state

Shared settings are persisted in `settings.json`; slideshow state is persisted in `playback.json`.

The Admin interface refreshes shared settings periodically. The Display interface also refreshes settings and playback state. This allows multiple browser sessions to converge on a common state without a separate WebSocket service.

Playback defaults to enabled when no playback state file exists:

```json
{
  "isPlaying": true,
  "currentPageIndex": 0,
  "revision": 0,
  "updatedAt": 0
}
```

The actual state is persisted after the first update. A previously saved paused state remains paused after a service restart.

## 3.5 Magic FM integration

Magic FM is an optional audio feature.

The Python backend starts and stops `mpv` as a child process. The stream configured in the inspected release is:

```text
https://live.magicfm.ro/magicfm.aacp
```

The controller:

- Starts `mpv` when the administrator requests playback.
- Stops the player on request.
- Reports whether playback is active.
- Runs a watchdog loop every five seconds.
- Attempts to relaunch the player if playback is still wanted but the `mpv` process has exited.

The controller runs as a **systemd user service**, not as a system-wide service. This is relevant for audio output because the player runs in the user session.

Service name:

```text
pm55-magicfm.service
```

Useful commands:

```bash
systemctl --user status pm55-magicfm.service
systemctl --user restart pm55-magicfm.service
journalctl --user -u pm55-magicfm.service -f
```

The server needs working audio output and network access to the stream for audible playback. A healthy API does not necessarily mean that the physical audio output is connected or audible.

## 3.6 Health monitoring and display heartbeat

The Admin monitor queries:

```text
GET /infokiosk/api/health/details
```

The backend reports checks for:

- Nginx/API request path.
- Python API.
- Documents directory.
- Settings file.
- Playback state file.
- Admin credential configuration.
- Magic FM API.
- Magic FM player process.
- Display heartbeat.

The Display sends a heartbeat every 10 seconds. The backend considers the Display online when the most recent heartbeat is no older than 25 seconds. Old heartbeat entries are pruned after 120 seconds.

The health endpoint reports application-level checks; it is not a full host monitoring system. It does not replace CPU, memory, disk, temperature, filesystem-capacity, or network monitoring.

## 3.7 Persistent data layout

By default, the backend stores data under:

```text
~/.local/share/pm55-infokiosk/data/
├── admin-auth.json
├── documents.json
├── playback.json
├── settings.json
└── documents/
    ├── <document-uuid>.pdf
    └── ...
```

The directory is resolved from the home directory of the user running the Python API. It can be overridden with the `PM55_DATA_DIR` environment variable when starting the Python process.

**Important:** this directory is outside the Docker image. Rebuilding or replacing the container should not delete it. Do not remove it during an application upgrade.

| File / directory | Purpose |
|---|---|
| `admin-auth.json` | Admin username, Argon2id salt and password hash |
| `documents.json` | Document metadata, publication state and ordering |
| `documents/` | Uploaded PDF files |
| `settings.json` | Shared presentation settings |
| `playback.json` | Shared slideshow state |

---

# 4. API reference

## 4.1 API conventions

All browser-facing API routes are under:

```text
/infokiosk/api
```

The Nginx configuration strips this prefix before proxying the request to the Python service on `127.0.0.1:8765`.

Examples:

| Browser-facing URL | Backend path |
|---|---|
| `/infokiosk/api/documents` | `/documents` |
| `/infokiosk/api/settings` | `/settings` |
| `/infokiosk/api/magicfm/status` | `/status` |
| `/infokiosk/api/health/details` | `/health/details` |

JSON endpoints use:

```http
Content-Type: application/json
```

Document upload uses `multipart/form-data`.

The backend returns JSON errors in the general form:

```json
{
  "error": "Description of the error"
}
```

### Authentication model

- Admin login creates a server-side session.
- The browser receives the `pm55_admin_session` cookie.
- Cookie flags include `HttpOnly` and `SameSite=Strict`.
- The cookie path is `/infokiosk/`.
- The cookie is marked `Secure` when Nginx forwards `X-Forwarded-Proto: https`.
- Session lifetime is two hours.
- Sessions are stored in backend memory and are lost when the Python process restarts.
- Login failures are rate-limited per client IP: five failed attempts within 15 minutes trigger HTTP `429`.

Mutating requests are checked for same-origin headers. Admin-only endpoints additionally require a valid session.

**Public endpoints:** document listing and PDF retrieval, settings read, playback read/write, display heartbeat, health checks, authentication status, and Magic FM status. These are required by the public Display interface or monitor. In particular, playback writes are not Admin-session protected in this release so the Display controls can update the shared playback state.

**Admin-protected endpoints:** document upload, document patch/delete, settings writes, Magic FM start/stop, and password change.

## 4.2 Authentication endpoints

### `GET /auth/status`

Returns whether the current browser has a valid Admin session and whether credentials are configured.

Authentication required: no.

Example response:

```json
{
  "authenticated": false,
  "configured": true,
  "expiresIn": 0
}
```

Fields:

| Field | Type | Meaning |
|---|---|---|
| `authenticated` | boolean | Whether the session cookie maps to a valid session |
| `configured` | boolean | Whether an Admin password hash exists |
| `expiresIn` | integer | Remaining session lifetime in seconds |

### `POST /auth/login`

Authenticates the administrator and sets the session cookie.

Authentication required: no.

Request:

```json
{
  "username": "admin",
  "password": "replace-with-your-password"
}
```

Success response:

```json
{
  "authenticated": true,
  "expiresIn": 7200
}
```

The session token is returned as an HttpOnly cookie, not in the JSON body.

Possible errors:

- `401` — incorrect username or password.
- `429` — too many failed login attempts.
- `400` — malformed JSON or invalid request body.

### `POST /auth/logout`

Invalidates the current session, if present, and clears the session cookie.

Authentication required: no.

Success response:

```json
{
  "authenticated": false
}
```

### `POST /auth/password`

Changes the password for the currently authenticated Admin account. The current password must be supplied.

Authentication required: yes.

Request:

```json
{
  "currentPassword": "current-password",
  "newPassword": "new-password-at-least-12-characters"
}
```

Success response:

```json
{
  "changed": true,
  "reauthenticate": true
}
```

The backend requires a new password of at least 12 characters. It generates a new salt, derives an Argon2id hash, writes the credential file, sets its mode to `0600`, and clears all in-memory sessions. The browser must log in again.

Possible errors:

- `400` — current password is incorrect or the new password is too short.
- `401` — session expired or missing.

## 4.3 Document endpoints

### `GET /documents`

Returns metadata for all stored documents, including unpublished documents. The Display filters this list to entries where `published` is `true`.

Authentication required: no.

Example response:

```json
[
  {
    "id": "a1b2c3d4-e5f6-4789-aaaa-bbbbbbbbbbbb",
    "name": "Community announcement.pdf",
    "size": 183420,
    "pageCount": 0,
    "published": true,
    "order": 0,
    "createdAt": "2026-12-18T10:00:00Z"
  }
]
```

Fields:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | UUID used to address the document |
| `name` | string | Original filename |
| `size` | integer | PDF size in bytes |
| `pageCount` | integer | Page count metadata; may initially be zero |
| `published` | boolean | Whether the Display should show the document |
| `order` | integer | Relative order in the slideshow |
| `createdAt` | string | Upload timestamp |

### `POST /documents`

Uploads one or more PDF files.

Authentication required: yes.

Content type:

```http
Content-Type: multipart/form-data
```

Form field:

```text
files
```

The field can be repeated for multiple files.

Validation performed by the backend:

- The filename must end in `.pdf`.
- The file content must start with the `%PDF-` signature.
- Each uploaded PDF is limited to 30 MiB.
- The backend stores files under UUID-based names rather than trusting the supplied filename.

Success response: HTTP `201`, with an array of the created document metadata objects.

Possible errors:

- `400` — no valid PDF was found or the request is not multipart.
- `401` — Admin authentication required.
- `413` — PDF exceeds the 30 MiB per-file limit.

The Nginx request-body limit is 100 MiB. The backend applies a 100 MiB request-body ceiling and a 30 MiB per-file PDF limit. For predictable operation, keep each PDF below 30 MiB and avoid sending a combined multipart request larger than the Nginx limit.

### `GET /documents/{id}/file`

Downloads or displays the PDF file inline.

Authentication required: no.

Response content type:

```http
Content-Type: application/pdf
```

Possible errors:

- `404` — document metadata or the PDF file does not exist.

PDF retrieval is public by design because the Display interface is public. Do not upload confidential documents unless the deployment's network access controls are appropriate.

### `PATCH /documents/{id}`

Updates selected document metadata.

Authentication required: yes.

Supported fields:

| Field | Type | Behaviour |
|---|---|---|
| `published` | boolean | Publishes or withdraws the document |
| `order` | integer | Sets the document's order; negative values are clamped to zero |
| `pageCount` | integer | Sets the page count metadata; negative values are clamped to zero |

Example — publish a document:

```json
{
  "published": true
}
```

Example — change order:

```json
{
  "order": 2
}
```

Success response: updated public document metadata.

Possible errors:

- `401` — authentication required.
- `404` — document not found.
- `400` — invalid JSON or invalid field value.
- `403` — same-origin validation failed.

### `DELETE /documents/{id}`

Deletes the PDF file and removes its metadata entry.

Authentication required: yes.

Success response:

```json
{
  "deleted": "a1b2c3d4-e5f6-4789-aaaa-bbbbbbbbbbbb"
}
```

Possible errors:

- `401` — authentication required.
- `403` — same-origin validation failed.
- `404` — document not found.
- `500` — filesystem deletion failed.

Deletion is permanent unless a backup exists.

## 4.4 Settings endpoints

### `GET /settings`

Returns the merged settings object (defaults plus persisted overrides).

Authentication required: no.

Default settings in release 1.3.2:

```json
{
  "associationName": "Asociația de proprietari Bl. PM55, Sc. C",
  "crawlerText": "Bine ați venit la avizierul digital al asociației de proprietari!",
  "crawlerSpeed": 35,
  "crawlerTextSize": 16,
  "crawlerTextColor": "#ffffff",
  "crawlerBgColor": "#2563eb",
  "isCrawlerStatic": false,
  "pageChangeDelay": 15,
  "zoomLevel": 1,
  "showControls": true,
  "showUpload": true,
  "christmasMood": false
}
```

### `POST /settings`

Merges supplied fields into the existing settings object and persists the result.

Authentication required: yes.

Only recognized keys from the default settings object are accepted. Unspecified values remain unchanged.

Example:

```json
{
  "crawlerText": "The residents' association wishes you a pleasant day.",
  "crawlerTextSize": 20,
  "pageChangeDelay": 20
}
```

Numeric values are constrained by the backend:

| Setting | Minimum | Maximum |
|---|---:|---:|
| `crawlerTextSize` | 10 | 25 |
| `crawlerSpeed` | 1 | 100 |
| `pageChangeDelay` | 0.5 seconds | 45 seconds |
| `zoomLevel` | 0.5 | 2 |

Success response: the complete merged settings object.

Possible errors:

- `401` — authentication required.
- `403` — same-origin validation failed.
- `400` — malformed JSON or invalid numeric value.

Other settings are persisted as supplied; clients should send values of the expected type.

## 4.5 Playback endpoints

### `GET /playback`

Returns the shared slideshow state.

Authentication required: no.

Example:

```json
{
  "isPlaying": true,
  "currentPageIndex": 0,
  "revision": 4,
  "updatedAt": 1797590000.0
}
```

### `POST /playback`

Updates one or both playback properties.

Authentication required: no. This is intentional in the inspected implementation so that the public Display interface can control play/pause and page navigation.

Request examples:

```json
{
  "isPlaying": false
}
```

```json
{
  "currentPageIndex": 3
}
```

```json
{
  "isPlaying": true,
  "currentPageIndex": 0
}
```

Validation:

- `isPlaying` must be a boolean.
- `currentPageIndex` must be an integer greater than or equal to zero.
- At least one supported field must be present.

Each successful update increments `revision` and updates `updatedAt`.

Possible errors:

- `400` — invalid type, negative index, or empty update.
- `403` — same-origin validation failed.

## 4.6 Display heartbeat endpoint

### `POST /display/heartbeat`

Registers or refreshes a Display instance heartbeat.

Authentication required: no.

Request:

```json
{
  "displayId": "unique-browser-display-id"
}
```

Success response:

```json
{
  "accepted": true
}
```

The frontend stores a generated display identifier in browser `localStorage` and sends a heartbeat every 10 seconds. The backend retains up to 20 recent display identifiers and prunes entries older than 120 seconds. The health monitor considers a Display online when its most recent heartbeat is no older than 25 seconds.

Possible errors:

- `403` — same-origin validation failed.
- `400` — malformed request body.

## 4.7 Health endpoints

These endpoints are intended for diagnostics and the Admin system monitor. They do not require Admin authentication in the inspected implementation.

### `GET /health/live`

Liveness check. Confirms that the Python API process is responding.

Example:

```json
{
  "status": "online",
  "timestamp": 1797590000.0
}
```

### `GET /health/ready`

Readiness check. Confirms that the data and documents directories exist.

Example:

```json
{
  "status": "online",
  "checks": {
    "dataDirectory": true,
    "documentsDirectory": true
  }
}
```

Returns HTTP `503` if the readiness condition is not met.

### `GET /health/details`

Returns component-level diagnostic information.

Example structure:

```json
{
  "status": "degraded",
  "timestamp": 1797590000.0,
  "checks": {
    "nginx": {
      "status": "online",
      "detail": "Request reached the API through Nginx."
    },
    "api": {
      "status": "online",
      "detail": "Python API is responding."
    },
    "documents": {
      "status": "online",
      "detail": "Documents directory is accessible.",
      "count": 4
    },
    "settings": {
      "status": "online",
      "detail": "Settings can be read."
    },
    "playback": {
      "status": "online",
      "detail": "Playback state can be read."
    },
    "authentication": {
      "status": "online",
      "detail": "Admin account is configured."
    },
    "magicfmApi": {
      "status": "online",
      "detail": "Magic FM control API is responding."
    },
    "magicfmPlayer": {
      "status": "stopped",
      "detail": "Radio is stopped."
    },
    "display": {
      "status": "offline",
      "detail": "No recent heartbeat from the TV display.",
      "lastSeen": null,
      "secondsAgo": null
    }
  }
}
```

The exact `detail` strings may vary. The overall status is `degraded` if one or more checks are degraded or offline. A stopped Magic FM player is reported as `stopped` when radio playback has not been requested; it is not necessarily a fault.

## 4.8 Magic FM endpoints

The browser-facing base path is:

```text
/infokiosk/api/magicfm
```

Nginx maps these requests to the root routes of the Python service.

### `GET /magicfm/status`

Browser-facing URL:

```text
GET /infokiosk/api/magicfm/status
```

Returns the player state.

Example:

```json
{
  "playing": true,
  "wanted": true,
  "error": ""
}
```

Authentication required: no.

### `POST /magicfm/start`

Browser-facing URL:

```text
POST /infokiosk/api/magicfm/start
```

Starts the Magic FM stream using `mpv`.

Authentication required: yes.

Success:

```json
{
  "playing": true
}
```

### `POST /magicfm/stop`

Browser-facing URL:

```text
POST /infokiosk/api/magicfm/stop
```

Stops the player and clears the desired playback state.

Authentication required: yes.

Success:

```json
{
  "playing": false
}
```

Possible errors include `401` when the Admin session is missing or expired, and `500` if the player process cannot be started.

## 4.9 HTTP status codes and common errors

| HTTP status | Meaning | Typical cause |
|---|---|---|
| `200` | Success | Request completed |
| `201` | Created | PDF upload succeeded |
| `301` / `302` | Redirect | Canonical route or root redirect |
| `400` | Bad request | Invalid JSON, unsupported field, invalid PDF request |
| `401` | Unauthorized | Admin session missing/expired or invalid credentials |
| `403` | Forbidden | Same-origin validation rejected the request |
| `404` | Not found | Unknown API route, document ID, or PDF |
| `413` | Payload too large | Upload exceeds configured limit |
| `429` | Too many requests | Login rate limit or Nginx API rate limit |
| `500` | Internal error | Backend or filesystem failure |
| `502` / `504` | Proxy error/timeout | Nginx cannot reach the Python API or the API did not respond in time |
| `503` | Service unavailable | Readiness check failed |

---

# 5. Server prerequisites

## 5.1 Recommended host sizing

The following is a practical starting point, not a strict application-enforced minimum:

| Resource | Suggested baseline | Notes |
|---|---|---|
| CPU | 2 vCPU | More capacity helps with large PDF rendering requests and concurrent use |
| RAM | 2 GB | 4 GB recommended for larger PDFs or a desktop kiosk host |
| Storage | 10 GB free | More space is required for uploaded PDFs and backups |
| Network | Stable LAN connection | Required for browser access and optional internet radio |
| OS | Ubuntu Server or Ubuntu Desktop | Desktop is useful when the same machine drives the TV and audio output |

The browser performs PDF rendering. A low-powered TV browser or kiosk computer can be a more significant performance constraint than the server itself.

## 5.2 Supported operating system and packages

The reference deployment was developed and operated on Ubuntu 22.04 LTS. A current supported Ubuntu LTS release is recommended.

Required host software:

- Docker Engine.
- Docker Compose v2 plugin (`docker compose`).
- `git` (if deploying by cloning the repository).
- `unzip` (if deploying from a release archive).
- Python 3 for the host API and maintenance scripts.
- `python3-argon2` for the Admin password utility and backend password hashing.

Optional, for Magic FM:

- `mpv`.
- A working audio output device and audio session.

Optional, for a local TV kiosk:

- Chromium or another Chromium-based browser.
- A graphical desktop session.
- HDMI connection to the TV.

## 5.3 Prepare the Ubuntu host

Update the host:

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y \
  ca-certificates \
  curl \
  gnupg \
  git \
  unzip \
  python3 \
  python3-argon2
```

Create or select a dedicated non-root account for the application, for example:

```bash
sudo adduser infokiosk
```

For the reference deployment, the account was named `asociatie`. Use one account consistently because the Python API's default persistent data directory is relative to that account's home directory.

Allow the application user to run Docker:

```bash
sudo usermod -aG docker "$USER"
```

Log out and log back in (or start a new login session) for the group membership to take effect. Verify:

```bash
id
docker version
docker compose version
```

Membership in the `docker` group effectively grants root-equivalent control over the host. Only trusted administrators should have this access.

## 5.4 Docker Engine and Compose plugin

Install Docker Engine and the Compose plugin using the official Docker installation instructions for Ubuntu:

- Docker Engine: https://docs.docker.com/engine/install/ubuntu/
- Post-installation steps: https://docs.docker.com/engine/install/linux-postinstall/

Verify:

```bash
sudo systemctl enable --now docker
docker version
docker compose version
docker run --rm hello-world
```

The application is built from source during `docker compose up --build`; the host does not need Node.js or npm for the normal Docker deployment.

## 5.5 Hostname, firewall and network planning

Decide how administrators and the Display will reach the server.

Examples:

- LAN: `http://192.168.1.50:8080/infokiosk/admin`
- Tailscale: `http://100.x.y.z:8080/infokiosk/admin`
- Tailscale HTTPS Serve: `https://<device>.<tailnet>.ts.net/infokiosk/admin`

Allow TCP port `8080` only from the networks that need access. If using UFW, a LAN-only example is:

```bash
sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp
sudo ufw status verbose
```

Replace the example subnet with the actual LAN subnet. If remote administration will use Tailscale, prefer allowing access through the tailnet and avoid exposing the service publicly.

Do not open TCP port `8765`. It is intended to remain bound to loopback.

## 5.6 Optional TV/display preparation

If the server itself drives the TV:

- Install Ubuntu Desktop or another supported graphical environment.
- Connect the TV using HDMI.
- Configure the correct display resolution and orientation.
- Install Chromium.
- Configure automatic login only if appropriate for the physical security of the device.
- Configure the browser to start in kiosk mode after the graphical session starts.

If the TV is a separate computer, it only needs a supported browser and network access to the application URL.

---

# 6. Installation

The following procedure uses the repository checkout and the reference service/container names from release 1.3.2.

## 6.1 Create the application directory

Log in as the non-root application account:

```bash
sudo -iu infokiosk
```

Clone the repository (replace the URL with the actual GitHub repository URL):

```bash
cd /opt
sudo mkdir -p /opt/resident-infokiosk
sudo chown "$USER":"$USER" /opt/resident-infokiosk
git clone https://github.com/<YOUR-ORGANIZATION>/resident-infokiosk.git /opt/resident-infokiosk
cd /opt/resident-infokiosk
```

If the repository is private, configure Git authentication using an appropriate credential manager or SSH key. Do not embed a personal access token in the clone URL or README.

If deploying from a release archive instead:

```bash
sudo mkdir -p /opt/resident-infokiosk
sudo chown "$USER":"$USER" /opt/resident-infokiosk
unzip resident-infokiosk-<VERSION>.zip -d /opt
```

Adjust the resulting directory name if the archive contains a nested project directory.

## 6.2 Configure the release

The reference release uses `.env` to set the image version:

```dotenv
APP_VERSION=1.3.2
```

Check the values:

```bash
cat .env
grep -n '"version"' package.json
```

The Docker Compose service uses:

```text
pm55-infokiosk
```

and the image tag is:

```text
pm55-infokiosk:<APP_VERSION>
```

The reference implementation also uses the following names for the container, service, and data directory:

- Container: `pm55-infokiosk`
- systemd user service: `pm55-magicfm.service`
- Default data directory: `~/.local/share/pm55-infokiosk/data/`

These names are implementation defaults and can be renamed in a dedicated productization change. Do not rename them casually in an existing deployment because service scripts and operational procedures refer to them.

## 6.3 Build and start the application

From the repository root:

```bash
cd /opt/resident-infokiosk
docker compose up -d --build --force-recreate
```

Check the container:

```bash
docker ps --filter name=pm55-infokiosk \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
```

Expected image format:

```text
pm55-infokiosk:1.3.2
```

Inspect startup logs:

```bash
docker logs --tail 100 pm55-infokiosk
```

The first build downloads Node and Nginx base images and installs the frontend dependencies inside the build stage. It therefore requires Internet access (or an appropriately configured image/package cache).

### Install the host API and Magic FM controller

The Python API is not inside the Nginx container. In this release it is launched by the `pm55-magicfm.service` systemd user service. Install that service before running the API health checks:

```bash
cd /opt/resident-infokiosk
./scripts/install-magicfm.sh
```

The script installs `mpv`, Python/Argon2 dependencies, copies the host controller into the user's data area, and enables/starts the user service. It must be run as the non-root application user; it invokes `sudo` for package installation when required.

If you do not need audible Magic FM playback, note that the same service currently also hosts the Python API. Do not disable or omit it without first separating the API from the audio controller in a future architecture change.

## 6.4 Create the first administrator password

The password utility uses Python's Argon2 implementation.

Ensure the dependency is installed:

```bash
sudo apt install -y python3-argon2
```

Run the script from the repository root as the same Linux account that owns the backend data directory:

```bash
cd /opt/resident-infokiosk
python3 scripts/set-admin-password.py
```

The script prompts for:

- Admin username (default: `admin`).
- Admin password.
- Password confirmation.

The password must contain at least 12 characters.

The script writes:

```text
~/.local/share/pm55-infokiosk/data/admin-auth.json
```

The file contains the username, random salt, and Argon2id password hash. The temporary file is created with restrictive permissions and atomically renamed into place.

Verify permissions:

```bash
ls -l ~/.local/share/pm55-infokiosk/data/admin-auth.json
```

Expected permissions:

```text
-rw------- 
```

Do not commit this file to Git and do not copy it into a public issue or support ticket.

## 6.5 Verify the installation

Check Nginx/application availability:

```bash
curl -I http://127.0.0.1:8080/infokiosk/
```

Check the backend through Nginx:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/health/live
curl -fsS http://127.0.0.1:8080/infokiosk/api/health/ready
curl -fsS http://127.0.0.1:8080/infokiosk/api/health/details
```

Check the document API:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/documents
```

Check that the backend is not listening on a public interface:

```bash
sudo ss -lntp | grep -E ':8080|:8765'
```

Expected design:

- Nginx listens on host port `8080`.
- Python API listens on `127.0.0.1:8765`.

The Python API is started by the Magic FM controller service in the reference implementation. Therefore, install/enable the Magic FM host service before expecting the backend health endpoints to respond.

## 6.6 Open the application

Admin:

```text
http://<server-address>:8080/infokiosk/admin
```

Display:

```text
http://<server-address>:8080/infokiosk/display
```

Log in using the credentials created in the previous step.

Upload a test PDF, publish it, and verify that it appears in the Display interface.

## 6.7 Configure the TV display

On the computer connected to the TV, open:

```text
http://<server-address>:8080/infokiosk/display
```

For a local Ubuntu kiosk, the repository contains:

```text
scripts/start-kiosk.sh
```

The script starts Chromium with kiosk flags. Its default URL is:

```text
http://127.0.0.1:8080/display
```

Override the URL when the Display is served from a different host or when using the canonical context path:

```bash
DISPLAY_URL="http://127.0.0.1:8080/infokiosk/display" \
  ./scripts/start-kiosk.sh
```

If the script is run from a separate kiosk computer, set `DISPLAY_URL` to the server's LAN or Tailscale address.

Example:

```bash
DISPLAY_URL="http://192.168.1.50:8080/infokiosk/display" \
  ./scripts/start-kiosk.sh
```

The script assumes the browser binary is named `chromium`. Override it if necessary:

```bash
BROWSER_BIN="chromium-browser" \
DISPLAY_URL="http://192.168.1.50:8080/infokiosk/display" \
  ./scripts/start-kiosk.sh
```

For automatic startup after reboot, create a desktop-session autostart entry or a dedicated systemd user service appropriate to the kiosk desktop environment. The exact configuration depends on the desktop session and whether automatic login is enabled.

---

# 7. Maintenance and administration

## 7.1 Change or reset the Admin password

### Change password from the Admin UI

Use the Admin settings area and submit:

- Current password.
- New password.
- New password confirmation.

The new password must be at least 12 characters. On success, the backend clears all in-memory sessions and the administrator must log in again.

### Reset password from the server

If the password is lost, log in to the Linux account that runs the backend and execute:

```bash
cd /opt/resident-infokiosk
python3 scripts/set-admin-password.py
```

The script replaces the credential file with a new Argon2id hash.

Check the file:

```bash
stat ~/.local/share/pm55-infokiosk/data/admin-auth.json
```

The password script must run as the same user whose home directory is used by the backend. If the backend runs under a different account or uses `PM55_DATA_DIR`, set the same environment variable when running the script:

```bash
PM55_DATA_DIR=/path/to/application/data \
  python3 scripts/set-admin-password.py
```

Do not run the script with `sudo` unless the backend itself runs as root and uses root's data directory. The reference deployment uses an unprivileged user.

## 7.2 Install and manage the Magic FM service

The Magic FM installer is:

```text
scripts/install-magicfm.sh
```

Run it as the non-root application user. It uses `sudo` internally for package installation:

```bash
cd /opt/resident-infokiosk
chmod +x scripts/install-magicfm.sh
./scripts/install-magicfm.sh
```

The script installs:

- `mpv`
- `python3`
- `python3-argon2`

It copies the backend controller to:

```text
~/.local/share/pm55-infokiosk/magicfm-control.py
```

and installs the user service unit to:

```text
~/.config/systemd/user/pm55-magicfm.service
```

It then enables and starts the service.

### Check service status

```bash
systemctl --user status pm55-magicfm.service
```

### Restart the service

```bash
systemctl --user restart pm55-magicfm.service
```

### Stop and start the service

```bash
systemctl --user stop pm55-magicfm.service
systemctl --user start pm55-magicfm.service
```

### View service logs

```bash
journalctl --user -u pm55-magicfm.service -n 100 --no-pager
journalctl --user -u pm55-magicfm.service -f
```

### Test the local API

```bash
curl -i http://127.0.0.1:8765/health/live
curl -i http://127.0.0.1:8765/status
```

The `install-magicfm.sh` script is an installation/bootstrap script. **Do not rerun it for every frontend release.** If only the web frontend changes, rebuild the Docker container. If `host-service/magicfm-control.py` changes, copy the updated script into the installed location and restart the user service:

```bash
install -m 755 \
  /opt/resident-infokiosk/host-service/magicfm-control.py \
  "$HOME/.local/share/pm55-infokiosk/magicfm-control.py"

systemctl --user restart pm55-magicfm.service
```

The audio stream is played by the host `mpv` process, not by the browser or the Docker container.

## 7.3 Enable service startup without an interactive login

A systemd user service normally depends on the user's systemd session. To keep the user manager available after logout and start enabled user services during boot, enable lingering:

```bash
sudo loginctl enable-linger "$USER"
```

Verify:

```bash
loginctl show-user "$USER" -p Linger
```

Expected:

```text
Linger=yes
```

Then enable the service:

```bash
systemctl --user enable pm55-magicfm.service
```

Lingering is especially relevant when the server is expected to play audio or serve the Python API after reboot without a desktop user logging in interactively.

## 7.4 Install and configure Tailscale

Tailscale provides private connectivity between the server and authorized devices. It is a convenient way to administer the noticeboard remotely without exposing the application directly to the public Internet.

Official documentation:

- Installation: https://tailscale.com/kb/1017/install/
- Linux installation: https://tailscale.com/kb/1031/install-linux/
- Tailscale SSH: https://tailscale.com/kb/1193/tailscale-ssh/

Install Tailscale on Ubuntu using the current official instructions. The standard installation flow is:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
```

Start and authenticate the node:

```bash
sudo systemctl enable --now tailscaled
sudo tailscale up
```

Follow the authentication URL shown by the command and authorize the server in the correct tailnet.

Verify:

```bash
tailscale status
tailscale ip -4
```

Install Tailscale on the administrator's laptop/desktop and phone, then authenticate them into the same tailnet.

Open the application using the server's Tailscale IP:

```text
http://<tailscale-ip>:8080/infokiosk/admin
```

For example, if the server reports `100.100.100.10`:

```text
http://100.100.100.10:8080/infokiosk/admin
```

The actual IP is assigned by Tailscale and must be obtained from `tailscale ip -4`; do not copy the example address.

### Tailscale access control

Use the Tailscale admin console to control which users and devices can reach the server. For a production deployment:

- Keep the tailnet private.
- Grant access only to trusted administrators and required Display devices.
- Use ACLs or grants to restrict access to the server and required port.
- Do not enable Funnel for this application unless public exposure is explicitly intended and separately secured.
- Keep the host firewall enabled.

Tailscale encrypts traffic between tailnet devices. HTTP over Tailscale is encrypted in transit by the Tailscale tunnel, although HTTPS is still recommended for browser security semantics and secure cookies.

## 7.5 Configure Tailscale HTTPS with Serve

Accessing HTTPS by using a raw Tailscale IP address does not provide a valid certificate for that IP. Use the server's MagicDNS name and Tailscale Serve instead.

First, make sure MagicDNS and HTTPS certificates are enabled for the tailnet in the Tailscale admin console.

Check the device name:

```bash
tailscale status
tailscale dns status
```

Enable Tailscale Serve to proxy HTTPS traffic to the local Nginx service:

```bash
sudo tailscale serve --bg 8080
```

Check the configuration:

```bash
tailscale serve status
```

Use the HTTPS hostname shown by Tailscale Serve:

```text
https://<machine-name>.<tailnet-name>.ts.net/infokiosk/admin
https://<machine-name>.<tailnet-name>.ts.net/infokiosk/display
```

The exact hostname is specific to the tailnet. Use the hostname reported by `tailscale serve status`.

Useful commands (the exact syntax can vary with Tailscale CLI versions; consult `tailscale serve --help`):

```bash
tailscale serve status
tailscale serve reset
tailscale serve --help
```

`tailscale serve reset` removes the Serve configuration. It does not uninstall Tailscale.

Do not use `tailscale funnel` for a private residential noticeboard unless public Internet exposure is a deliberate requirement.

## 7.6 Application operations and useful commands

### Start or recreate the web application

```bash
cd /opt/resident-infokiosk
docker compose up -d
```

### Rebuild after a source/configuration change

```bash
cd /opt/resident-infokiosk
docker compose up -d --build --force-recreate
```

### Stop the web container

```bash
cd /opt/resident-infokiosk
docker compose down
```

This stops/removes the container but does not intentionally delete the host data directory.

### Show container state

```bash
docker ps --filter name=pm55-infokiosk
```

### Show image tag

```bash
docker inspect pm55-infokiosk \
  --format '{{.Config.Image}}'
```

### Show resource usage

```bash
docker stats pm55-infokiosk
```

### Check listening sockets

```bash
sudo ss -lntp | grep -E ':8080|:8765'
```

### Check disk space

```bash
df -h
du -sh ~/.local/share/pm55-infokiosk/data
du -sh ~/.local/share/pm55-infokiosk/data/documents
```

## 7.7 Logs and diagnostics

### Nginx/container logs

```bash
docker logs --tail 200 pm55-infokiosk
docker logs -f pm55-infokiosk
```

### Magic FM / Python API service logs

```bash
journalctl --user -u pm55-magicfm.service -n 200 --no-pager
journalctl --user -u pm55-magicfm.service -f
```

### Docker daemon logs

```bash
sudo journalctl -u docker -n 100 --no-pager
```

### Host system status

```bash
uptime
free -h
df -h
systemctl --failed
```

### API smoke tests

```bash
BASE="http://127.0.0.1:8080/infokiosk/api"

curl -fsS "$BASE/health/live"
curl -fsS "$BASE/health/ready"
curl -fsS "$BASE/health/details"
curl -fsS "$BASE/auth/status"
curl -fsS "$BASE/documents"
curl -fsS "$BASE/settings"
curl -fsS "$BASE/playback"
curl -fsS "$BASE/magicfm/status"
```

---

# 8. Backup and restore

The most important backup target is the persistent data directory:

```text
~/.local/share/pm55-infokiosk/data/
```

It contains the PDF documents, document index, shared settings, playback state, and Admin credential hash.

## 8.1 Create a backup

Run as the application user:

```bash
BACKUP_DIR="$HOME/backups/resident-infokiosk"
DATA_DIR="$HOME/.local/share/pm55-infokiosk/data"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
tar -czf "$BACKUP_DIR/resident-infokiosk-data-$TIMESTAMP.tar.gz" \
  -C "$(dirname "$DATA_DIR")" \
  "$(basename "$DATA_DIR")"

sha256sum "$BACKUP_DIR/resident-infokiosk-data-$TIMESTAMP.tar.gz"
```

Store backups on a different disk or remote backup target. A backup on the same server does not protect against disk failure.

For a consistent backup, stop writes while archiving (for example, temporarily stop the application/API service) or use a filesystem snapshot. The application stores metadata in JSON files and PDF files separately; copying while uploads or deletes are in progress can produce an inconsistent snapshot.

## 8.2 Restore a backup

1. Stop the application and backend service.
2. Preserve the current data directory as a safety copy.
3. Extract the backup under the correct user's home directory.
4. Verify ownership and permissions.
5. Start the backend service and web container.
6. Verify documents, settings, authentication, and playback.

Example:

```bash
systemctl --user stop pm55-magicfm.service
cd "$HOME/.local/share/pm55-infokiosk"
mv data "data.before-restore.$(date +%Y%m%d-%H%M%S)"
tar -xzf "$HOME/backups/resident-infokiosk/<BACKUP-FILE>.tar.gz" \
  -C "$HOME/.local/share/pm55-infokiosk"

chown -R "$USER":"$USER" "$HOME/.local/share/pm55-infokiosk/data"
chmod 700 "$HOME/.local/share/pm55-infokiosk/data"
chmod 600 "$HOME/.local/share/pm55-infokiosk/data/admin-auth.json"

systemctl --user start pm55-magicfm.service
cd /opt/resident-infokiosk
docker compose up -d
```

Adjust the archive path and verify its contents before extracting. Never overwrite the only copy of the current data directory.

---

# 9. Upgrade and rollback

## 9.1 Upgrade procedure

Before an upgrade:

1. Read the release notes.
2. Create a backup of the persistent data directory.
3. Record the current image tag and application version.
4. Check whether the release changes the Python host service, data format, or environment variables.
5. Schedule a short maintenance window if the Display is in active use.

For a release that only changes the frontend/Nginx image:

```bash
cd /opt/resident-infokiosk
git fetch --tags
git checkout <RELEASE-TAG>

docker compose up -d --build --force-recreate
```

For a release archive, replace the source files with the release contents while preserving the persistent data directory.

Verify:

```bash
docker ps --filter name=pm55-infokiosk
curl -fsS http://127.0.0.1:8080/infokiosk/api/health/details
```

### If the Python host service changes

A frontend container rebuild does not update the separately installed host Python script. If the release notes state that `host-service/magicfm-control.py` changed, install the new script and restart the user service:

```bash
install -m 755 \
  /opt/resident-infokiosk/host-service/magicfm-control.py \
  "$HOME/.local/share/pm55-infokiosk/magicfm-control.py"

systemctl --user restart pm55-magicfm.service
```

Do not rerun the bootstrap installer for every upgrade unless the release notes explicitly require it.

## 9.2 Rollback procedure

If the new release fails:

1. Stop/revert to the previous source revision or release archive.
2. Restore the previous `.env` version if it changed.
3. Rebuild the previous image.
4. Restore the data backup only if the new release changed data incompatibly or corrupted it.

Example Git rollback:

```bash
cd /opt/resident-infokiosk
git checkout <PREVIOUS-RELEASE-TAG>
docker compose up -d --build --force-recreate
```

Do not automatically restore the data backup for a frontend-only rollback. The persistent data is intentionally outside the container and should normally remain untouched.

---

# 10. Security considerations

The application is designed for a trusted private network, not as a public Internet-facing service.

Important controls in the inspected release:

- Admin password is stored as an Argon2id hash with a random salt.
- Admin credential file is written with mode `0600`.
- Admin sessions are server-side and expire after two hours.
- Session cookie is HttpOnly and SameSite Strict; Secure is added when HTTPS is detected through the proxy header.
- Failed logins are rate-limited.
- Mutating requests are checked for same-origin headers.
- Nginx applies API request rate limits.
- Nginx disables server version tokens and adds basic security headers.
- The Python service binds to loopback (`127.0.0.1`) only.
- The Display is public by design.

### Deployment recommendations

1. Do not expose port `8765`.
2. Avoid exposing port `8080` directly to the public Internet.
3. Prefer LAN-only access or Tailscale for remote administration.
4. Use HTTPS with a trusted hostname when accessing over a browser.
5. Restrict physical access to the server and TV.
6. Protect backups because they contain PDFs and the Admin credential hash.
7. Keep Ubuntu, Docker, and base images updated.
8. Do not commit `.env` values containing secrets, Admin credential files, uploaded PDFs, or runtime data.
9. Review PDF content before publishing it to a public Display.
10. Remember that `GET /documents`, PDF retrieval, `GET /settings`, playback endpoints, heartbeat, health endpoints, and Magic FM status are public in this implementation.
11. `POST /playback` is intentionally unauthenticated to support Display controls. Anyone who can reach the application can potentially alter slideshow playback state. Restrict network access accordingly.
12. The Docker group is effectively root-equivalent. Limit membership to trusted administrators.

### Suggested `.gitignore`

```gitignore
# Dependencies and build output
node_modules/
dist/
*.tsbuildinfo

# Local environment and secrets
.env.local
.env.*.local
*.secret
admin-auth.json

# Runtime data and user content
data/
documents/
backups/
*.pdf

# Logs and temporary files
*.log
*.tmp
.DS_Store
```

The tracked `.env` in the reference release only contains the non-secret `APP_VERSION`. If environment-specific secrets are added later, move them to an untracked environment file.

---

# 11. Troubleshooting

## 11.1 Admin page does not load

Check the container:

```bash
docker ps --filter name=pm55-infokiosk
docker logs --tail 100 pm55-infokiosk
```

Check Nginx locally:

```bash
curl -I http://127.0.0.1:8080/infokiosk/
```

Check that port 8080 is listening:

```bash
sudo ss -lntp | grep ':8080'
```

If the container is stopped:

```bash
cd /opt/resident-infokiosk
docker compose up -d
```

## 11.2 Nginx returns 502 Bad Gateway

A 502 generally means Nginx cannot reach the Python API.

Check the backend service:

```bash
systemctl --user status pm55-magicfm.service
journalctl --user -u pm55-magicfm.service -n 100 --no-pager
```

Check the API socket:

```bash
sudo ss -lntp | grep ':8765'
curl -i http://127.0.0.1:8765/health/live
```

Start/restart the service:

```bash
systemctl --user restart pm55-magicfm.service
```

If the service is not installed, run the bootstrap script as the application user:

```bash
cd /opt/resident-infokiosk
./scripts/install-magicfm.sh
```

Do not expose port 8765 to solve a 502. Nginx and the Python API are expected to communicate over loopback.

## 11.3 Admin login fails

Check whether the credential file exists:

```bash
ls -l ~/.local/share/pm55-infokiosk/data/admin-auth.json
```

Check the API response:

```bash
curl -i http://127.0.0.1:8080/infokiosk/api/auth/status
```

If the password is unknown or the file is missing, recreate the Admin credentials:

```bash
cd /opt/resident-infokiosk
python3 scripts/set-admin-password.py
```

If login returns `429`, wait at least 15 minutes before trying again. The failed-login counter is held in backend memory and is keyed by client IP.

If authentication works on one browser but not another, remember that sessions are stored in server memory and the session cookie is browser-specific.

## 11.4 Admin changes return HTTP 401

The Admin session may have expired (two-hour lifetime), or the backend process may have restarted and cleared in-memory sessions.

Log in again. If the problem persists, check the browser's cookie settings and confirm that the application is being accessed consistently through the same hostname and scheme.

## 11.5 Admin changes return HTTP 403

The backend rejects mutating requests that fail its same-origin validation.

Check that:

- The page and API are accessed using the same hostname.
- The browser is not mixing a LAN IP, Tailscale IP, and MagicDNS hostname.
- A reverse proxy preserves the `Host` header.
- The request includes the expected browser Origin/Sec-Fetch metadata.

Avoid accessing the Admin page through one hostname and submitting API requests through another.

## 11.6 PDF upload fails

Check:

- The file extension is `.pdf`.
- The content is a valid PDF and begins with `%PDF-`.
- Each PDF is no larger than 30 MiB.
- The combined multipart request does not exceed Nginx's 100 MiB body limit.
- The backend data directory is writable.
- The Admin session is still valid.

Check filesystem permissions:

```bash
DATA_DIR="$HOME/.local/share/pm55-infokiosk/data"
ls -ld "$DATA_DIR" "$DATA_DIR/documents"
test -w "$DATA_DIR/documents" && echo writable || echo not-writable
```

Check API and Nginx logs:

```bash
docker logs --tail 100 pm55-infokiosk
journalctl --user -u pm55-magicfm.service -n 100 --no-pager
```

## 11.7 PDF uploads but does not appear on the TV

A newly uploaded document is unpublished by default.

In Admin, publish the document. Then verify:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/documents
```

The relevant document must have:

```json
"published": true
```

The Display refreshes document metadata periodically. Reload the Display page if it does not update.

## 11.8 PDF text is blurry or rendering is slow

The PDF render scale is set to `2` in `src/pdfRenderConfig.ts`.

A higher scale improves sharpness but increases CPU, memory, and browser rendering requirements. If the TV device is underpowered, test with a smaller PDF and a modern browser before changing the shared render scale.

Also check that the `.mjs` PDF.js worker is served with the JavaScript MIME type. The Nginx configuration explicitly sets:

```text
application/javascript
```

for `.mjs` files.

## 11.9 Display shows no documents

Check the document API:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/documents
```

Confirm that at least one document has `published: true`.

Check that the corresponding PDF exists:

```bash
ls -lh ~/.local/share/pm55-infokiosk/data/documents/
```

Check health:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/health/details
```

## 11.10 Slideshow does not advance

Check playback state:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/playback
```

Expected for automatic playback:

```json
{
  "isPlaying": true
}
```

If it is false, use Play in Admin or Display.

Check that at least two published PDF pages are available. A single-page presentation has no next page to advance to.

Check the `pageChangeDelay` setting. The backend clamps it between 0.5 and 45 seconds.

## 11.11 Admin settings do not synchronize between browsers

Check the settings endpoint:

```bash
curl -fsS http://127.0.0.1:8080/infokiosk/api/settings
```

The Admin interface periodically polls shared settings. Confirm both browsers are using the same server hostname and application instance.

If settings cannot be saved, check whether the Admin session has expired and inspect the backend logs.

## 11.12 Magic FM does not play audio

Check service status:

```bash
systemctl --user status pm55-magicfm.service
```

Check player process:

```bash
pgrep -a mpv
```

Check the controller status:

```bash
curl -fsS http://127.0.0.1:8765/status
```

Check logs:

```bash
journalctl --user -u pm55-magicfm.service -n 100 --no-pager
```

Check that `mpv` is installed:

```bash
command -v mpv
mpv --version
```

Check audio devices and desktop audio configuration. The backend can report that `mpv` is running even if the host has no connected speakers or the audio output is muted.

Restart the service:

```bash
systemctl --user restart pm55-magicfm.service
```

## 11.13 Magic FM works until logout or reboot

The controller is a systemd user service. Enable lingering for the application account:

```bash
sudo loginctl enable-linger "$USER"
systemctl --user enable pm55-magicfm.service
```

Then verify:

```bash
loginctl show-user "$USER" -p Linger
systemctl --user is-enabled pm55-magicfm.service
```

## 11.14 Display monitor reports Offline

The Display sends a heartbeat every 10 seconds. The monitor marks it offline when no heartbeat has been received in the last 25 seconds.

Check:

- The TV browser is open on `/infokiosk/display`.
- The TV device can reach the server.
- The browser has not suspended the tab.
- Nginx and the Python API are healthy.
- The heartbeat endpoint is reachable.

Test the endpoint from a browser context or developer tools. A direct `curl` request must include a valid same-origin `Origin` header to pass the backend check.

## 11.15 Tailscale IP works over HTTP but HTTPS fails

A raw Tailscale IP is not the HTTPS certificate hostname.

Use Tailscale Serve with the MagicDNS hostname:

```bash
tailscale serve status
```

Open the exact HTTPS URL shown by the Serve configuration. Verify that MagicDNS and HTTPS certificates are enabled for the tailnet.

Do not try to solve certificate validation by disabling browser certificate checks.

## 11.16 Application is slow on a phone

Potential causes include:

- Large PDF files.
- Slow Wi-Fi or mobile connectivity.
- Browser memory pressure.
- Initial PDF download and rasterization.
- High-resolution page rendering.

Test the same URL on the LAN and over Tailscale to isolate network latency. Compare the time required to load document metadata with the time required to download and render the PDFs.

## 11.17 Disk space is running low

Check:

```bash
df -h
du -sh ~/.local/share/pm55-infokiosk/data
du -sh ~/.local/share/pm55-infokiosk/data/documents
docker system df
```

Remove old PDFs through the Admin interface when they are no longer required. Do not manually delete PDF files while leaving their entries in `documents.json`.

Docker cleanup can remove unused images and build cache, but review the proposed cleanup first. Avoid indiscriminate volume pruning on a host that runs other applications.

---

# 12. Repository structure

The inspected release has the following main structure:

```text
resident-infokiosk/
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .env
├── index.html
├── nginx.conf
├── package.json
├── tsconfig.json
├── tsconfig.app.json
├── vite.config.ts
├── README.md
│
├── host-service/
│   └── magicfm-control.py
│
├── scripts/
│   ├── install-magicfm.sh
│   ├── set-admin-password.py
│   ├── start-kiosk.sh
│   └── systemd/
│       └── pm55-magicfm.service
│
├── public/
│   ├── apple-touch-icon.png
│   ├── favicon-admin.svg
│   ├── favicon-display.svg
│   └── manifest.webmanifest
│
└── src/
    ├── App.tsx
    ├── DisplayApp.tsx
    ├── Snowfall.tsx
    ├── main.tsx
    ├── pdfCrop.ts
    ├── pdfRenderConfig.ts
    ├── styles.css
    └── vite-env.d.ts
```

| Path | Responsibility |
|---|---|
| `src/App.tsx` | Admin UI, login, document management, settings, monitor |
| `src/DisplayApp.tsx` | Public Display UI, PDF loading, slideshow, heartbeat |
| `src/Snowfall.tsx` | Optional snowfall overlay |
| `src/pdfCrop.ts` | PDF canvas content cropping helper |
| `src/pdfRenderConfig.ts` | Shared PDF raster scale |
| `src/styles.css` | Admin and Display styling |
| `host-service/magicfm-control.py` | Python API, authentication, storage and Magic FM controller |
| `scripts/install-magicfm.sh` | Host dependency and user-service installation |
| `scripts/set-admin-password.py` | Creates/replaces Admin credentials |
| `scripts/start-kiosk.sh` | Starts Chromium in kiosk mode |
| `scripts/systemd/pm55-magicfm.service` | systemd user service definition |
| `nginx.conf` | Static frontend serving and API reverse proxy |
| `Dockerfile` | Multi-stage frontend build and Nginx runtime image |
| `docker-compose.yml` | Container runtime definition |
| `.env` | Application image version |

---

# 13. Configuration reference

## 13.1 Environment variables

| Variable | Used by | Default | Description |
|---|---|---|---|
| `APP_VERSION` | Docker Compose / Docker build | `1.3.2` | Image tag and build metadata version |
| `PM55_DATA_DIR` | Python backend and password script | `~/.local/share/pm55-infokiosk/data` | Persistent application data directory |
| `DISPLAY_URL` | Kiosk startup script | `http://127.0.0.1:8080/display` | URL opened by Chromium |
| `BROWSER_BIN` | Kiosk startup script | `chromium` | Browser executable |

The default `DISPLAY_URL` in the script predates the canonical `/infokiosk/` context path. For current deployments, explicitly set the URL to `/infokiosk/display`.

## 13.2 Default application settings

| Setting | Default | Description |
|---|---:|---|
| `associationName` | `Asociația de proprietari Bl. PM55, Sc. C` | Association name used by the UI |
| `crawlerText` | Welcome message | Announcement ticker text |
| `crawlerSpeed` | `35` | Ticker speed value |
| `crawlerTextSize` | `16` | Ticker text size |
| `crawlerTextColor` | `#ffffff` | Ticker text colour |
| `crawlerBgColor` | `#2563eb` | Ticker background colour |
| `isCrawlerStatic` | `false` | Whether ticker text is static |
| `pageChangeDelay` | `15` | Automatic page interval in seconds |
| `zoomLevel` | `1` | Display zoom multiplier |
| `showControls` | `true` | Legacy/default display-control setting |
| `showUpload` | `true` | Legacy/default upload setting |
| `christmasMood` | `false` | Enables snowfall effect |

The settings API persists the full merged object. Numeric ranges are enforced by the backend as documented in the Settings API section.

## 13.3 Nginx configuration

Important settings in `nginx.conf`:

- Listens on port `8080`.
- Uses `/infokiosk/` as the application context path.
- Redirects `/` to `/infokiosk/admin`.
- Redirects legacy `/admin` and `/display` shortcuts to canonical routes.
- Proxies general API requests to `127.0.0.1:8765`.
- Proxies Magic FM API requests to the same local backend.
- Limits request body size to 100 MiB.
- Applies API request rate limits.
- Adds `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options`.
- Serves `.mjs` assets with `application/javascript`.

---

# 14. Development workflow

## 14.1 Requirements

- Node.js 22 recommended (the Docker build uses `node:22-alpine`).
- npm.
- Git.

## 14.2 Install dependencies

```bash
npm install
```

## 14.3 Start the Vite development server

```bash
npm run dev
```

Vite listens on `0.0.0.0`. The configured application base path is `/infokiosk/`; use the URL printed by Vite and verify that routing and API proxying are configured for local development.

## 14.4 Build the frontend

```bash
npm run build
```

The build runs TypeScript project compilation followed by the Vite production build:

```text
tsc -b && vite build
```

## 14.5 Build and test the Docker image

```bash
docker compose build --no-cache
docker compose up -d
```

Then run the API smoke tests from the installation section.

## 14.6 Development guidelines

- Keep the Admin and Display interfaces separate in their responsibilities.
- Keep shared API paths under the configured Vite base path.
- Preserve the host data directory across container rebuilds.
- Do not place credentials or uploaded PDFs in the repository.
- When changing the backend API, update this README and test the affected endpoints.
- When changing `host-service/magicfm-control.py`, remember that the running copy is installed outside the repository and must be explicitly updated.
- Keep the application version consistent between `package.json`, `.env`, and Docker Compose defaults.
- Validate both desktop Admin and TV/mobile Display behaviour.

---

# 15. Known implementation details and limitations

This section deliberately distinguishes the behaviour implemented in the inspected source from features that may be desirable in a future release.

1. **Single administrator:** there is one configured Admin username/password. There are no separate user accounts, roles, or permissions.
2. **In-memory sessions:** sessions are stored in Python process memory. A backend restart invalidates all existing sessions.
3. **Public Display:** document metadata and PDF files are publicly readable through the application API. This is required for the public TV screen.
4. **Public playback control:** `POST /playback` is not Admin-session protected in this release so the Display can update playback. Network access should therefore be restricted.
5. **JSON persistence:** document metadata, settings, playback and authentication are stored as files rather than in a database.
6. **Single-server design:** the implementation is intended for one host and does not provide multi-node clustering or distributed storage.
7. **No built-in off-host backup:** backups must be configured by the operator.
8. **No full host monitoring:** the system monitor checks application components and Display heartbeat, not all host metrics.
9. **Magic FM audio dependency:** actual audible playback depends on host audio hardware/session configuration and stream availability.
10. **PDF rendering occurs in the browser:** large documents can consume substantial client memory and CPU.
11. **No built-in TLS termination in Nginx:** the reference Nginx listener is HTTP on port 8080. Use a trusted reverse proxy or Tailscale Serve for HTTPS.
12. **No public exposure recommendation:** the application should be kept on a trusted LAN or private tailnet unless additional security controls are implemented.
13. **Product naming:** the source archive uses `pm55-infokiosk` identifiers in package, container, service and data paths. Renaming the GitHub repository to `resident-infokiosk` does not automatically rename these runtime identifiers.

---

# 16. License

This project is distributed under the **MIT License**. See the repository-root [`LICENSE`](LICENSE) file for the complete license text. The license applies to the project's own code; third-party dependencies and assets remain subject to their respective licenses.

---

## Operational quick reference

| Task | Command |
|---|---|
| Start/recreate app | `docker compose up -d` |
| Rebuild app | `docker compose up -d --build --force-recreate` |
| Stop app | `docker compose down` |
| Container logs | `docker logs -f pm55-infokiosk` |
| Backend service status | `systemctl --user status pm55-magicfm.service` |
| Restart backend service | `systemctl --user restart pm55-magicfm.service` |
| Backend logs | `journalctl --user -u pm55-magicfm.service -f` |
| Set/reset Admin password | `python3 scripts/set-admin-password.py` |
| Check API health | `curl -fsS http://127.0.0.1:8080/infokiosk/api/health/details` |
| Check Tailscale IP | `tailscale ip -4` |
| Check Tailscale Serve | `tailscale serve status` |

**Canonical application URLs**

```text
Admin:   http://<server>:8080/infokiosk/admin
Display: http://<server>:8080/infokiosk/display
API:     http://<server>:8080/infokiosk/api
```
