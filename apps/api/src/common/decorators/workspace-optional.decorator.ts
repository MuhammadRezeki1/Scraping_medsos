import { SetMetadata } from "@nestjs/common";

export const WORKSPACE_OPTIONAL_KEY = "workspaceOptional";
export const WorkspaceOptional = () => SetMetadata(WORKSPACE_OPTIONAL_KEY, true);
