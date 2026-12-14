import { useUser, useAuth as useClerkAuth } from "@clerk/react";
import { createContext, useContext } from "react";
import type { UserRole } from "@workspace/api-client-react";

export const RoleContext = createContext<UserRole | undefined>(undefined);

export function useCurrentUser() {
  const { user, isLoaded, isSignedIn } = useUser();
  const { getToken } = useClerkAuth();

  const roleData = useContext(RoleContext);

  return {
    clerkUser: user,
    isLoaded,
    isSignedIn,
    role: roleData?.role,
    companyId: roleData?.companyId,
    companyName: roleData?.companyName,
    userId: roleData?.userId,
    isSuperAdmin: roleData?.role === "super_admin",
    isCompanyAdmin: roleData?.role === "company_admin",
    isCompanyUser: roleData?.role === "company_user",
    getToken,
  };
}
