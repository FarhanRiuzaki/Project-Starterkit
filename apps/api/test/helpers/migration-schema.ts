import { SQL } from "bun";

export async function migrationSchema() {
  const url = process.env.DATABASE_URL!;
  const schema = `mig_${Bun.randomUUIDv7().replaceAll("-", "")}`;
  const admin = new SQL(url, { max: 1 });
  await admin.unsafe(`create schema ${schema}`);
  const db = new SQL(url, { max: 4, connection: { search_path: `${schema}, public` } });
  return {
    db,
    schema,
    async close() {
      await db.close();
      try {
        await admin.unsafe(`drop schema ${schema} cascade`);
      } finally {
        await admin.close();
      }
    },
  };
}
