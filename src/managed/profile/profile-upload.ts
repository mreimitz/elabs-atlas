/**
 * DG-260: the upload mode "Image assets into this folder", for a profile's gallery and logo. Each
 * chosen picture goes the DG-145 way: staged on the profile document (`uploadForDocument`), then
 * promoted into an Image asset document in the profile's folder (`promote`), titled and described
 * by its file name. The caller then writes the new documents' ids into the profile file (the
 * gallery's order, or the logo). Pictures go one at a time, so each upload reads the document's
 * current head; a refused one is reported and the rest still go.
 *
 * Pure flow over a small client: the page supplies the managed client, the tests a fake.
 */
import { isAssetContentType, altTextOf } from "../document-assets";
import { uploadForDocument, imageFailureMessage } from "../authoring/images";
import {
  promote,
  promoteFailureMessage,
  promoteInput,
  type PromoteClient,
  type PromoteKeys,
} from "../authoring/image-promote";

type UploadClient = Parameters<typeof uploadForDocument>[0];

export const PROFILE_UPLOAD_LABELS = {
  type: "Choose PNG, JPEG, WebP or SVG pictures.",
  failed: (name: string, why: string) => `${name} was not added: ${why}`,
} as const;

export interface PictureFile {
  name: string;
  type: string;
}

export interface UploadOutcome {
  /** The new Image asset documents, in the order the files were chosen. */
  documentIds: string[];
  /** One sentence per file that was not added. */
  problems: string[];
}

/** Upload `files` as Image assets into `folderId`, staged on the profile document `documentId`. */
export async function uploadIntoFolder<F extends Blob & PictureFile>(
  client: UploadClient & PromoteClient,
  keys: PromoteKeys,
  {
    documentId,
    folderId,
    files,
  }: { documentId: string; folderId: string; files: readonly F[] },
): Promise<UploadOutcome> {
  const outcome: UploadOutcome = { documentIds: [], problems: [] };
  for (const file of files) {
    if (!isAssetContentType(file.type)) {
      outcome.problems.push(
        PROFILE_UPLOAD_LABELS.failed(file.name, PROFILE_UPLOAD_LABELS.type),
      );
      continue;
    }
    let assetId: string;
    try {
      assetId = (await uploadForDocument(client, documentId, file)).id;
    } catch (error) {
      outcome.problems.push(
        PROFILE_UPLOAD_LABELS.failed(file.name, imageFailureMessage(error)),
      );
      continue;
    }
    const text = altTextOf(file.name);
    try {
      const image = await promote(
        client,
        keys,
        documentId,
        promoteInput(assetId, {
          folderId,
          title: text,
          alt: text,
          caption: "",
          credit: "",
        }),
      );
      outcome.documentIds.push(image.id);
    } catch (error) {
      outcome.problems.push(
        PROFILE_UPLOAD_LABELS.failed(file.name, promoteFailureMessage(error)),
      );
    }
  }
  return outcome;
}
