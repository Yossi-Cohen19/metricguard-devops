import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SprintPlan } from '@/components/dashboard/sprint-plan';
import type { FindingSummary } from '@/lib/api';

// Mirror the toast harness from tests/unit/findings/findings-bulk-action-bar.test.tsx so
// success/error calls land on spies. No fake timers — Task 5 is one-shot POST + toast,
// no setTimeout dance.
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: Object.assign((msg: string) => msg, {
    success: (msg: string) => toastSuccess(msg),
    error: (msg: string) => toastError(msg),
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  toastSuccess.mockReset();
  toastError.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function f(id: string, partial: Partial<FindingSummary>): FindingSummary {
  return {
    id,
    rule_id: 'MG-TEST-001',
    severity: 'high',
    message: '',
    repository: 'acme/api',
    file_path: 'src/handler.go',
    confidence: 1,
    estimated_monthly_cost: 100,
    status: 'open',
    owner: 'core',
    fingerprint: id,
    category: 'cardinality',
    created_at: '2026-01-01T00:00:00Z',
    fix_effort: 'SIMPLE',
    estimated_fix_minutes: 15,
    ...partial,
  };
}

const FINDINGS: FindingSummary[] = [
  f('a', { rule_id: 'MG-TEST-001', file_path: 'src/a.go', estimated_monthly_cost: 400, estimated_fix_minutes: 5, fix_effort: 'TRIVIAL' }),
  f('b', { rule_id: 'MG-TEST-002', file_path: 'src/b.go', estimated_monthly_cost: 800, estimated_fix_minutes: 30, fix_effort: 'SIMPLE' }),
];

describe('<SprintPlan /> — Create Jira epic wiring (Task 5)', () => {
  it('POSTs selected ids to /api/proxy/findings/jira/epic and surfaces toast.success', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ epic_key: 'MG-99', issues_created: 2 }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const user = userEvent.setup();
    render(<SprintPlan findings={FINDINGS} />);

    await user.click(
      within(screen.getByTestId('sprint-row-a')).getByRole('checkbox', { name: /add to sprint/i }),
    );
    await user.click(
      within(screen.getByTestId('sprint-row-b')).getByRole('checkbox', { name: /add to sprint/i }),
    );
    await user.click(screen.getByRole('button', { name: /create jira epic with 2 items/i }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/proxy/findings/jira/epic');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    const body = JSON.parse(init.body as string);
    expect(Array.isArray(body.finding_ids)).toBe(true);
    expect((body.finding_ids as string[]).slice().sort()).toEqual(['a', 'b']);

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('surfaces toast.error when the proxy returns non-2xx', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'jira not connected' }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const user = userEvent.setup();
    render(<SprintPlan findings={FINDINGS} />);

    await user.click(
      within(screen.getByTestId('sprint-row-a')).getByRole('checkbox', { name: /add to sprint/i }),
    );
    await user.click(screen.getByRole('button', { name: /create jira epic with 1 item/i }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('guards against double-click — only one POST flies while a request is in flight', async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((res) => {
        resolve = res;
      }),
    );
    const user = userEvent.setup();
    render(<SprintPlan findings={FINDINGS} />);

    await user.click(
      within(screen.getByTestId('sprint-row-a')).getByRole('checkbox', { name: /add to sprint/i }),
    );
    const btn = screen.getByRole('button', { name: /create jira epic with 1 item/i });
    await user.click(btn);
    // Second click while the first is still in flight — must be no-op.
    await user.click(btn);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Let the in-flight request settle so the spec teardown is clean.
    resolve(
      new Response(JSON.stringify({ epic_key: 'MG-1', issues_created: 1 }), { status: 201 }),
    );
  });

  it('prevents >100 selected line IDs from sending a WAF-sized Jira epic request body', () => {
    const manyFindings = Array.from({ length: 101 }, (_, i) =>
      f(`f-${i}`, {
        rule_id: 'MG-TEST-OVERFLOW',
        file_path: 'src/overflow.go',
        start_line: i + 1,
        estimated_monthly_cost: 10,
        estimated_fix_minutes: 1,
      }),
    );
    render(<SprintPlan findings={manyFindings} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /add to sprint/i }));
    fireEvent.click(screen.getByRole('button', { name: /create jira epic with 1 item/i }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/up to 100 line rows/i));
  });

  it('sends every line ID behind one grouped issue row', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ epic_key: 'MG-100', issues_created: 1 }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const user = userEvent.setup();
    render(
      <SprintPlan
        findings={[
          f('dd-629', { rule_id: 'MG-STAT-PY-001', repository: 'DataDog/integrations-extras.git', file_path: 'check.py', start_line: 629 }),
          f('dd-637', { rule_id: 'MG-STAT-PY-001', repository: 'DataDog/integrations-extras.git', file_path: 'check.py', start_line: 637 }),
          f('dd-645', { rule_id: 'MG-STAT-PY-001', repository: 'DataDog/integrations-extras.git', file_path: 'check.py', start_line: 645 }),
        ]}
      />,
    );

    expect(screen.getAllByRole('checkbox', { name: /add to sprint/i })).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: /add to sprint/i }));
    await user.click(screen.getByRole('button', { name: /create jira epic with 1 item/i }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect((body.finding_ids as string[]).slice().sort()).toEqual(['dd-629', 'dd-637', 'dd-645']);
  });
});
