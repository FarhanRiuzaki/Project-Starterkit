import { SPACE_ROLES, type SpaceRole } from "@starterkit/shared/spaces";

export const isSpaceRole = (x: unknown): x is SpaceRole => (SPACE_ROLES as readonly unknown[]).includes(x);
