// Run route reads on the populated scratch schema, using one connection so SET ROLE/search_path cover every request.
import { strict as assert } from "node:assert";
import { sql } from "drizzle-orm";
import { call } from "./app";
import { db, client } from "../../src/kernel/db";
import { createSession } from "../../src/modules/auth";
const [schema, user, ...ids] = process.argv.slice(2);
if (!/^mig_[a-f0-9]+$/.test(schema!)) throw Error("Scratch schema required");
await db.execute(sql.raw(`set search_path to ${schema}, public`));
const session = await db.transaction((tx) =>
  createSession(tx, {
    userId: user!,
    method: "password",
    client: { ip: "unknown", ua: "upgrade" },
  }),
);
await db.execute(sql`set role app_probe`);
const get = async (path: string) => {
  const r = await call("GET", path, { token: session.token });
  assert.equal(r.status, 200, path);
  return r.json();
};
const page = await get("/v1/integrations/calls") as { total: number; items: { id: string }[] };
assert.equal(page.total, 2);
assert.deepEqual(
  page.items.map((r: { id: string }) => r.id).sort(),
  ids.sort(),
);
const facets = await get("/v1/integrations/calls/facets");
assert.ok(JSON.stringify(facets).includes("ok"));
for (const id of ids) {
  const detail = await get("/v1/integrations/calls/" + id);
  assert.ok(JSON.stringify(detail).includes("••••"));
  const reveal = await call(
    "POST",
    "/v1/integrations/calls/" + id + "/reveal",
    { token: session.token },
  );
  assert.equal(reveal.status, 200);
  assert.ok(JSON.stringify(await reveal.json()).includes("synthetic"));
}
await client.close();
console.log("legacy list/facets/detail/full reveal preserved under app role");
