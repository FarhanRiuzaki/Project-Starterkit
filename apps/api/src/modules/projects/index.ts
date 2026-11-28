// Public API of the projects module: its routes, its table and its approval triggers (the approvals reference consumer); updateProject for the approval demo seed.
export { projectsController } from "./controller";
export { projects } from "./schema";
export { projectTriggers, updateProject } from "./service";
