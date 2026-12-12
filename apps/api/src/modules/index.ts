import { Elysia } from "elysia";
import { approvalsController, registerTriggers, workflowNotifications } from "./approvals";
import { auditController } from "./audit";
import { authController } from "./auth";
import { dashboardController } from "./dashboard";
import { healthController, type Pingable } from "./health";
import { integrationsController, registerMappingCallVisibility } from "./integrations";
import { mappingNotifications, mappingsController, registerMappingSources, visibleMappingCall } from "./mappings";
import { meController } from "./me";
import { notificationsController, registerNotifications } from "./notifications";
import { oauthController } from "./oauth";
import { projectsController, projectTriggers } from "./projects";
import { rbacController } from "./rbac";
import { registerReportDatasets, reportNotifications, reportsController } from "./reports";
import { spaceMemberSource, spaceMembersDataset, spacesController } from "./spaces";
import { usersController } from "./users";

/** What tests may swap in when they build the app. */
export type AppDeps = { db?: Pingable };

/** Keep the API and standalone worker on the same trigger and notification definitions. */
export function registerModuleDefinitions() {
  registerMappingCallVisibility(visibleMappingCall);
  registerMappingSources([spaceMemberSource]);
  registerReportDatasets([spaceMembersDataset]);
  registerTriggers(projectTriggers());
  registerNotifications([...workflowNotifications(), ...reportNotifications,...mappingNotifications]);
}

/**
 * The module registry: every module's controller, mounted in this order. A new module = its folder + one line here.
 * Each app gets its own controller instances. rbac comes before users: it owns GET /v1/users/roles, which users'
 * /v1/users/:id must not take. A module whose changes may need approval registers its triggers here (DEC-052).
 */
export const modules = (deps: AppDeps = {}) => {
  registerModuleDefinitions();
  return new Elysia()
    .use(healthController(deps.db))
    .use(authController())
    .use(oauthController())
    .use(meController())
    .use(notificationsController())
    .use(rbacController())
    .use(usersController())
    .use(auditController())
    .use(dashboardController())
    .use(projectsController())
    .use(spacesController())
    .use(reportsController())
    .use(mappingsController())
    .use(approvalsController())
    .use(integrationsController());
};
