// Pure anonymizer for Demo Mode (Spec §5.7).
// Called from BOTH RSC dashboard renders AND server route handlers
// (/api/og/*, /api/canva/share). Identical mapping across all surfaces.

export interface AnonymizableFinding {
  repo: string;
  file: string;
  line: number;
  identifier: string;
  costPerMonth: number;
  ruleId: string;
}

export interface Anonymizer {
  scrub(f: AnonymizableFinding): AnonymizableFinding;
  scrubIdentifier(id: string): string;
  scrubRepo(repo: string): string;
  scrubFile(file: string): string;
  scrubBranch(branch: string): string;
  scrubLedgerReference(ref: string): string;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
function toServiceLetter(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = LETTERS[r] + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

function classifyIdentifier(id: string): 'fn' | 'label' | 'var' {
  if (/^[A-Z][a-zA-Z0-9]*$/.test(id)) return 'fn';      // PascalCase
  if (/^[A-Z][A-Z0-9_]*$/.test(id)) return 'label';     // SCREAMING_SNAKE
  return 'var';
}

export function createAnonymizer(): Anonymizer {
  const repoMap = new Map<string, string>();
  const dirMap = new Map<string, string>();
  const idMap = new Map<string, string>();
  const branchMap = new Map<string, string>();
  const refMap = new Map<string, string>();
  const counters = { repo: 0, dir: 0, fn: 0, label: 0, var: 0, branch: 0, coupon: 0, reservation: 0 };

  function scrubRepo(repo: string): string {
    const hit = repoMap.get(repo);
    if (hit) return hit;
    counters.repo += 1;
    const out = `repo-${counters.repo}`;
    repoMap.set(repo, out);
    return out;
  }

  function scrubFile(file: string): string {
    const parts = file.split('/');
    if (parts.length === 0) return file;
    const top = parts[0];
    let topAnon = dirMap.get(top);
    if (!topAnon) {
      counters.dir += 1;
      topAnon = `service-${toServiceLetter(counters.dir)}`;
      dirMap.set(top, topAnon);
    }
    const leaf = parts[parts.length - 1];
    const dotIdx = leaf.lastIndexOf('.');
    const ext = dotIdx >= 0 ? leaf.slice(dotIdx) : '';
    const leafBase = ext ? `handler${ext}` : 'handler';
    const mid = parts.slice(1, -1).map((seg) => {
      let m = dirMap.get(seg);
      if (!m) {
        m = seg; // mid segments stay readable per spec (only top-level + leaf scrubbed)
        dirMap.set(seg, m);
      }
      return m;
    });
    return [topAnon, ...mid, leafBase].join('/');
  }

  function scrubIdentifier(id: string): string {
    const hit = idMap.get(id);
    if (hit) return hit;
    const kind = classifyIdentifier(id);
    counters[kind] += 1;
    const suffix = toServiceLetter(counters[kind]);
    const out = `${kind}_${suffix}`;
    idMap.set(id, out);
    return out;
  }

  function scrub(f: AnonymizableFinding): AnonymizableFinding {
    return {
      repo: scrubRepo(f.repo),
      file: scrubFile(f.file),
      line: f.line,
      identifier: scrubIdentifier(f.identifier),
      costPerMonth: f.costPerMonth,
      ruleId: f.ruleId,
    };
  }

  function scrubBranch(branch: string): string {
    const hit = branchMap.get(branch);
    if (hit) return hit;
    counters.branch += 1;
    const out = `branch-${counters.branch}`;
    branchMap.set(branch, out);
    return out;
  }

  function scrubLedgerReference(ref: string): string {
    if (!ref || ref.length < 2) return ref;
    const hit = refMap.get(ref);
    if (hit) return hit;
    let out: string;
    const stripeMatch = ref.match(/^(cs_(?:live|test))_([a-zA-Z0-9]+)$/);
    if (stripeMatch) {
      const tail = stripeMatch[2].slice(-4).toLowerCase();
      out = `${stripeMatch[1]}_****${tail}`;
    } else if (/^resv_[0-9a-f-]{8,}$/i.test(ref)) {
      counters.reservation += 1;
      out = `reservation-${counters.reservation}`;
    } else if (/^[A-Z][A-Z0-9_-]{2,}$/.test(ref)) {
      counters.coupon += 1;
      out = `coupon-${counters.coupon}`;
    } else {
      out = ref; // unknown short shape — pass through (e.g. "—")
    }
    refMap.set(ref, out);
    return out;
  }

  return { scrub, scrubIdentifier, scrubRepo, scrubFile, scrubBranch, scrubLedgerReference };
}

// --- YAML policy text anonymization (Spec 2 §6.2(d)) ---
//
// Pure function: same input always → same output. Idempotent: anonymize(anonymize(x)) === anonymize(x)
// because the deterministic numbering scheme produces the same alias for the same handle every time.
// Governance-legible: rule keys (fail_on, max_cost_per_pr_usd, scope), numeric thresholds, and YAML
// structure are preserved verbatim — only identifying handles are replaced.

const HANDLE_REGEX = /@[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9_-]*/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function anonymizeYamlPolicy(yaml: string): string {
  // Pass 1: GitHub-style team handles (@org/team) → @org-A/team-N (deterministic by first-seen order).
  const handleSeen: Map<string, string> = new Map();
  let teamCounter = 0;
  let out = yaml.replace(HANDLE_REGEX, (match) => {
    if (handleSeen.has(match)) return handleSeen.get(match)!;
    teamCounter += 1;
    const alias = `@org-A/team-${teamCounter}`;
    handleSeen.set(match, alias);
    // Also pin the alias so anonymize(anonymize(x)) leaves it alone — alias matches HANDLE_REGEX itself.
    handleSeen.set(alias, alias);
    return alias;
  });
  // Pass 2: bare emails → redacted@example.com (skip already-redacted matches).
  out = out.replace(EMAIL_REGEX, (match) => (match === 'redacted@example.com' ? match : 'redacted@example.com'));
  return out;
}
