import { getSettings } from "@agentlathe/db";
import { safeValidateUIMessages, type UIMessage } from "@agentlathe/runner";
import { streamBuilderForUI } from "@agentlathe/runner/builder";
import { z } from "zod";
import { dropEmptyMessages, isUuid, parseBody } from "@/lib/api-helpers";
import { loadAgentContext } from "@/lib/builder/agent-context";
import { loadBuilderCatalog } from "@/lib/builder/catalog";
import { builderInstructions } from "@/lib/builder/instructions";
import { buildBuilderTools } from "@/lib/builder/tools";

const chatBodySchema = z.object({
  messages: z.array(z.unknown()),
  agentId: z.string().refine(isUuid).optional(),
});

export async function POST(req: Request) {
  const parsed = await parseBody(req, chatBodySchema, { anyCharacter: true });
  if ("error" in parsed) return parsed.error;
  const { agentId } = parsed.data;

  const validated = await safeValidateUIMessages({
    messages: dropEmptyMessages(parsed.data.messages),
  });
  if (!validated.success)
    return Response.json(
      { error: "Invalid messages.", issues: validated.error.message },
      { status: 400 },
    );

  const [{ builderModel }, catalog, agent] = await Promise.all([
    getSettings(),
    loadBuilderCatalog(agentId),
    agentId ? loadAgentContext(agentId) : null,
  ]);
  if (!builderModel)
    return Response.json(
      { error: "Choose a builder model in Settings first." },
      { status: 409 },
    );
  if (agentId && !agent)
    return Response.json({ error: "Agent not found." }, { status: 404 });

  return streamBuilderForUI({
    model: builderModel,
    instructions: builderInstructions(catalog, agent),
    tools: buildBuilderTools(catalog, agent),
    messages: validated.data as UIMessage[],
    abortSignal: req.signal,
  });
}
