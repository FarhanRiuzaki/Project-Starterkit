// Validate the dedicated database before the test preload initializes and migrates it.
const cases = { "xlsx-10k": [10_000, 12], "xlsx-100k": [100_000, 12], widest: [500, 100], pdf: [5000, 2] } as const;
export const name = process.argv[2] as keyof typeof cases;
const raw = process.env.TEST_DATABASE_URL;
if (!Object.hasOwn(cases, name) || !raw || !new URL(raw).pathname.endsWith("_report_profile_test"))
  throw Error("Choose a profile and a dedicated *_report_profile_test database.");
export const databaseUrl = raw;
export const [total, columns] = cases[name];
