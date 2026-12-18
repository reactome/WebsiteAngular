# Contract: the app description and the page's head

What browsers read. The end-to-end test (quickstart §1) holds every line here but the
manifest's `Content-Type`: it reads the manifest as Chromium parsed it, not the answer's
headers.

## `GET /manifest.webmanifest`

- **Answer**: 200, `Content-Type: application/manifest+json`, JSON that parses
  with no errors (DevTools' `Page.getAppManifest`, R1).
- **Fields**:

| Field              | Value                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | `/`                                                                                                                                                   |
| `name`             | `Reactome`                                                                                                                                            |
| `short_name`       | `Reactome`                                                                                                                                            |
| `description`      | one sentence, the site's own description                                                                                                              |
| `start_url`        | `/`                                                                                                                                                   |
| `scope`            | `/`                                                                                                                                                   |
| `display`          | `standalone`                                                                                                                                          |
| `theme_color`      | `#ffffff`, the light top bar (R5)                                                                                                                     |
| `background_color` | `#eef4f6`, the light page background (R5)                                                                                                             |
| `icons`            | the four rows of R4's table but `apple-touch-icon.png`: `src` under `/assets/app-icons/`, `sizes`, `type: image/png`, `purpose` (`any` or `maskable`) |

- Nothing else: no `share_target`, `protocol_handlers`, `shortcuts`,
  `related_applications` or `serviceworker` (FR-007, FR-009).

## Each icon

- 200, `image/png`, decodes at its declared size; the maskable one keeps the
  mark within its central 80 % (R4).

## The page's head (`src/index.html`)

Added, nothing else changed:

```html
<link rel="manifest" href="manifest.webmanifest" />
<link rel="apple-touch-icon" href="assets/app-icons/apple-touch-icon.png" />
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#0d1617" media="(prefers-color-scheme: dark)" />
<meta name="apple-mobile-web-app-title" content="Reactome" />
```

## What must stay absent

- No `navigator.serviceWorker.register` anywhere in the build, and no service
  worker file (FR-007).
- No install prompt, banner or `beforeinstallprompt` handler.
