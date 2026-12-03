import { getBlob } from "@agentlathe/db";
import { fileResponse } from "@/lib/attachments";
import { requireRole } from "@/lib/auth";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ sha256: string }> },
) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;

  const { sha256 } = await params;
  const blob = /^[0-9a-f]{64}$/.test(sha256)
    ? await getBlob(sha256)
    : undefined;
  if (!blob)
    return Response.json({ error: "Attachment not found." }, { status: 404 });
  return fileResponse(blob);
}
