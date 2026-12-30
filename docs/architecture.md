# Architecture

Balachi is an Electron desktop app. It edits Excel metadata inside a folder the user chooses, and publishes a public copy. There is no database: **the spreadsheets are the source of truth.**

## Processes

| Part | Where | Role |
|---|---|---|
| Main | [`src/main.ts`](../src/main.ts), `src/ipc/` | Starts the app. All file access, Excel reading and writing, media, settings, publishing, updates |
| Preload | [`src/preload.ts`](../src/preload.ts) | Exposes `window.api`, the only bridge between the two |
| Renderer | [`src/renderer.tsx`](../src/renderer.tsx) | React UI: `pages/`, `components/`, Redux in `ducks/` |

The renderer never touches the disk. Images and media load through the custom `localfile` protocol. Build those addresses with `toLocalFileUrl`, never by hand.

## Adding an IPC call

1. Add `ipcMain.handle('my-call', …)` to the file for its area in `src/ipc/`. Put the logic in `src/helpers/` so it can be tested.
2. Expose it in `preload.ts`.
3. Add its type to [`src/api.d.ts`](../src/api.d.ts).
4. Call `window.api.myCall()`.

Secrets such as publishing tokens stay in main. The renderer is only told whether one is saved.

## Data loading

Each shared list (people, places, languages, licences, organisations, tags, collections) has a slice in `ducks/<name>.ts` and a loader in `ducks/<name>-loader.ts`. `renderer.tsx` loads each one once at startup. "Refresh" reloads the whole window.

## Where things live

- `src/config/`: what fields are called, how they're grouped, and what they can contain. Mostly data, so look here first.
- `src/types/types.ts`: entity types, spreadsheet columns and workbook layouts.
- `src/ipc/`: the calls the UI can make, one file per area. `store.ts` holds saved settings and tokens, and `window.ts` sends messages to the UI. Read environment variables inside the `register…` functions, not on import, because `main.ts` loads `.env` first.
- `src/helpers/sheet-rows.ts`, `root-dataset.ts` and `files-tab.ts`: everything that changes a metadata workbook. Use these rather than writing workbooks elsewhere.
- `src/helpers/`: logic. Files named `use-*` are React hooks; most others have no UI.
- `help-site/`: the public site, partly generated from `src/config` and `src/types`. Changing field labels changes the site.

## Windows

Most of us use macOS, so these are easy to miss:

- **Paths.** The UI joins paths with `/`, so one like `C:\Archive/People` is normal, and works. Paths saved in spreadsheets always use `/`.
- **Files open in Excel can't be changed.** Save workbooks with `writeWorkbook`, which explains this to the user. Before changing several, call `checkWorkbooksUnlocked`.
- **Listing folders.** Use `listEntries`. It skips system files, and handles Dropbox and OneDrive folders that are only online.
- **Paths over 260 characters** work in Node and ffmpeg, but not in `sharp` or Chromium. Read and write files with Node, and pass on the contents.

## Packaging

Vite bundles everything except `sharp`, which `forge.config.ts` copies in and keeps outside the asar archive. Any other native module needs the same treatment, because the Vite plugin leaves `node_modules` out of the app.

**ffmpeg** is a separate program, not a module:

- `scripts/fetch-ffmpeg.ts` downloads a fixed, checksummed build into `vendor/`. It runs automatically on `npm start` and when packaging.
- `extraResource` in `forge.config.ts` copies it into the app before signing.
- After packaging, the build runs it, and fails if it's missing, broken or not redistributable.

Check the licence before changing an ffmpeg build: `ffmpeg -L` must not mention "nonfree". The `ffmpeg-static` npm package fails this on Apple Silicon. Update `THIRD_PARTY_NOTICES.md` as well.
