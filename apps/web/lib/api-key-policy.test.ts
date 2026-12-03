import { describe, expect, it } from "vitest";
import {
  type ApiCaller,
  callerSubject,
  canUseAgent,
  limitToAgents,
  readBearerToken,
} from "./api-key-policy";

const personal: ApiCaller = {
  apiKeyId: "key-1",
  kind: "personal",
  userId: "user-1",
  allAgents: true,
  agentIds: [],
};

const service: ApiCaller = {
  apiKeyId: "key-2",
  kind: "service",
  userId: null,
  allAgents: false,
  agentIds: ["agent-1"],
};

describe("readBearerToken", () => {
  it("reads a bearer token, whatever the scheme's case", () => {
    expect(
      readBearerToken(new Headers({ authorization: "Bearer alk_abc" })),
    ).toBe("alk_abc");
    expect(
      readBearerToken(new Headers({ authorization: "bearer  alk_abc " })),
    ).toBe("alk_abc");
  });

  it("returns null for anything else", () => {
    expect(readBearerToken(new Headers())).toBeNull();
    expect(
      readBearerToken(new Headers({ authorization: "Basic abc" })),
    ).toBeNull();
    expect(
      readBearerToken(new Headers({ authorization: "Bearer a b" })),
    ).toBeNull();
  });
});

describe("canUseAgent", () => {
  it("lets a key with every agent call any of them", () => {
    expect(canUseAgent(personal, "agent-9")).toBe(true);
  });

  it("limits a scoped key to its list", () => {
    expect(canUseAgent(service, "agent-1")).toBe(true);
    expect(canUseAgent(service, "agent-2")).toBe(false);
  });
});

describe("limitToAgents", () => {
  it("narrows a key with every agent to the allowed ones", () => {
    const limited = limitToAgents(personal, ["agent-1", "agent-2"]);
    expect(limited.allAgents).toBe(false);
    expect(limited.agentIds).toEqual(["agent-1", "agent-2"]);
  });

  it("keeps only the allowed agents of a key with its own list", () => {
    const limited = limitToAgents(
      { ...personal, allAgents: false, agentIds: ["agent-1", "agent-3"] },
      ["agent-1", "agent-2"],
    );
    expect(limited.agentIds).toEqual(["agent-1"]);
  });
});

describe("callerSubject", () => {
  it("makes a personal key act for its owner, whatever the header says", () => {
    expect(callerSubject(personal, "someone-else")).toBe("user-1");
    expect(callerSubject(personal, null)).toBe("user-1");
  });

  it("lets a service key name the subject it acts for", () => {
    expect(callerSubject(service, "customer-123")).toBe("customer-123");
    expect(callerSubject(service, null)).toBeNull();
  });
});
