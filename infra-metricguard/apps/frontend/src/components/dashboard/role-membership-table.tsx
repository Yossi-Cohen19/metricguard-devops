import { fetchOrgMemberships } from '@/lib/settings/clerk-memberships';
import { RoleMembershipRow } from './role-membership-row.client';

interface Props {
  orgId: string;
  callerUserId: string;
  isAdmin: boolean;
  demoMode?: boolean;
}

export async function RoleMembershipTable({ orgId, callerUserId, isAdmin, demoMode = false }: Props) {
  const members = await fetchOrgMemberships(orgId, process.env.CLERK_SECRET_KEY ?? '');
  if (members.length === 0) {
    return (
      <p className="mt-4 text-sm text-muted-foreground">
        Could not load member roster. Manage members in Clerk dashboard.
      </p>
    );
  }
  return (
    <div className="mt-4 space-y-2">
      {members.length >= 25 && (
        <p className="text-xs text-muted-foreground">
          Showing the first 25 organization members from Clerk.
        </p>
      )}
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted">
              <th className="px-4 py-2 text-left font-medium text-muted-foreground">Member</th>
              <th className="px-4 py-2 text-left font-medium text-muted-foreground">Role</th>
              <th className="px-4 py-2 text-right font-medium text-muted-foreground">Change role</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m, index) => (
              <RoleMembershipRow
                key={m.id}
                membership={m}
                callerUserId={callerUserId}
                isAdmin={isAdmin}
                demoMode={demoMode}
                displayIndex={index}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
