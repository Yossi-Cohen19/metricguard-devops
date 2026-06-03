export interface Membership {
  id: string;
  role: 'org:admin' | 'org:viewer' | string;
  userId: string;
  email: string;
  fullName: string;
  imageUrl: string;
}

export async function fetchOrgMemberships(orgId: string, clerkSecret: string): Promise<Membership[]> {
  if (!clerkSecret) return [];
  try {
    const res = await fetch(
      `https://api.clerk.com/v1/organizations/${orgId}/memberships?limit=25`,
      { headers: { Authorization: `Bearer ${clerkSecret}` }, cache: 'no-store' },
    );
    if (!res.ok) {
      // rank=54: emit a structured failure breadcrumb so a Clerk outage
      // is visible in stderr instead of silently returning an empty
      // membership list (which the dashboard renders as "0 members").
      // eslint-disable-next-line no-console
      console.error('clerk_memberships_fetch_failed', { orgId, status: res.status });
      return [];
    }
    const json = (await res.json()) as {
      data: Array<{
        id: string;
        role: string;
        public_user_data: {
          user_id: string;
          identifier: string;
          first_name?: string | null;
          last_name?: string | null;
          image_url?: string;
        };
      }>;
    };
    return json.data.map((m) => ({
      id: m.id,
      role: m.role,
      userId: m.public_user_data.user_id,
      email: m.public_user_data.identifier,
      fullName: [m.public_user_data.first_name, m.public_user_data.last_name].filter(Boolean).join(' ') || m.public_user_data.identifier,
      imageUrl: m.public_user_data.image_url ?? '',
    }));
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('clerk_memberships_fetch_threw', { orgId, message: (e as Error)?.message });
    return [];
  }
}
