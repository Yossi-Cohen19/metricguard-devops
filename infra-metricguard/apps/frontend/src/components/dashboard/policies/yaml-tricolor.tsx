// Plan 4 Phase 3 Task 9.5 — CSS-only tri-color YAML colorizer. ~120 LOC,
// zero deps. Reserved for the empty-state starter policy where shiki's
// bundle cost (~40 KB gzipped) would blow Spec §6.2's +3 KB /policies
// budget. The opted-in PolicySourcePanel still uses shiki; this is a
// Bold-Editorial concession only for the cold first-paint teaching block.
//
// Token surface (intentionally narrow):
//   - comment : a `#` to end-of-line, or a trailing ` # comment` after a value
//   - key     : the YAML key before the colon (e.g. `fail_on`)
//   - value   : the literal after the colon and optional whitespace
//   - plain   : everything else (indent, separators, etc.)
//
// Each token is wrapped in `<span data-token="..." class="...">`; CSS class
// names map to MetricGuard's existing color tokens via Tailwind's arbitrary
// value escape (`text-[var(--mg-info)]`). The data-token attribute is the
// stable contract for vitest assertions + an audit grep target.
import * as React from 'react';

type Token = { kind: 'comment' | 'key' | 'value' | 'plain'; text: string };

function tokenizeLine(line: string): Token[] {
  // Whole-line comment (with optional leading whitespace).
  const commentOnly = /^(\s*)(#.*)$/.exec(line);
  if (commentOnly) {
    return [
      { kind: 'plain', text: commentOnly[1]! },
      { kind: 'comment', text: commentOnly[2]! },
    ];
  }
  // key: value  (with optional trailing # comment).
  const kv = /^(\s*)([A-Za-z_][\w.\-]*)(\s*:\s*)(.*)$/.exec(line);
  if (kv) {
    const [, indent, key, sep, rest] = kv;
    const trailing = /^(.*?)(\s+#.*)$/.exec(rest!);
    const valueText = trailing ? trailing[1]! : rest!;
    const commentText = trailing ? trailing[2]! : '';
    const tokens: Token[] = [
      { kind: 'plain', text: indent! },
      { kind: 'key', text: key! },
      { kind: 'plain', text: sep! },
    ];
    if (valueText.length > 0) tokens.push({ kind: 'value', text: valueText });
    if (commentText.length > 0) tokens.push({ kind: 'comment', text: commentText });
    return tokens;
  }
  return [{ kind: 'plain', text: line }];
}

const CLASS: Record<Token['kind'], string> = {
  comment: 'text-muted-foreground italic',
  key: 'text-[hsl(var(--mg-info))] font-medium',
  value: 'text-[hsl(var(--mg-ok))]',
  plain: '',
};

export interface YamlTriColorProps {
  source: string;
  className?: string;
  /**
   * Optional override for the rendered <pre> data-testid. The empty-state
   * card passes `data-testid="policy-starter-yaml"` so existing legacy
   * tests that query that id continue to find the rendered YAML block.
   * Defaults to `yaml-tricolor` (the Task 9.5 assertion target).
   */
  ['data-testid']?: string;
}

export function YamlTriColor({ source, className, ...rest }: YamlTriColorProps) {
  const testid = rest['data-testid'] ?? 'yaml-tricolor';
  const lines = source.split('\n');
  return (
    <pre className={className} data-testid={testid}>
      {lines.map((line, i) => {
        const tokens = tokenizeLine(line);
        const newline = i < lines.length - 1 ? '\n' : '';
        return (
          <React.Fragment key={i}>
            {tokens.map((t, j) => (
              <span key={j} data-token={t.kind} className={CLASS[t.kind]}>
                {t.text}
              </span>
            ))}
            {newline}
          </React.Fragment>
        );
      })}
    </pre>
  );
}
