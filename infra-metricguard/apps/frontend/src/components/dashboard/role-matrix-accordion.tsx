// Spec 2 §8 — RoleMatrixAccordion.
// The static 2-row RBAC matrix lives here as a demoted footer below the live
// RoleMembershipTable. Implemented with native <details>/<summary> to avoid
// pulling in @radix-ui/react-accordion just for this single collapsed pane —
// no shadcn primitive existed in the repo and the spec calls this surface a
// leaf, so a minimal native disclosure keeps the bundle weight at zero JS.

export function RoleMatrixAccordion() {
  return (
    <details className="group mt-4 rounded-lg border border-border bg-background">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        <span>What can each role do?</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-muted-foreground transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </summary>
      <div className="border-t border-border p-4">
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted">
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Role</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">View Scans</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Manage Licenses</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Settings</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <td className="px-4 py-2 font-medium">Admin</td>
                <td className="px-4 py-2 text-[--mg-ok]">Yes</td>
                <td className="px-4 py-2 text-[--mg-ok]">Yes</td>
                <td className="px-4 py-2 text-[--mg-ok]">Yes</td>
              </tr>
              <tr>
                <td className="px-4 py-2 font-medium">Viewer</td>
                <td className="px-4 py-2 text-[--mg-ok]">Yes</td>
                <td className="px-4 py-2 text-[--mg-danger]">No</td>
                <td className="px-4 py-2 text-[--mg-danger]">No</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}
