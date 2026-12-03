import { getInputModalities, loadActiveAgent } from "@agentlathe/runner";
import { isUuid } from "@/lib/api-helpers";
import { blobUrl, deliveryFor } from "@/lib/attachment-policy";
import { readUpload, saveBlob } from "@/lib/attachments";
import { requireRole } from "@/lib/auth";

export async function POST(req: Request) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;

  const upload = await readUpload(req);
  if ("error" in upload) return upload.error;

  const agentId = upload.form.get("agentId");
  if (
    upload.kind === "image" &&
    typeof agentId === "string" &&
    isUuid(agentId)
  ) {
    const agent = await loadActiveAgent(agentId);
    const modalities = agent ? await getInputModalities(agent.model) : null;
    if (deliveryFor("image", modalities) === "unsupported")
      return Response.json(
        { error: "This agent's model cannot read images." },
        { status: 415 },
      );
  }

  const sha256 = await saveBlob(upload.file);
  return Response.json(
    {
      id: sha256,
      url: blobUrl(sha256),
      filename: upload.file.filename,
      mediaType: upload.file.mediaType,
    },
    { status: 201 },
  );
}
