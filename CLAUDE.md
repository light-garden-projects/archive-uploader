# Balachi (archive-uploader)

Electron, React and TypeScript desktop app for describing files in an archive folder and publishing them. Used for community archives that can hold culturally restricted material, so publishing the wrong item is the most serious kind of bug.

## Commands

- `npm run check`: typecheck, lint and tests. Run before every PR
- `npx vitest run tests/file-linkage.test.ts`: one test file
- `npm start`: run the app
- `npm run package`: build it locally. Run after changing dependencies, `forge.config.ts` or Vite config
- `npm run smoke`: open the packaged app and check the basics. Run `npm run package` first
- `npm run help:build`: build the help site. Run after changing `src/config` or `src/types`

## Read before working on

- App structure, or adding an IPC call: `docs/architecture.md`
- Spreadsheets, columns, or adding a field: `docs/data-model.md`
- Converting, publishing, or what becomes public: `docs/publishing.md`
- Releases and the download page: `docs/releasing.md`

## How we work

- Work is tracked in GitHub Issues. Use `gh`.
- Branch from `main` (`feat/…`, `fix/…`, `chore/…`, `docs/…`), open a PR and link the issue. Dan reviews and merges.
- Open one PR at a time, always against `main`. Don't stack PRs unless asked.
- Commit messages start with `feat:`, `fix:`, `chore:`, `refactor:`, `docs:` or `ci:`.
- **Keep tests few and fast.** Test the basics before a release, not every button: people will report small things. Always test what nobody would notice in time: losing someone's data, or publishing something not marked publishable. PR checks should stay around a minute. Before adding a test, ask whether it's worth maintaining.
- Update the docs in the same PR as the behaviour they describe.

## Rules

- Never run `npm version`, `npm run publish` or push tags. Tags trigger public releases.
- Never read `.env`. It holds signing credentials.
- This repo and its issues are public. Don't include real people's records, archive contents or private plans. Tests use made-up data.
- Never test against a real archive: the app rewrites spreadsheets in place. Use a copy or a temporary folder.
- Items must stay private unless `custom:isPublishable` is `TRUE`.

## Conventions

- Put new logic in `src/helpers/`, where it can be tested, not in `main.ts` or `src/ipc/`. Those only connect it to the UI.
- Prefer `src/config/` over special cases in components.
- Prettier style: no semicolons, single quotes, trailing commas.
- TypeScript `strict` is off, so check for `null` and missing values yourself.
