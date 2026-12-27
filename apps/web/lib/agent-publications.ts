import {
  type AgentBuild,
  agentPublications,
  agents,
  db,
  isUuid,
  users,
} from "@agentlathe/db";
import { desc, eq } from "drizzle-orm";
import {
  type Executor,
  keepResources,
  namesOf,
  readPublished,
  resourcesOf,
} from "./agent-build";
import { changedFields, type DraftField } from "./draft-changes";

const HISTORY_LIMIT = 50;

export type Publication = {
  id: string;
  publishedAt: string;
  publishedBy: string | null;
  changes: DraftField[] | null;
  build: AgentBuild;
  leftOut: string[];
  isPublished: boolean;
};

export type PublicationHistory = {
  publications: Publication[];
  names: Record<string, string>;
};

type Published = NonNullable<Awaited<ReturnType<typeof readPublished>>>;

export async function lockPublished(
  tx: Executor,
  agentId: string,
): Promise<Published | null> {
  await tx
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.id, agentId))
    .for("no key update");
  return readPublished(agentId, tx);
}

export async function recordPublication(
  tx: Executor & Pick<typeof db, "insert">,
  agentId: string,
  before: Published | null,
  publishedBy: string | null,
): Promise<void> {
  const after = await readPublished(agentId, tx);
  if (!after) return;
  if (before && changedFields(before.build, after.build).length === 0) return;

  const [recorded] = await tx
    .select({ id: agentPublications.id })
    .from(agentPublications)
    .where(eq(agentPublications.agentId, agentId))
    .limit(1);
  const replaced =
    before && !recorded
      ? [{ build: before.build, createdAt: before.updatedAt }]
      : [];
  const added = [
    ...replaced,
    { build: after.build, createdAt: new Date(), publishedBy },
  ];
  const names = namesOf(
    await resourcesOf(
      tx,
      added.map((row) => row.build),
    ),
  );
  await tx
    .insert(agentPublications)
    .values(added.map((row) => ({ agentId, names, ...row })));
}

export async function listPublications(
  agentId: string,
): Promise<PublicationHistory> {
  if (!isUuid(agentId)) return { publications: [], names: {} };
  const rows = await db
    .select({
      id: agentPublications.id,
      build: agentPublications.build,
      names: agentPublications.names,
      createdAt: agentPublications.createdAt,
      publishedBy: users.name,
    })
    .from(agentPublications)
    .leftJoin(users, eq(users.id, agentPublications.publishedBy))
    .where(eq(agentPublications.agentId, agentId))
    .orderBy(desc(agentPublications.createdAt))
    .limit(HISTORY_LIMIT + 1);
  if (rows.length === 0) return { publications: [], names: {} };

  const [published, resources] = await Promise.all([
    readPublished(agentId),
    resourcesOf(
      db,
      rows.map((row) => row.build),
    ),
  ]);
  const publications = rows.slice(0, HISTORY_LIMIT).map((row, index) => {
    const leftOut = new Set<string>();
    const build = keepResources(row.build, (id) => {
      const resource = resources.get(id);
      if (resource?.isActive) return true;
      leftOut.add(resource?.name ?? row.names[id] ?? id);
      return false;
    });
    const previous = rows[index + 1];
    return {
      id: row.id,
      publishedAt: row.createdAt.toISOString(),
      publishedBy: row.publishedBy,
      changes: previous ? changedFields(previous.build, row.build) : null,
      build,
      leftOut: [...leftOut],
      isPublished:
        index === 0 &&
        published !== null &&
        changedFields(
          keepResources(row.build, (id) => resources.has(id)),
          published.build,
        ).length === 0,
    };
  });
  return { publications, names: namesOf(resources) };
}
