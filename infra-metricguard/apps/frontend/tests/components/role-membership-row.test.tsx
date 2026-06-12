import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RoleMembershipRow } from '@/components/dashboard/role-membership-row.client';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ role: 'org:viewer' }), { status: 200 }))));
});

const BASE = {
  membership: { id: 'mem_1', role: 'org:admin' as const, userId: 'u1', email: 'alice@x.com', fullName: 'Alice A', imageUrl: '' },
  callerUserId: 'u_other',
  isAdmin: true,
};

describe('<RoleMembershipRow />', () => {
  it('renders avatar fallback (initial), name, email, and role pill', () => {
    render(
      <table><tbody>
        <RoleMembershipRow {...BASE} />
      </tbody></table>,
    );
    expect(screen.getByText('Alice A')).toBeInTheDocument();
    expect(screen.getByText('alice@x.com')).toBeInTheDocument();
    // role pill (the <span>, not the <option>)
    const matches = screen.getAllByText(/Admin/i);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.some((el) => el.tagName === 'SPAN')).toBe(true);
  });

  it('masks name and email when demoMode=true', () => {
    render(
      <table><tbody>
        <RoleMembershipRow {...BASE} demoMode displayIndex={1} />
      </tbody></table>,
    );
    expect(screen.getByText('Member B')).toBeInTheDocument();
    expect(screen.getByText('member-b@example.invalid')).toBeInTheDocument();
    expect(screen.queryByText('Alice A')).toBeNull();
    expect(screen.queryByText('alice@x.com')).toBeNull();
  });

  it('role dropdown disabled when isAdmin=false', () => {
    render(
      <table><tbody>
        <RoleMembershipRow {...BASE} isAdmin={false} />
      </tbody></table>,
    );
    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('disables Demote-to-Viewer option for SELF (self-demotion guard in UI)', () => {
    render(
      <table><tbody>
        <RoleMembershipRow {...BASE} callerUserId="u1" />
      </tbody></table>,
    );
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    const viewerOption = Array.from(select.options).find((o) => o.value === 'org:viewer');
    expect(viewerOption?.disabled).toBe(true);
  });

  it('PATCHes /api/proxy/clerk/memberships/{id} on role change', async () => {
    render(
      <table><tbody>
        <RoleMembershipRow {...BASE} membership={{ ...BASE.membership, role: 'org:viewer' }} />
      </tbody></table>,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'org:admin' } });
    await waitFor(() => {
      const f = global.fetch as ReturnType<typeof vi.fn>;
      expect(f).toHaveBeenCalledWith('/api/proxy/clerk/memberships/mem_1', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ role: 'org:admin' }),
      }));
    });
  });
});
