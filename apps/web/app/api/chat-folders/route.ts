import { parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { createFolder } from "@/lib/chats";
import { folderSchema } from "./schema";

export async function POST(req: Request) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const parsed = await parseBody(req, folderSchema);
  if ("error" in parsed) return parsed.error;
  return Response.json(await createFolder(auth.user.id, parsed.data.name), {
    status: 201,
  });
}
