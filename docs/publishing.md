# Publishing

There are two routes. Both start by turning the spreadsheets into an RO-Crate.

| Route                   | Header button | Status                                                                          |
| ----------------------- | ------------- | ------------------------------------------------------------------------------- |
| Static site             | 📤            | **Working.** Described in the app as a stopgap                                  |
| Changes for the backend | 🌐            | **Partly built.** Lists what has changed since the last upload. Nothing is sent |

## Shared first steps

1. Regenerate the `Files` sheet in every collection (`reconcile-files-tabs`).
2. Send every `metadata.xlsx` to `https://ro-crate-excel-api.light.garden/convert` (`upload-archive`). Despite the name, this only converts.
3. Save the result as `ro-crate-metadata.json` and `ro-crate-warnings.json` in the archive root.

The converter makes the first collection that isn't part of another one the main collection (`./`). Every other collection and list needs `isRef_pcdm:memberOf` set, or the wrong one can be picked. `checkMainCollection` catches this for the 🌐 button.

**All** metadata goes to the converter, including items not marked publishable. Filtering happens afterwards, on the user's computer. The `ro-crate-metadata.json` in the archive root is therefore the full version: never publish it directly.

## What becomes public

[`publication-view.ts`](../src/helpers/publication-view.ts) decides, for both routes:

- An entity is kept only if `custom:isPublishable` is `TRUE`. Anything else, including a missing value, is withheld.
- A file is kept only if an item it belongs to is kept.
- References to withheld entities are removed.

Images are published as compressed copies. Other files are described, but the files themselves aren't published. Changes here can expose restricted material, so they always need tests.

## Static site

`build-static-site` wipes and rebuilds `.static-site/`. If a repo and token are set in Settings, `push-static-site` force-pushes it as a single commit. Netlify then runs [Bowerbird](https://github.com/crate-works/bowerbird) to build the site. The deploy repo keeps no history.

To build one without opening the app, see the comment at the top of [`dev/build-static-site.ts`](../dev/build-static-site.ts).

## Changes for the backend

The 🌐 button compares the publishable part of the crate with the last upload, and writes the differences to `.publish/changes.json`. The format is a proposal for the backend: see [upload-format.md](upload-format.md).

- [`crate-graph.ts`](../src/helpers/crate-graph.ts) splits a crate into entities and relationships.
- [`crate-changes.ts`](../src/helpers/crate-changes.ts) compares them. It applies the publishable filter itself, so callers pass the full crate.
- [`changes-file.ts`](../src/helpers/changes-file.ts) reads and writes the files.

The popup also names what was left out because it isn't marked publishable. Those names are only for the screen, and must never go in the changes file.

`.publish/last-upload.json` is the archive as the server last accepted it. **Always compare with that, never with the previous crate**, or changes that were never uploaded get skipped.

There is no server yet, so "Mark as uploaded" in the popup stands in for a successful upload. It saves the record with `"simulated": true`. Real uploads must ignore those records, because the server never received them. Remove the button once uploading works.

### Media

`build-publish-derivatives` writes compressed images to `.publish/derivatives/`, and `publish-manifest.ts` can tell which files are new or changed. Nothing in the UI uses them at the moment. They're kept for uploading media, which is planned to go straight to Google Cloud Storage.

Settings already hold a deposit URL, archive ID and token for the future backend.
