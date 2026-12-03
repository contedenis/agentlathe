"use client";

import type { UserRole } from "@agentlathe/db/constants";
import { createContext, type ReactNode, useContext } from "react";

const CurrentRoleContext = createContext<UserRole>("admin");

export function CurrentRoleProvider({
  userRole,
  children,
}: {
  userRole: UserRole;
  children: ReactNode;
}) {
  return (
    <CurrentRoleContext.Provider value={userRole}>
      {children}
    </CurrentRoleContext.Provider>
  );
}

export function useCurrentRole(): UserRole {
  return useContext(CurrentRoleContext);
}
