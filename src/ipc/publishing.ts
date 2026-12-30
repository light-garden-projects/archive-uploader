import { ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  analyzePublish,
  planPublish,
  summarizePlan,
} from '../helpers/publish-planner'
import { materializeDerivatives } from '../helpers/publish-derivatives'
import { buildPublicCrate } from '../helpers/public-crate'
import {
  exportStaticSite,
  STATIC_SITE_DIR_NAME,
} from '../helpers/static-site-export'
import { pushStaticSite } from '../helpers/static-site-push'
import { markChangesUploaded, writeChangesFile } from '../helpers/changes-file'
import type { Crate } from '../helpers/publication-view'
import { checkMainCollection } from '../helpers/root-dataset'
import { collectMetadataFiles } from '../helpers/files-tab'
import { getStoredStaticToken, settingsStore } from './store'
import { sendToMainWindow } from './window'

// Base URL of the RO-Crate excel conversion service.
const RO_CRATE_API_BASE = 'https://ro-crate-excel-api.light.garden'

// Branch and commit author are fixed (cosmetic only — Netlify attributes deploys
// to the token owner that pushes, not the commit author), so they aren't settings.
const STATIC_SITE_BRANCH = 'main'
const STATIC_SITE_AUTHOR_NAME = 'Archive Uploader'
const STATIC_SITE_AUTHOR_EMAIL = 'noreply@archive.local'

export function registerPublishingHandlers(): void {
  // Converts the archive into an RO-Crate via the external excel API. Every
  // metadata.xlsx is uploaded with its archive-root-relative path as the part
  // filename, which the server uses to rebase File @ids. The returned crate and
  // warnings are written to the archive root. This is the convert step; hosting
  // the result comes later but is presented to the user as part of "upload".
  ipcMain.handle('upload-archive', async (_event, rootFolder: string) => {
    const metadataFiles = await collectMetadataFiles(rootFolder)
    if (metadataFiles.length === 0) {
      throw new Error('No metadata.xlsx files found in this archive.')
    }

    const form = new FormData()
    for (const xlsxPath of metadataFiles) {
      const relativePath = path
        .relative(rootFolder, xlsxPath)
        .split(path.sep)
        .join('/')
      const buffer = await fs.promises.readFile(xlsxPath)
      form.append('file', new Blob([buffer]), relativePath)
    }

    const response = await fetch(`${RO_CRATE_API_BASE}/convert?report=1`, {
      method: 'POST',
      body: form,
    })
    if (!response.ok) {
      const body = await response.text()
      throw new Error(`Convert failed (HTTP ${response.status}): ${body}`)
    }

    const { crate, warnings } = (await response.json()) as {
      crate: unknown
      warnings?: unknown[]
    }

    const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
    const warningsPath = path.join(rootFolder, 'ro-crate-warnings.json')
    await fs.promises.writeFile(cratePath, JSON.stringify(crate, null, 2))
    await fs.promises.writeFile(
      warningsPath,
      JSON.stringify(warnings ?? [], null, 2),
    )

    const graph = (crate as { '@graph'?: unknown[] })['@graph']
    const entityCount = Array.isArray(graph) ? graph.length : 0
    const warningCount = Array.isArray(warnings) ? warnings.length : 0

    return {
      fileCount: metadataFiles.length,
      entityCount,
      warningCount,
      cratePath,
      warningsPath,
    }
  })

  // Compares the crate on disk with what was last uploaded and writes the
  // differences to .publish/changes.json. Nothing is sent.
  ipcMain.handle('build-changes', async (_event, rootFolder: string) => {
    const raw = await fs.promises.readFile(
      path.join(rootFolder, 'ro-crate-metadata.json'),
      'utf8',
    )
    const crate = JSON.parse(raw) as Crate
    const root = crate['@graph']?.find((node) => node['@id'] === './')
    await checkMainCollection(rootFolder, root?.['identifier'])
    return writeChangesFile(rootFolder, crate)
  })

  ipcMain.handle(
    'mark-changes-uploaded',
    (_event, rootFolder: string, uploadId: string) =>
      markChangesUploaded(rootFolder, uploadId),
  )

  // Dry-run of a publish: reads the crate written by the convert step, then reports
  // which images are new/changed/removed/unchanged, which non-images are metadata
  // only, and which files could not be read. Writes nothing; drives the preview UI.
  ipcMain.handle(
    'plan-publish',
    async (_event, rootFolder: string, archiveId: string) => {
      const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
      let raw: string
      try {
        raw = await fs.promises.readFile(cratePath, 'utf8')
      } catch {
        throw new Error(
          'No ro-crate-metadata.json found. Run upload first to generate the crate.',
        )
      }
      const crate = JSON.parse(raw) as Crate
      return planPublish({ crate, rootFolder, archiveId })
    },
  )

  // Builds the .publish/derivatives/ folder for the new/changed images in the plan
  // — purely local, no upload. Reports what was written, any failures, and whether
  // a deposit URL is configured so the UI can warn that nothing was uploaded.
  ipcMain.handle(
    'build-publish-derivatives',
    async (_event, rootFolder: string, archiveId: string) => {
      const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
      let raw: string
      try {
        raw = await fs.promises.readFile(cratePath, 'utf8')
      } catch {
        throw new Error(
          'No ro-crate-metadata.json found. Run upload first to generate the crate.',
        )
      }
      const crate = JSON.parse(raw) as Crate
      const analysis = await analyzePublish({ crate, rootFolder, archiveId })
      const plan = summarizePlan(analysis, archiveId)
      const images = [...analysis.diff.added, ...analysis.diff.changed].map(
        (entry) => ({ path: entry.path, originalSha512: entry.sha512 }),
      )
      const { entries, failures } = await materializeDerivatives({
        rootFolder,
        images,
        onProgress: (current, total) =>
          sendToMainWindow('publish-progress', { current, total }),
      })
      // Published image set = freshly built derivatives plus unchanged ones carried
      // over from the prior manifest, so the public crate links every live image.
      const unchanged = analysis.diff.unchanged
        .map((entry) => analysis.prior[entry.path])
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
      const derivatives = [...entries, ...unchanged]

      const depositBaseUrl = String(
        settingsStore.get('publish.depositBaseUrl', '') ?? '',
      )
      const publicCrate = buildPublicCrate({
        view: analysis.hashedView,
        derivatives,
        depositBaseUrl,
      })
      const publicCratePath = path.join(
        rootFolder,
        '.publish',
        'ro-crate-metadata.json',
      )
      await fs.promises.mkdir(path.dirname(publicCratePath), {
        recursive: true,
      })
      await fs.promises.writeFile(
        publicCratePath,
        JSON.stringify(publicCrate, null, 2) + '\n',
      )

      return {
        plan,
        derivativesWritten: entries.length,
        failures,
        derivativesDir: path.join(rootFolder, '.publish', 'derivatives'),
        publicCratePath,
        hasDepositUrl: depositBaseUrl !== '',
      }
    },
  )

  // Builds the self-contained Bowerbird static site under <root>/.static-site/ from
  // the current crate on disk — wipes and rebuilds every run, no .publish/ reliance.
  ipcMain.handle('build-static-site', async (_event, rootFolder: string) => {
    const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
    let raw: string
    try {
      raw = await fs.promises.readFile(cratePath, 'utf8')
    } catch {
      throw new Error(
        'No ro-crate-metadata.json found. Run upload first to generate the crate.',
      )
    }
    const crate = JSON.parse(raw) as Crate
    const root = (crate['@graph'] ?? []).find((node) => node['@id'] === './')
    const rootName =
      typeof root?.['name'] === 'string' ? (root['name'] as string) : ''
    const rootIdentifier =
      typeof root?.['identifier'] === 'string'
        ? (root['identifier'] as string)
        : ''
    const collectionId = rootName || rootIdentifier || path.basename(rootFolder)
    return exportStaticSite({
      crate,
      rootFolder,
      collectionId,
      onProgress: (current, total) =>
        sendToMainWindow('publish-progress', { current, total }),
    })
  })

  // Force-pushes the already-built <root>/.static-site/ tree to the configured
  // deploy repo. Requires a repo URL and a saved PAT; Netlify rebuilds on push.
  ipcMain.handle('push-static-site', async (_event, rootFolder: string) => {
    const repoUrl = String(settingsStore.get('staticSite.repoUrl', '') ?? '')
    const token = getStoredStaticToken()
    if (!repoUrl) {
      throw new Error(
        'No deploy repo URL set. Add one in Settings → Static site.',
      )
    }
    if (!token) {
      throw new Error(
        'No deploy token saved. Add one in Settings → Static site.',
      )
    }
    const buildHookUrl = String(
      settingsStore.get('staticSite.buildHookUrl', '') ?? '',
    )
    const outputDir = path.join(rootFolder, STATIC_SITE_DIR_NAME)
    return pushStaticSite({
      outputDir,
      repoUrl,
      branch: STATIC_SITE_BRANCH,
      token,
      authorName: STATIC_SITE_AUTHOR_NAME,
      authorEmail: STATIC_SITE_AUTHOR_EMAIL,
      buildHookUrl,
    })
  })
}
