import { expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { api, resetData } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { spaceMembers, spaces, withSpace, spaceMemberSource } from "../../../spaces";
import { users } from "../../../users";
import { sampleMappingSource } from "../../sources";

it("authorizes current actors and only active subjects on the same roster at sample time", async () => {
  await resetData();
  api();
  const spaceId = Bun.randomUUIDv7(), other = Bun.randomUUIDv7();
  await db.insert(spaces).values([{ id: spaceId, code: "mapping", name: "Mapping" }, { id: other, code: "away", name: "Away" }]);
  const ids = Object.fromEntries((await db.select({ id: users.id, name: users.username }).from(users)).map(u => [u.name, u.id]));
  await db.insert(spaceMembers).values([
    { spaceId, userId: ids.viewer!, role: "viewer" }, { spaceId, userId: ids.admin!, role: "maker" },
    { spaceId, userId: ids.admin!, role: "checker" }, { spaceId: other, userId: ids.ldap!, role: "viewer" },
    { spaceId, userId: ids.inactive!, role: "viewer" },
  ]);
  const ref = { key: "spaces.member", version: 1 };
  const sample = (actor: string, subject: string, version = 1) => withSpace({ spaceIds: [spaceId], userId: ids[actor]! },
    tx => sampleMappingSource(tx, { spaceId, userId: ids[actor]! }, { ...ref, version }, ids[subject]!));
  const direct = (actor: string, subject: string) => withSpace({ spaceIds: [spaceId], userId: ids[actor]! },
    tx => spaceMemberSource.sample(tx, { spaceId, userId: ids[actor]! }, ids[subject]!));
  const expected = { name: "Admin User", username: "admin", active: true, roleNames: "Space checker, Space maker" };
  expect((await sample("viewer", "admin")).values).toEqual(expected);
  expect((await sample("superadmin", "admin")).values).toEqual(expected);
  for (const [actor, subject] of [["ldap", "admin"], ["superadmin", "ldap"], ["viewer", "inactive"], ["inactive", "admin"]] as const) {
    expect(await direct(actor, subject).catch((e: unknown) => e)).toMatchObject({ code: "forbidden" });
  }
  expect(await sample("viewer", "admin", 2).catch((e: unknown) => e)).toMatchObject({code: "invalid_state", message: expect.stringMatching(/version/i)});
  await db.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, ids.admin!)));
  expect(await sample("viewer", "admin").catch((e: unknown) => e)).toMatchObject({ code: "forbidden" });
  await db.update(users).set({ mustChangePassword: true }).where(eq(users.id, ids.superadmin!));
  expect(await direct("superadmin", "viewer").catch((e: unknown) => e)).toMatchObject({ code: "forbidden" });
});
