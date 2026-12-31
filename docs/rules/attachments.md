# Attachments

The mechanism is in [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md#attachments). What you must not break:

- **The server never fetches a URL a client chose.** The AI SDK downloads every file or image URL the provider does not declare in `supportedUrls`, from this server. So the chat and the Playground accept only links to their own stored files, `/v1` only data URLs and `https` image URLs, and the provider declares `https` images (`packages/runner/src/helpers.ts`) so those go to the provider untouched. Widening any of these (an `http` URL, a remote PDF, a new surface) needs the same check.
- **A stored message or transcript keeps links, never bytes.** Bytes reach the model only after the input is stored or copied (`prepareMessages`, `prepareV1Attachments`'s `model` versus `transcript`).
- **Blobs are shared by content and deleted only by `deleteUnusedBlobs` and `deleteBlobsIfUnused`** (`packages/db/src/attachments.ts`). Several chats and runs can point at one `attachment_blobs` row, so nothing deletes a blob because one of them went away, and a cascade never reaches an S3 object. Anything new that refers to a blob must be a `sha256` FK with `ON DELETE RESTRICT` and must be added to `unreferenced()`, or the sweep deletes files still in use; anything new that stores one for a subject must be added to `forgetSubject`.
- **An S3 object's key is unique per write.** Never derive it from the hash alone: a sweep deleting a blob would then delete the object a concurrent upload of the same file just wrote.
