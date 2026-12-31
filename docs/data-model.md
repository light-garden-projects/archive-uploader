# Data model

An archive is a folder. Metadata lives in Excel workbooks and is converted to an [RO-Crate](https://www.researchobject.org/ro-crate/) when published.

## Workbooks

- **Collection:** any folder containing a `metadata.xlsx`, at any depth.
- **Shared lists:** `People/`, `Places/`, `Organisations/`, `Languages/` and `Licenses/` at the archive root.

| Sheet | Contents |
|---|---|
| `RootDataset` | Name/value rows describing the collection |
| Items (e.g. `Resources`) | One row per item |
| `@context` | Fixed vocabulary prefixes. Hidden in the app |
| `Files` | **Generated** from the items' file links and overwritten on publish. Never edit it by hand |

Folders starting with `.` belong to the app: `.thumbs`, `.depictions`, `.publish` and `.static-site`.

## Column names

- `isRef_x`: refers to other entities by `@id`. Fields in `MULTI_SELECT_FIELDS` take several, separated by commas.
- `isRef_tag_x`: a tag from vocabulary `x`.
- `custom:x`: our own term. `ldac:`, `pcdm:` and `dcterms:` are standard vocabularies. No prefix means schema.org.
- `.x`: working columns, such as `.latitude`.

The code calls an item's image its "depiction"; the column is `isRef_image`.

## Automatic values

[`field-rules.ts`](../src/config/field-rules.ts) fills these in when a row is saved:

- **New rows only:** `custom:dateAdded` is today, and `custom:isPublishable` is `FALSE`.
- **Every save:** `isRef_pcdm:memberOf` is `./` if blank, and `asWKT` is worked out from coordinates.

Items are private until someone marks them publishable. Keep it that way.

## Adding a field

1. **[`types.ts`](../src/types/types.ts):** add it to the entity's type and to `ENTITY_FIELD_REGISTRY`. This makes it available for editing.
2. **`TypeColumns`, same file:** add it only if new workbooks should start with the column. Otherwise the column is created when a value is first saved. The help site's contribution packs always include every registered field.
3. **[`field-groups.ts`](../src/config/field-groups.ts):** add it to a group. **A field in no group doesn't appear in the edit form**, apart from a few with special handling in `ItemEditForm.tsx`, such as `isRef_image`.
4. **[`field-labels.ts`](../src/config/field-labels.ts):** add a label and description. The help site uses these too.
5. **If it's a reference:** set its list in [`field-vocabularies.ts`](../src/config/field-vocabularies.ts), and add it to `MULTI_SELECT_FIELDS` if it takes several.
6. **Optional:** column width in `table-column-layout.ts` (keys must be lowercase or they're ignored), automatic value in `field-rules.ts`.
7. **If it uses a new prefix:** add the prefix to `CONTEXT_SHEET` in `types.ts`.
8. Run `npm run check` and `npm run help:build`. The build fails if a field has no description, or a reference doesn't say what it points to, because the [data format page](https://light-garden-projects.github.io/archive-uploader/data-format/) for developers lists them all. If the field holds a date, number or true/false value, add it to `VALUE_KINDS` in [`help-site/data-format.ts`](../help-site/data-format.ts).

Existing archives keep their old columns, so code must cope with a column being missing.
