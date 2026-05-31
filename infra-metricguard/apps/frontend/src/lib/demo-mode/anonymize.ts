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
  const counters = { repo: 0, dir: 0, fn: 0, label: 0, var: 0 };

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

  return { scrub, scrubIdentifier, scrubRepo, scrubFile };
}
