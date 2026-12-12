import { Environment, type ASTNode } from "@marcbachmann/cel-js";
import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import { REPORT_LIMITS as L } from "@starterkit/shared/reports";
import { fieldValue, type Values } from "./fields";

type Budget = { remaining: number };
type Scalar = "text" | "number" | "boolean" | "null";
type Formula = { ok: false; error: string } | {
  ok: true; refs: readonly string[]; type: Scalar; run(values: Values, budget: Budget): DataValue;
};
const celTypes = { number: "double", text: "string", date: "string", boolean: "bool" } as const;
const results = new Map<string, Scalar>([["int", "number"], ["double", "number"], ["string", "text"], ["bool", "boolean"], ["null", "null"]]);
const functions = new Set(["size", "string", "double", "int"]);
const limits = { maxAstNodes: L.expressionNodes, maxDepth: L.expressionDepth, maxCallArguments: 1 };
const invalid = (): never => { throw new Error("Use scalar CEL operators, supported functions and static row.field references."); };

/** The native type checker and evaluator only see a validated scalar AST and the fields it actually uses. */
export function compileFormula(expression: string, fields: readonly DataField[]): Formula {
  if (!expression.trim() || expression.length > L.expressionLength) return { ok: false, error: "Enter a formula of 1 to 2,000 characters." };
  const catalog = new Map(fields.map(f => [f.key, f]));
  const uses = new Map<DataField, number>();
  let nodes = 0, stringPasses = 1, literalChars = 0;
  let checks = 0;
  const checked = (expr: string) => { checks++; return `reportChecked(${expr})`; };
  function inspect(n: ASTNode, depth: number, conversionPasses = 0, minimumMagnitude = false): string {
    if (++nodes > L.expressionNodes || depth > L.expressionDepth) throw new Error("Reduce the formula to 200 nodes and 20 levels.");
    stringPasses = Math.max(stringPasses, depth + conversionPasses);
    const child = (arg: ASTNode) => inspect(arg, depth + 1, conversionPasses);
    switch (n.op) {
      case "value":
        if (n.args !== null && !["string", "number", "bigint", "boolean"].includes(typeof n.args)) invalid();
        if ((typeof n.args === "number" && !Number.isFinite(n.args)) ||
            (typeof n.args === "bigint" && BigInt.asIntN(64, n.args) !== n.args && !(minimumMagnitude && n.args === 9223372036854775808n))) throw new Error("Use a finite double or a signed 64-bit integer.");
        if (typeof n.args === "string") literalChars += n.args.length;
        return n.input.slice(n.range.start, n.range.end);
      case ".": {
        const [root, key] = n.args;
        if (root.op !== "id" || root.args !== "row") invalid();
        if (++nodes > L.expressionNodes || depth + 1 > L.expressionDepth) throw new Error("Reduce the formula size or depth.");
        const f = catalog.get(key);
        if (!f) throw new Error("Choose a field from the available dataset.");
        uses.set(f, (uses.get(f) ?? 0) + 1);
        return `row.${key}`;
      }
      case "call": {
        const [name, args] = n.args;
        if (!functions.has(name) || args.length !== 1) invalid();
        if (name === "string") literalChars += 32;
        // The native numeric converters may trim, normalize and parse a string in separate passes.
        const extra = name === "int" || name === "double" ? 3 : 0;
        const arg = inspect(args[0]!, depth + 1, conversionPasses + extra);
        const expr = `${name}(${arg})`;
        return name === "size" ? expr : checked(expr);
      }
      case "!_": return `(!${child(n.args)})`;
      case "-_": return checked(`(-${inspect(n.args, depth + 1, conversionPasses, n.args.op === "value")})`);
      case "?:": return `(${child(n.args[0])} ? ${child(n.args[1])} : ${child(n.args[2])})`;
      case "&&": case "||": case "==": case "!=": case "<": case ">": case "<=": case ">=":
      case "+": case "-": case "*": case "/": case "%": {
        const expr = `(${child(n.args[0])} ${n.op} ${child(n.args[1])})`;
        return ["+", "-", "*", "/", "%"].includes(n.op) ? checked(expr) : expr;
      }
      default: return invalid();
    }
  }

  let guarded: string;
  try {
    // Rebuild exclusively from validated nodes. Guard intermediate arithmetic before a comparison can consume infinity.
    guarded = inspect(new Environment({ limits }).parse(expression).ast, 1);
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.constructor === Error ? e.message : "Check CEL syntax and the formula size limits." };
  }
  const refs = [...uses.keys()];
  const schema = Object.fromEntries(refs.map(f => [f.key, celTypes[f.type]]));
  try {
    // Only trusted, compiler-inserted checks and grouping need extra parser capacity on this second pass.
    const env = new Environment({ limits: { ...limits, maxAstNodes: L.expressionNodes * 2, maxDepth: L.expressionDepth * 4 } })
      .registerVariable("row", { schema })
      .registerFunction("reportChecked(double): double", (v: number) => {
        if (!Number.isFinite(v)) throw new Error("The arithmetic result must be finite.");
        return v;
      })
      .registerFunction("reportChecked(int): int", (v: bigint) => {
        if (BigInt.asIntN(64, v) !== v) throw new Error("The integer result is out of range.");
        return v;
      })
      .registerFunction("reportChecked(string): string", (v: string) => {
        if (v.length > L.resultLength) throw new Error("The text result is too long.");
        return v;
      });
    const executable = env.parse(guarded);
    const check = executable.check();
    const type = check.type && results.get(check.type);
    if (!check.valid || !type) return { ok: false, error: "Check operand types. Numeric fields use CEL doubles (for example 2.0)." };
    return { ok: true, refs: refs.map(f => f.key), type, run(values, budget) {
      const row: Record<string, DataValue> = Object.create(null);
      let chars = literalChars, missing = false;
      for (const [f, count] of uses) {
        // Debit the original string before numeric/date normalization can erase its cost.
        const raw = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
        if (typeof raw === "string" && (f.type === "number" || f.type === "date")) {
          budget.remaining -= raw.length * (f.type === "number" ? 4 : 6);
          if (budget.remaining < 0) throw new Error("The formulas exceed the 10,000-step row budget.");
        }
        const v = fieldValue(f, values, "formula");
        row[f.key] = v;
        if (v === null) missing = true;
        if (typeof v === "string") chars += v.length * count;
      }
      // Conservative upper bound for traversals/copies of all string operands at every parent in this scalar tree.
      budget.remaining -= nodes + checks + chars * stringPasses;
      if (budget.remaining < 0) throw new Error("The formulas exceed the 10,000-step row budget.");
      if (missing) return null;
      let value: unknown;
      try { value = executable({ row }); } catch { throw new Error("The formula could not evaluate this record."); }
      if (typeof value === "bigint" && Number.isSafeInteger(Number(value))) return Number(value);
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.length <= L.resultLength) return value;
      if (value === null || typeof value === "boolean") return value;
      throw new Error("The formula result must be finite, safely representable and within 10,000 characters.");
    } };
  } catch { return { ok: false, error: "Check the formula's field types and operators." }; }
}
