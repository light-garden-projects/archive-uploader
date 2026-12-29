# Developer scripts

For releases, see [docs/releasing.md](../docs/releasing.md).

## Export a folder tree to CSV

`scripts/folder-tree-to-csv.js` lists every file in a folder as a CSV row, with one
column per folder level. It has no dependencies, so you can also copy it anywhere
and run it with `node`.

```
npm run tree-csv -- <folder> [--depth N] [--out file.csv]
```

Put `--` after `tree-csv` so npm hands the options to the script rather than
treating them as its own. (`--depth=N` and `--out=file.csv` also work without it.)

- `--depth N` sets how many levels to read. Level 1 is the contents of `<folder>`.
  Files deeper than that are ignored. With no `--depth`, the whole tree is read.
- `--out` defaults to `<folder>/<folder-name>-tree.csv`.
- Folder cells start with `/`. The file name always goes in the last column, so
  files higher up the tree have blank cells before their name.
- Hidden files and folders (names starting with `.`, plus `Icon\r`, `Thumbs.db`
  and `desktop.ini`) are skipped. Folders with no files don't appear.

For example, `npm run tree-csv -- ~/Music --depth 3` gives rows like:

```
Level 1,Level 2,Level 3
/Manikay,/20061018 Gumatj funeral,20061018IB03.mp3
/Manikay,,notes.txt
,,README.txt
```
