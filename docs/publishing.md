# Publishing

There are two routes. Both start by turning the spreadsheets into an RO-Crate.

| Route | Header button | Status |
|---|---|---|
| Static site | 📤 | **Working.** Described in the app as a stopgap |
| Deposit | 🌐 | **Partly built.** Prepares files locally; nothing is uploaded |

## Shared first steps

1. Regenerate the `Files` sheet in every collection (`reconcile-files-tabs`).
2. Send every `metadata.xlsx` to `https://ro-crate-excel-api.light.garden/convert` (`upload-archive`). Despite the name, this only converts.
3. Save the result as `ro-crate-metadata.json` and `ro-crate-warnings.json` in the archive root.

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

## Deposit

`build-publish-derivatives` writes compressed images and a public crate to `.publish/`. `upload-state.json` is meant to record what has been published, so that later runs only send changes. The code to save it exists, but nothing calls it yet because there is no upload step.

Settings already hold a deposit URL, archive ID and token for the future backend.
