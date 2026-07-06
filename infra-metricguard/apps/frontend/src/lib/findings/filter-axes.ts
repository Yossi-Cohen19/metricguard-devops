import type { FindingSummary } from '@/lib/api';
import { classifierSignalKey } from '@/lib/findings/trace-labels';
import { WAF_QUERY_STRING_SAFE_MAX_BYTES, queryStringByteLength } from '@/lib/waf-envelope';

export interface FilterAxis {
  key: keyof ActiveFilters;
  label: string;
  /** When true the axis is a boolean toggle, not a multi-select set. */
  boolean?: boolean;
}

export const FILTER_AXES: FilterAxis[] = [
  { key: 'severity',   label: 'Severity' },
  { key: 'classification', label: 'Classification' },
  { key: 'repository', label: 'Repository' },
  { key: 'owner',      label: 'Owner' },
  { key: 'fix_effort', label: 'Fix effort' },
  { key: 'status',     label: 'Status' },
  { key: 'has_ssa',    label: 'Has SSA trace', boolean: true },
  { key: 'archetype',  label: 'Archetype' },
];

export interface ActiveFilters {
  severity: string[];
  classification: string[];
  repository: string[];
  owner: string[];
  fix_effort: string[];
  status: string[];
  has_ssa: boolean;
  archetype: string[];
  finding_ids: string[];
}

export function emptyFilters(): ActiveFilters {
  return {
    severity: [],
    classification: [],
    repository: [],
    owner: [],
    fix_effort: [],
    status: [],
    has_ssa: false,
    archetype: [],
    finding_ids: [],
  };
}

export function parseFilters(sp: URLSearchParams): ActiveFilters {
  const af = emptyFilters();
  af.severity   = sp.getAll('severity');
  af.classification = sp.getAll('classification');
  af.repository = sp.getAll('repository');
  af.owner      = sp.getAll('owner');
  af.fix_effort = sp.getAll('fix_effort');
  af.status     = sp.getAll('status');
  af.archetype  = sp.getAll('archetype');
  af.finding_ids = sp.getAll('finding_ids').flatMap((value) =>
    value.split(',').map((id) => id.trim()).filter(Boolean),
  );
  af.has_ssa    = sp.get('has_ssa') === '1';
  // Spec §4.2(c): legacy single-value severity + suppressed keys must stay readable.
  if (af.severity.length === 0) {
    const legacy = sp.get('severity');
    if (legacy && legacy !== 'all') af.severity = [legacy];
  }
  return af;
}

export function serializeFilters(af: ActiveFilters): string {
  const sp = new URLSearchParams();
  for (const v of af.severity)   sp.append('severity', v);
  for (const v of af.classification) sp.append('classification', v);
  for (const v of af.repository) sp.append('repository', v);
  for (const v of af.owner)      sp.append('owner', v);
  for (const v of af.fix_effort) sp.append('fix_effort', v);
  for (const v of af.status)     sp.append('status', v);
  for (const v of af.archetype)  sp.append('archetype', v);
  if (af.finding_ids.length > 0) {
    sp.set('finding_ids', af.finding_ids.join(','));
    if (queryStringByteLength(sp) > WAF_QUERY_STRING_SAFE_MAX_BYTES) {
      sp.delete('finding_ids');
    }
  }
  if (af.has_ssa) sp.set('has_ssa', '1');
  return sp.toString();
}

function inSet(set: string[], v: string | undefined): boolean {
  if (set.length === 0) return true;
  if (!v) return false;
  return set.includes(v);
}

export function applyFilters(data: FindingSummary[], af: ActiveFilters): FindingSummary[] {
  return data.filter((f) => {
    if (!inSet(af.severity, f.severity)) return false;
    if (!inSet(af.classification, classifierSignalKey(f.classification))) return false;
    if (!inSet(af.repository, f.repository)) return false;
    if (!inSet(af.owner, f.owner)) return false;
    if (!inSet(af.fix_effort, f.fix_effort)) return false;
    if (!inSet(af.status, f.status)) return false;
    if (!inSet(af.archetype, f.cardinality_archetype)) return false;
    if (!inSet(af.finding_ids, f.id)) return false;
    if (af.has_ssa) {
      if (classifierSignalKey(f.classification) !== 'TRUE_DANGER') return false;
      if (!f.ssa_sink) return false;
    }
    return true;
  });
}
