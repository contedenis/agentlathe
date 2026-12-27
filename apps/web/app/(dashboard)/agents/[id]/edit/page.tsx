import { redirect } from "next/navigation";

export default async function EditAgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ builder?: string }>;
}) {
  const [{ id }, { builder }] = await Promise.all([params, searchParams]);
  redirect(`/agents/${id}${builder === undefined ? "" : "?builder"}`);
}
