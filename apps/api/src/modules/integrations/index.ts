// Public API of the integrations module (DEC-053): its routes; callOperation, the one way another module calls a
// connector's live operation (the call log records its origin); the call log's janitor purge and shutdown wait.
export { integrationsController } from "./controller";
export { type CallOrigin, callsLogged, purgeCalls, visibleOperationCallId } from "./call-log";
export { connectorCalls, connectorCircuits, connectorExternalIds, connectors, connectorSecrets, connectorTokens, connectorVersions } from "./schema";
export { type CallResult, callOperation } from "./service";

export { boundOperationMetadata, callBoundOperation, operationSchemaHash, type BoundCommand } from "./space-bindings";
export { connectorSpaceBindings } from "./schema";
export { registerMappingCallVisibility, type MappingOrigin } from "./call-scope";
