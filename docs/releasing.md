# Releasing

Releases are made by a person, never by Claude.

Releases are built by GitHub Actions. Pushing a version tag triggers native
builds for Apple Silicon, Intel macOS and Windows; the macOS builds are signed
and notarised, and every artifact is attached to a single GitHub release.

1. Bump the version and commit the tag:

   ```
   npm version patch
   ```

2. Push the version commit and tag to origin:
   ```
   git push && git push --tags
   ```

The `publish.yml` workflow then builds every platform and creates the release.

## Try a build before releasing

To sign, notarise and build a branch on every platform without releasing it:

```
gh workflow run publish.yml --ref <branch>
```

The apps are attached to the workflow run for 14 days. Each one is also opened with a made-up archive to check the basics: thumbnails load, and items can be added and edited. To run that on your own computer, use `npm run package`, then `npm run smoke`.

**Do this before every release.** PR checks don't open the app, and don't run on Windows.

## Check the release

1. The Publish workflow succeeds on all three platforms: `gh run list --workflow publish.yml`
2. The [download page](https://light-garden-projects.github.io/archive-uploader/download/) offers the new version.

If the page is out of date, start a fresh deploy with `gh workflow run help-site.yml --ref main`. Pushing two commits close together can leave the older one live.

## Required repository secrets (macOS signing/notarisation + maps)

- `APPLE_CERTIFICATE` — Developer ID Application certificate exported as a
  `.p12`, base64-encoded
- `APPLE_CERTIFICATE_PASSWORD` — password for the `.p12`
- `APPLE_ID` — Apple ID email used for notarisation
- `APPLE_ID_PASSWORD` — app-specific password for that Apple ID
- `APPLE_TEAM_ID` — Apple Developer team ID
- `MAPBOX_ACCESS_TOKEN` — embedded in the build so the map picker works

Note: `macos-latest` builds Apple Silicon (arm64) and `macos-26-intel` builds Intel
(x64). Windows is built unsigned for now (SmartScreen shows a "Run anyway"
prompt).

## Local build (fallback)

Build and publish to GitHub Releases from your machine (host architecture only):

```
export $(cat .env | xargs) && npm run publish
```

## Update address

Copies released before the move to `light-garden-projects` look for updates at `BKRLCC/archive-uploader`. GitHub redirects them. **Never create a new repo with that name**, or those copies stop updating.
