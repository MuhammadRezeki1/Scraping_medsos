export const ACTIVE_USER_ROLES = ["Administrator", "Analyst"] as const;

export type ActiveUserRole = (typeof ACTIVE_USER_ROLES)[number];
