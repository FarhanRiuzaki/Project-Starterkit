// Public API of the spaces module: its routes, its tables, the space-scoped transaction and a user's roles in a space.
export type { SpaceRole } from "@starterkit/shared/spaces";
export { spaceMemberSource } from "./mapping-source";
import { spacesController as createSpacesController } from "./controller";
import { spaceMembersDataset } from "./report-dataset";

export { canReadSpaceReports } from "./report-dataset";
export { spaceMembersDataset };
export const spacesController = Object.assign(createSpacesController, { reportDatasets: [spaceMembersDataset] });
export { fullSpaceAccess, spaceAccessById, spaceAccessOf, type SpaceAccess } from "./access";
export { isSpaceRole } from "./rules";
export { spaceMembers, spaces } from "./schema";
export { isSpaceArchived, memberships, spaceExists, spaceRolesOf, withSpace } from "./service";
export { assertManagersRemain, spaceRoleOptions } from "./delegation";
