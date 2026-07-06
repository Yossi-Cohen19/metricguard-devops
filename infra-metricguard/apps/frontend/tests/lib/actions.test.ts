import { describe, it, expect, beforeEach, vi } from 'vitest';

// Audit batch rank=52 (R934-followup infra-metricguard audit, MEDIUM).
// Cover bulkUpdateFindingsAction's 4 branches: happy path, no-license
// short-circuit, Error throw mapped to user-facing string, non-Error
// throw still mapped.

const mocks = vi.hoisted(() => ({
  getOrgLicenseKey: vi.fn(),
  bulkUpdateFindings: vi.fn(),
  BulkUpdateFindingsChunkError: class BulkUpdateFindingsChunkError extends Error {
    updated: number;
    committedIds: string[];
    failedIds: string[];
    failedChunkIndex: number;

    constructor(args: {
      updated: number;
      committedIds: string[];
      failedIds: string[];
      failedChunkIndex: number;
      message: string;
    }) {
      super(args.message);
      this.name = 'BulkUpdateFindingsChunkError';
      this.updated = args.updated;
      this.committedIds = args.committedIds;
      this.failedIds = args.failedIds;
      this.failedChunkIndex = args.failedChunkIndex;
    }
  },
}));

vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: mocks.getOrgLicenseKey,
}));

vi.mock('@/lib/api', () => ({
  bulkUpdateFindings: mocks.bulkUpdateFindings,
  BulkUpdateFindingsChunkError: mocks.BulkUpdateFindingsChunkError,
}));

beforeEach(() => {
  mocks.getOrgLicenseKey.mockReset();
  mocks.bulkUpdateFindings.mockReset();
});

describe('bulkUpdateFindingsAction', () => {
  it('returns success on happy path', async () => {
    mocks.getOrgLicenseKey.mockResolvedValueOnce('mg_credits_fake');
    mocks.bulkUpdateFindings.mockResolvedValueOnce({ updated: 3 });
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');
    const res = await bulkUpdateFindingsAction(['a', 'b', 'c'], 'suppressed');
    expect(res.success).toBe(true);
    expect(res.updated).toBe(3);
  });

  it('sends the full 229-id selection to the bulk API without truncating it', async () => {
    const ids = Array.from({ length: 229 }, (_, i) => `id-${i}`);
    mocks.getOrgLicenseKey.mockResolvedValueOnce('mg_credits_fake');
    mocks.bulkUpdateFindings.mockResolvedValueOnce({ updated: 229 });
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');

    const res = await bulkUpdateFindingsAction(ids, 'resolved');

    expect(res.success).toBe(true);
    expect(res.updated).toBe(229);
    expect(mocks.bulkUpdateFindings).toHaveBeenCalledWith('mg_credits_fake', ids, 'resolved');
  });

  it('returns no-license error when getOrgLicenseKey returns null', async () => {
    mocks.getOrgLicenseKey.mockResolvedValueOnce(null);
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');
    const res = await bulkUpdateFindingsAction(['a'], 'resolved');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/license/i);
    expect(mocks.bulkUpdateFindings).not.toHaveBeenCalled();
  });

  it('returns user-facing error when bulkUpdateFindings throws Error', async () => {
    mocks.getOrgLicenseKey.mockResolvedValueOnce('mg_credits_fake');
    mocks.bulkUpdateFindings.mockRejectedValueOnce(new Error('upstream 502'));
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');
    const res = await bulkUpdateFindingsAction(['a'], 'open');
    expect(res.success).toBe(false);
    expect(typeof res.error).toBe('string');
    // Generic user-facing string; raw upstream message must NOT leak.
    expect(res.error).not.toContain('502');
  });

  it('returns exact committed and failed IDs on chunked partial failure', async () => {
    mocks.getOrgLicenseKey.mockResolvedValueOnce('mg_credits_fake');
    mocks.bulkUpdateFindings.mockRejectedValueOnce(new mocks.BulkUpdateFindingsChunkError({
      updated: 100,
      committedIds: ['a', 'b'],
      failedIds: ['c', 'd'],
      failedChunkIndex: 1,
      message: 'partial failure',
    }));
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');
    const res = await bulkUpdateFindingsAction(['a', 'b', 'c', 'd'], 'resolved');

    expect(res.success).toBe(false);
    expect(res.updated).toBe(100);
    expect(res.committedIds).toEqual(['a', 'b']);
    expect(res.failedIds).toEqual(['c', 'd']);
    expect(res.error).toContain('2 committed');
  });

  it('returns user-facing error on non-Error throw (string)', async () => {
    mocks.getOrgLicenseKey.mockResolvedValueOnce('mg_credits_fake');
    mocks.bulkUpdateFindings.mockRejectedValueOnce('weird non-Error throw');
    const { bulkUpdateFindingsAction } = await import('@/lib/actions');
    const res = await bulkUpdateFindingsAction(['a'], 'resolved');
    expect(res.success).toBe(false);
    expect(typeof res.error).toBe('string');
  });
});
