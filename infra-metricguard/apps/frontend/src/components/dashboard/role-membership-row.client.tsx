'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { Membership } from '@/lib/settings/clerk-memberships';

interface Props {
  membership: Membership;
  callerUserId: string;
  isAdmin: boolean;
  demoMode?: boolean;
  displayIndex?: number;
}

function memberLetter(index: number): string {
  return String.fromCharCode(65 + (index % 26));
}

export function RoleMembershipRow({
  membership,
  callerUserId,
  isAdmin,
  demoMode = false,
  displayIndex = 0,
}: Props) {
  const [role, setRole] = useState(membership.role);
  const [isPending, startTransition] = useTransition();
  const isSelf = membership.userId === callerUserId;
  const isOwnAdmin = isSelf && membership.role === 'org:admin';
  const isAdminPill = role === 'org:admin';
  const alias = memberLetter(displayIndex);
  const displayName = demoMode ? (isSelf ? 'You (masked)' : `Member ${alias}`) : membership.fullName;
  const displayEmail = demoMode ? `member-${alias.toLowerCase()}@example.invalid` : membership.email;

  function handleChange(next: string) {
    const prev = role;
    setRole(next);
    startTransition(async () => {
      const res = await fetch(`/api/proxy/clerk/memberships/${membership.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: next }),
      });
      if (!res.ok) {
        setRole(prev);
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        toast.error(err.error || 'Role change failed');
      } else {
        toast.success(`Role updated to ${next === 'org:admin' ? 'Admin' : 'Viewer'}`);
      }
    });
  }

  return (
    <tr className="border-b border-border">
      <td className="px-4 py-2">
        <div className="flex items-center gap-3">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs" aria-hidden="true">
            {displayName.charAt(0).toUpperCase()}
          </span>
          <div>
            <div className="font-medium">{displayName}</div>
            <div className="text-xs text-muted-foreground">{displayEmail}</div>
          </div>
        </div>
      </td>
      <td className="px-4 py-2">
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${
            isAdminPill ? 'border-[--mg-danger] text-[--mg-danger]' : 'border-[--mg-info] text-[--mg-info]'
          }`}
        >
          {isAdminPill ? 'Admin' : 'Viewer'}
        </span>
      </td>
      <td className="px-4 py-2 text-right">
        <select
          aria-label={`Change role for ${displayName}`}
          value={role}
          disabled={!isAdmin || isPending}
          onChange={(e) => handleChange(e.target.value)}
          className="rounded-md border border-border bg-background px-2 py-1 text-xs"
        >
          <option value="org:admin">Admin</option>
          <option value="org:viewer" disabled={isOwnAdmin}>
            Viewer
          </option>
        </select>
      </td>
    </tr>
  );
}
