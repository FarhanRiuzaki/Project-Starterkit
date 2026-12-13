import { ReportParameters, type GenerateReportBody, type ReportSpec } from "@starterkit/shared/contracts/reports";
import { reportPatterns } from "@starterkit/shared/report-spec";
import { decryptSecret, encryptSecret } from "../../kernel/crypto";
import { ApiError } from "../../kernel/errors";
import { fillReportTokens } from "./cells";
import { ReportProblem } from "./fields";

type Values = GenerateReportBody["parameters"];
type Store = "configuration" | "file";
const aad = (store: Store, space: string, id: string) => `report:${store}:${space.toLowerCase()}:${id.toLowerCase()}:parameters`;
export const sealParameters = (store: Store, space: string, id: string, values: Values) =>
  encryptSecret(JSON.stringify(values), aad(store, space, id));
export const openParameters = (store: Store, space: string, id: string, enc: string) =>
  ReportParameters.parse(JSON.parse(decryptSecret(enc, aad(store, space, id))));
export function validateParameters(spec: ReportSpec, name: string, parameters: Values) {
  try {
    for (const { path, pattern } of [{ path: "output.filename", pattern: spec.output.filename }, ...reportPatterns(spec)]) {
      fillReportTokens(pattern, { name, parameters, date: "2000-01-01" }, path);
    }
  } catch (e) {
    if (e instanceof ReportProblem) throw new ApiError("bad_request", e.message);
    throw e;
  }
}
