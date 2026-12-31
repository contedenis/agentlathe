import { getInputModalities, loadActiveAgent } from "@agentlathe/runner";
import { isUuid } from "@/lib/api-helpers";
import { blobUrl, deliveryFor } from "@/lib/attachment-policy";
import { deliveryNotice, readUpload, saveBlob } from "@/lib/attachments";
import { requireRole } from "@/lib/auth";

export async function POST(req: Request) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;

  const upload = await readUpload(req);
  if ("error" in upload) return upload.error;

  const agentId = upload.form.get("agentId");
  const draftModel = upload.form.get("draftModel");
  const model =
    typeof draftModel === "string" && draftModel
      ? draftModel
      : typeof agentId === "string" && isUuid(agentId)
        ? (await loadActiveAgent(agentId))?.model
        : undefined;
  const modalities = model ? await getInputModalities(model) : null;
  if (
    upload.kind === "image" &&
    deliveryFor("image", modalities) === "unsupported"
  )
    return Response.json(
      { error: "This agent's model cannot read images." },
      { status: 415 },
    );

  const [sha256, notice] = await Promise.all([
    saveBlob(upload.file),
    deliveryNotice(upload.file, modalities),
  ]);
  return Response.json(
    {
      id: sha256,
      url: blobUrl(sha256),
      filename: upload.file.filename,
      mediaType: upload.file.mediaType,
      notice,
    },
    { status: 201 },
  );
}
