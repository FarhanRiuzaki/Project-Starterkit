import { Panel, ScrollFade } from "@starterkit/ui/ds";
import { ROLE_LABEL, SPACE_ACTION, SPACE_ROLES, type SpaceAction, type SpaceRole } from "@starterkit/shared/spaces";

type Cell = "does" | "views" | "none";
/**
 * A row's cells come from the role lists the API's space guards read (SPACE_ACTION): `does` names one, `views` is every
 * member (the read guards are SPACE_ROLES). A product that adds a space action adds its row here (role-matrix.test.ts
 * fails until every SPACE_ACTION key is a row).
 */
type RowSpec = { action: string; does?: SpaceAction; views?: true };
const has = (list: readonly SpaceRole[] | undefined, r: SpaceRole) => !!list?.includes(r);
const row = (s: RowSpec) => ({
  ...s,
  cells: SPACE_ROLES.map((r): Cell => (has(s.does && SPACE_ACTION[s.does], r) ? "does" : s.views ? "views" : "none")),
});

/**
 * What each space role may do. Read-only reference: the cells are the lists the API's space guards read
 * (SPACE_ACTION; apps/api/test/architecture/space-guards.test.ts), so the table can't disagree with the API.
 */
export const ROLE_MATRIX: readonly { group: string; rows: ReturnType<typeof row>[] }[] = [
  { group: "Space", rows: [
    row({ action: "View the space and its members", views: true }),
    row({ action: "Rename, archive and unarchive the space", does: "manageMembers" }),
    row({ action: "Add and remove members, change their roles", does: "manageMembers" }),
  ] },
];

// Tinted chip on the inset token, never opacity; "—" in fg-3 (5.35:1 on card), never fg-4.
const CHIP = "inline-flex h-5.5 items-center rounded-sm px-2 text-label text-fg";
function MatrixCell({ cell }: { cell: Cell }) {
  if (cell === "does") return <span className={`${CHIP} bg-inset`}>Does</span>;
  if (cell === "views") return <span className="text-label text-fg-2">Views</span>;
  return <><span aria-hidden="true" className="text-fg-3">—</span><span className="sr-only">Not allowed</span></>;
}

const TITLE = "What each role can do";
const TH = "h-10 border-b border-line bg-tray px-3 text-label font-normal whitespace-nowrap text-fg-2";

// The Action column sticks to the card's left edge at every width while the role columns scroll (DataTable's sticky
// first column); opaque, with a hairline. The table is border-separate like ui/table: in a collapsed table the sticky
// cell's border stays on the grid and scrolls away. Below 1280 it is 160 px and wraps; from 1280 it is 18rem.
const STICK = "sticky left-0 z-1 w-40 min-w-40 border-r border-line xl:w-72 xl:min-w-72";

/** Scrolls sideways inside its card when the card is narrower than the table (160 or 288 px + 108 px a role); the Action column stays. */
export function RoleMatrix() {
  return (
    <Panel flush className="min-w-0" title={TITLE}>
      {/* Focusable, so a keyboard can scroll it where it is wider than the card (axe scrollable-region-focusable); relative,
          so the sr-only "Not allowed" spans (absolute) stay inside it instead of widening the page. */}
      <ScrollFade tabIndex={0} role="region" aria-label={TITLE} className="relative overflow-y-hidden outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-primary">
        <table aria-label={TITLE} className="w-full min-w-148 border-separate border-spacing-0 text-body-sm xl:min-w-180">
          <thead>
            <tr>
              <th scope="col" className={`${TH} ${STICK} z-2 text-left`}>Action</th>
              {SPACE_ROLES.map((r) => <th key={r} scope="col" className={`${TH} w-27 text-center`}>{ROLE_LABEL[r]}</th>)}
            </tr>
          </thead>
          {ROLE_MATRIX.map((g) => (
            <tbody key={g.group}>
              <tr><th scope="rowgroup" className={`${STICK} h-9 border-b bg-card px-3 text-left eyebrow text-fg-3`}>{g.group}</th><td colSpan={SPACE_ROLES.length} className="border-b border-line" /></tr>
              {g.rows.map((r) => (
                <tr key={r.action}>
                  <th scope="row" className={`${STICK} h-10 border-b bg-card px-3 py-2 text-left font-normal text-fg xl:whitespace-nowrap`}>{r.action}</th>
                  {r.cells.map((c, i) => <td key={SPACE_ROLES[i]} className="h-10 border-b border-line px-2 text-center"><MatrixCell cell={c} /></td>)}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </ScrollFade>
      {/* app roles (Roles screen) add to the space roles: the API lets these permissions in on the routes named */}
      <ul className="grid list-disc gap-1 border-t border-line px-4 py-3 pl-8 text-body-sm text-fg-2">
        <li>A Superadmin holds every role in every space.</li>
        <li>Space view lists every space and its members; Space manage creates spaces and manages any space and its members.</li>
      </ul>
    </Panel>
  );
}
