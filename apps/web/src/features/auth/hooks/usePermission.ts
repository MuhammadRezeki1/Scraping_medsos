import { useAuth } from "./useAuth";
import { permissionService, ModuleName, AccessLevel } from "../services/permission.service";

export function usePermission() {
  const { role, user, isAuthenticated } = useAuth();

  const can = (action: string): boolean => {
    if (!isAuthenticated || !role) return false;
    return permissionService.hasEffectivePermission(role, user?.permissions, action);
  };

  const canAccessModule = (module: ModuleName): boolean => {
    if (!isAuthenticated || !role) return false;
    return permissionService.canAccessModule(role, module, user?.permissions);
  };

  const getModuleAccess = (module: ModuleName) => {
    return permissionService.getModulePermission(role, module);
  };

  const getAccessLevel = (module: ModuleName): AccessLevel => {
    return getModuleAccess(module).accessLevel;
  };

  return {
    can,
    canAccessModule,
    getModuleAccess,
    getAccessLevel,
    role,
    user,
  };
}
