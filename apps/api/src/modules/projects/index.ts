// Public API of the projects module: its routes, its table and its approval triggers (the approvals reference consumer); updateProject for the approval demo seed.
import { projectsController as createProjectsController } from "./controller";
import { projectsDataset } from "./report-dataset";

export const projectsController = Object.assign(createProjectsController, { reportDatasets: [projectsDataset] });
export { projects } from "./schema";
export { projectTriggers, updateProject } from "./service";
