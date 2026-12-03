import type { ApiKeyKind } from "@agentlathe/db/constants";

export type ApiCaller = {
  apiKeyId: string;
  kind: ApiKeyKind;
  userId: string | null;
  allAgents: boolean;
  agentIds: string[];
};

export function readBearerToken(headers: Headers): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(
    headers.get("authorization")?.trim() ?? "",
  );
  return match ? match[1] : null;
}

export function canUseAgent(caller: ApiCaller, agentId: string): boolean {
  return caller.allAgents || caller.agentIds.includes(agentId);
}

export function limitToAgents(caller: ApiCaller, allowed: string[]): ApiCaller {
  return {
    ...caller,
    allAgents: false,
    agentIds: caller.allAgents
      ? allowed
      : caller.agentIds.filter((id) => allowed.includes(id)),
  };
}

export function callerSubject(
  caller: ApiCaller,
  headerSubject: string | null,
): string | null {
  return caller.kind === "personal" ? caller.userId : headerSubject;
}
