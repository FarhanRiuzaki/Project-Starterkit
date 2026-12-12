import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { isSpacePermission } from "@starterkit/shared/permissions";
import { SPACE_ACTION } from "@starterkit/shared/spaces";

const SRC = path.join(import.meta.dir, "../../src");
type File = { file: string; src: string };

/** Accept membership and scoped capabilities, and ensure each shared action guards a route. */
export function spaceGuardViolations(files: readonly File[], keys: readonly string[] = Object.keys(SPACE_ACTION)): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  for (const { file, src } of files) {
    const source = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === "guard" && ts.isObjectLiteralExpression(node.initializer)) {
        const field = node.initializer.properties.find((p) => p.name?.getText(source) === "space");
        const value = field && ts.isPropertyAssignment(field) ? field.initializer : undefined;
        const expression = value?.getText(source) ?? "(missing)";
        const key = /^SPACE_ACTION\.(\w+)$/.exec(expression)?.[1];
        if (key && keys.includes(key)) used.add(key);
        else if (expression !== "ANY_MEMBER" && !(value && ts.isStringLiteral(value) && isSpacePermission(value.text))) {
          out.push(`${file}: invalid space guard capability ${expression}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  for (const k of keys) if (!used.has(k)) out.push(`SPACE_ACTION.${k} guards no route`);
  return out;
}

const controllers = (): File[] =>
  [...new Bun.Glob("modules/*/controller.ts").scanSync(SRC)].sort().map((file) => ({ file, src: readFileSync(path.join(SRC, file), "utf8") }));

describe("space guards read the shared capability names (screen and API can't drift)", () => {
  it("every { space } guard requires membership or a scoped capability, and every shared action guards a route", () => {
    expect(spaceGuardViolations(controllers())).toEqual([]);
  });

  it("accepts scoped catalog actions and checks the space option regardless of property order", () => {
    const scan = (options: string) => spaceGuardViolations([{ file: "controller.ts", src: `.post("/x", handler, { guard: { ${options} } })` }], []);
    expect(scan('space: "member.inspect", requireApp: "user.view"')).toEqual([]);
    expect(scan('requireApp: "user.view", space: ["checker"]')).toHaveLength(1);
    expect(scan('requireApp: "user.view", space: "user.edit"')).toHaveLength(1);
  });

  it("fixture: a literal role list, an unknown key, a spread and an unused key each fail", () => {
    const f = (src: string): File[] => [{ file: "modules/x/controller.ts", src }];
    expect(spaceGuardViolations(f(`.post("/a", h, { guard: { space: SPACE_ACTION.edit } }).get("/b", h, { guard: { space: ANY_MEMBER, or: "space.view" } })`), ["edit"])).toEqual([]);
    expect(spaceGuardViolations(f(`.post("/a", h, { guard: { space: ["maker"] } })`), [])).toEqual([
      `modules/x/controller.ts: invalid space guard capability ["maker"]`,
    ]);
    expect(spaceGuardViolations(f(`.post("/a", h, { guard: { space: SPACE_ACTION.nope } })`), [])).toHaveLength(1);
    expect(spaceGuardViolations(f(`.post("/a", h, { guard: { space: [...MAKERS, "checker"] } })`), [])).toHaveLength(1);
    expect(spaceGuardViolations(f(`.post("/a", h, { guard: { space: SPACE_ACTION.edit } })`), ["edit", "idle"])).toEqual(["SPACE_ACTION.idle guards no route"]);
  });
});

it("requires both catalog grants on every destination management route", () => {
  const source = ts.createSourceFile("controller.ts", readFileSync(path.join(SRC, "modules/reports/controller.ts"), "utf8"), ts.ScriptTarget.Latest, true);
  const guards: Record<string, Record<string, string>> = {};
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const [route, , options] = node.arguments;
      if (route && ts.isStringLiteral(route) && /\/reports\/destinations(?:\/:id)?$/.test(route.text)) {
        const guard = options && ts.isObjectLiteralExpression(options) && options.properties.find(p => p.name?.getText(source) === "guard");
        const value = guard && ts.isPropertyAssignment(guard) && guard.initializer;
        guards[node.expression.name.text] = Object.fromEntries(value && ts.isObjectLiteralExpression(value)
          ? value.properties.filter(ts.isPropertyAssignment).map(p => [p.name.getText(source), ts.isStringLiteral(p.initializer) ? p.initializer.text : "invalid"])
          : []);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  const required = { space: "report.destination_manage", requireApp: "integration.manage" };
  expect(guards).toEqual({ get: required, post: required, patch: required, delete: required });
});
