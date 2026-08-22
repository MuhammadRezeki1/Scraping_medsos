export interface PermissionItem {
  id: string;
  name: string;
  description: string | null;
}

export interface RoleItem {
  id: string;
  name: string;
  description: string | null;
  permissions: Array<{ permission: PermissionItem }>;
  _count: { users: number; memberships: number };
}
