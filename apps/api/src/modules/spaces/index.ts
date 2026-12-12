// Public API of the spaces module: its routes, its tables, the space-scoped transaction and a user's roles in a space.
export type { SpaceRole } from "@starterkit/shared/spaces";
export { spaceMemberSource } from "./mapping-source";
export { spaceMembersDataset } from "./report-dataset";
export { spacesController } from "./controller";
export { fullSpaceAccess, spaceAccessById, spaceAccessOf, type SpaceAccess } from "./access";
export { isSpaceRole } from "./rules";
export { spaceMembers, spaces } from "./schema";
export { isSpaceArchived, memberships, spaceExists, spaceRolesOf, withSpace } from "./service";
export { assertManagersRemain, spaceRoleOptions } from "./delegation";
