// Run one fetched queue attempt in a child process so a test can kill the actual transport owner after its fence.
import { registerModuleDefinitions } from "../../src/modules";
import { workerDb } from "../../src/kernel/worker-db";
import { mappingHandlers } from "../../src/modules/mappings";
import { QUEUES } from "../../src/kernel/jobs";

registerModuleDefinitions();
const job = JSON.parse(process.argv[2]!) as { id: string; data: unknown };
await mappingHandlers(workerDb)[QUEUES.mappingExecute](job);
