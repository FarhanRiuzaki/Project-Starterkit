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
import { spaceMemberSource, spacesController } from "./spaces";
import { usersController } from "./users";

/** What tests may swap in when they build the app. */
export type AppDeps = { db?: Pingable };

// Route order matters: /users/roles belongs to RBAC and precedes /users/:id.
const installed = [
  healthController, authController, oauthController, meController, notificationsController,
  rbacController, usersController, auditController, dashboardController, projectsController,
  spacesController, reportsController, mappingsController, approvalsController, integrationsController,
];

/** Discover reporting providers from the same modules mounted by the API, including in a standalone worker. */
export function registerModuleDefinitions() {
  registerMappingCallVisibility(visibleMappingCall);
  registerMappingSources([spaceMemberSource]);
  for (const controller of installed) {
    if ("reportDatasets" in controller) registerReportDatasets(controller.reportDatasets);
  }
  registerTriggers(projectTriggers());
  registerNotifications([...workflowNotifications(), ...reportNotifications,...mappingNotifications]);
}

export const modules = (deps: AppDeps = {}) => {
  registerModuleDefinitions();
  const app = new Elysia();
  for (const controller of installed) app.use(controller(deps.db));
  return app;
};
