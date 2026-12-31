# Upload format

How Balachi will tell the backend what has changed in an archive. **This is a proposal**, to be agreed with whoever builds the API.

Balachi can already produce the changes. Press 🌐 and it writes them to `.publish/changes.json` in the archive folder. Nothing sends them yet.

## The data

An archive is a set of **entities** (photos, recordings, people, places, files, collections) and **relationships** between them. Both come from an [RO-Crate](https://www.researchobject.org/ro-crate/), a JSON-LD file that Balachi generates from the archive's spreadsheets.

- [Every field and relationship](https://light-garden-projects.github.io/archive-uploader/data-format/) is listed on the website, generated from the app's configuration.
- Every reference from one entity to another `@id` is a relationship. Everything else is a property of the entity.
- Balachi compares the archive with the last version the server accepted, and lists the differences.
- Only entities marked publishable are included, along with the files that belong to them. If someone unticks an entity, it's listed as deleted, so **it must disappear from the site**.

## Example

A person was added, a song was renamed and got a second creator, and a photo was deleted:

```json
{
  "formatVersion": 1,
  "archiveId": "arcp://uuid,00000000-0000-4000-8000-000000000000/",
  "uploadId": "5f0c3b52-0f4e-4c55-9d3e-2f8a3c1b7e10",
  "baseRevision": 1,
  "entities": {
    "created": [
      {
        "id": "#Person_ben",
        "types": ["Person"],
        "properties": {
          "name": "Ben Example",
          "custom:isPublishable": "TRUE"
        }
      }
    ],
    "updated": [
      {
        "id": "#RepositoryObject_song",
        "types": ["RepositoryObject"],
        "properties": {
          "name": "Morning song, 1998",
          "custom:isPublishable": "TRUE"
        }
      }
    ],
    "deleted": ["#RepositoryObject_photo"]
  },
  "relationships": {
    "created": [
      {
        "source": "#RepositoryObject_song",
        "property": "creator",
        "target": "#Person_ben"
      }
    ],
    "deleted": [
      {
        "source": "#RepositoryObject_photo",
        "property": "creator",
        "target": "#Person_ann"
      }
    ]
  }
}
```

- **`archiveId`** is made once for each archive and stays with it. It normally looks like this one, but users can replace it with another identifier, such as a DOI. A different identifier means a different archive.
- **`uploadId`** is new for every set of changes.
- **`baseRevision`** is the version of the archive these changes start from. The first upload uses `0`, and lists everything as created.
- **`updated`** entities have all their properties, which replace the old ones. A property that's missing has been removed.
- **Relationships are only created or deleted**, never updated. They're unique by source, property and target.
- Property values are usually strings, but can be booleans, numbers or lists. Dates and coordinates are strings.

## What the server needs to handle

**1. Ids are only unique inside one archive.** Every archive has an entity called `./`, and two archives can both have a `#Person_ann`. The key has to be the archive _and_ the id.

**2. Organisations.** Several will share the database. If each archive belongs to an organisation, its entities and relationships do too. The server should work this out from who's logged in, not from anything in the request.

**3. A relationship can point to something that isn't there**, such as a licence web address, or a person whose row was deleted. The source always exists, but the target can't be a strict foreign key.

**4. Deleting an entity shouldn't silently delete relationships that point to it.** Balachi lists every relationship that has gone. One that isn't listed still exists in the archive.

**5. Out-of-date uploads.** An archive can be shared between computers. If `baseRevision` isn't the archive's current revision, refuse the changes, for example with `409 Conflict`. Otherwise two people could undo each other's work.

**6. Retries.** A reply can get lost after the changes were saved. If the server remembers the last `uploadId`, it can return the same reply instead of refusing or applying it twice.

One possible shape:

| Table          | Columns                                                             | Unique by                       |
| -------------- | ------------------------------------------------------------------- | ------------------------------- |
| `archive`      | `id`, `organisation_id`, `identifier`, `revision`, `last_upload_id` | `organisation_id`, `identifier` |
| `entity`       | `archive_id`, `entity_id`, `types`, `properties` (`jsonb`)          | `archive_id`, `entity_id`       |
| `relationship` | `archive_id`, `source_id`, `property`, `target_id`                  | all four                        |

## One request or several?

The changes file holds everything, so either will work.

**One request is simplest:** apply it in one transaction and reply with the new revision. Order doesn't matter, and nobody sees a half-finished update. It's only metadata: one real archive of 266 entities is about 150 KB, so 10,000 would be roughly 5 to 6 MB.

**Several requests** would go in this order:

1. Created and updated entities
2. Created relationships
3. Deleted relationships
4. Deleted entities

They'd also need calls to start and finish an upload, so that one that stops partway isn't shown as complete.

Balachi also needs a way to say "replace the whole archive with this", in case its record of the last upload is lost.

## Media files

Planned: Balachi uploads files straight to Google Cloud Storage, using links signed by the backend. Files don't pass through the API, and Balachi never holds Google credentials. **None of this is built yet.**

1. Balachi asks which files are needed, giving each one's SHA-512, size and type.
2. The backend replies with signed links for the ones it doesn't have.
3. Balachi uploads them.
4. Balachi sends the changes. The backend checks that the files have arrived before accepting them.

Things to plan for:

- **Name stored files by their SHA-512, not their path.** Unchanged files are never sent twice, moved files are reused, and two files can't overwrite each other ([#6](https://github.com/light-garden-projects/archive-uploader/issues/6)).
- **Two entities can share a file.** Only delete one from storage when nothing uses it.
- **Signed links last [up to 7 days](https://docs.cloud.google.com/storage/docs/authentication/canonical-requests).** Much shorter is safer, so sign them in small batches as the upload goes along.
- **Audio and video need [resumable uploads](https://docs.cloud.google.com/storage/docs/resumable-uploads)**, so a dropped connection doesn't mean starting again. The backend signs the request that starts one, which must include the `x-goog-resumable: start` header. Google returns an address for the rest, which lasts a week. Anyone with that address can upload to it, so keep it out of logs.
- **Limiting file size:** [`x-goog-content-length-range`](https://docs.cloud.google.com/storage/docs/xml-api/reference-headers) only works for ordinary `PUT` uploads. For resumable ones, check the size after the file arrives.
- **Keep the bucket private.** The first version of the site needs a login, so viewing files needs signed links too.
- **Choose the bucket's location first.** Sydney is `australia-southeast1`. [Moving a bucket later](https://docs.cloud.google.com/storage/docs/bucket-relocation/relocate-buckets) is possible, but needs Storage Intelligence set up and may stop uploads for a while.
- **Google checks uploads with MD5 or CRC32C, not SHA-512.** Balachi can send one of those as well. _Not yet checked against Google's documentation._

## To decide

1. One request or several?
2. How does Balachi log in: a token for each archive, or a user account?
3. Which files get uploaded? Balachi currently prepares compressed images only. Originals, audio and video would need much more storage.
4. Does order matter, such as which photo comes first? The format doesn't record it yet.
5. Some links are stored in both directions, such as `pcdm:memberOf` and `pcdm:hasMember`. Should Balachi send both, as it does now, or should the server work one out?
