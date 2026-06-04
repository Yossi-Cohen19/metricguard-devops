'use client';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import oneDark from 'react-syntax-highlighter/dist/cjs/styles/prism/one-dark';

export interface HeroCodePanelProps {
  code: string;
  language: string;
  dangerVar?: string;
}

export function HeroCodePanel({ code, language, dangerVar }: HeroCodePanelProps) {
  return (
    <SyntaxHighlighter
      language={language}
      style={oneDark}
      customStyle={{ background: 'transparent', padding: 0, margin: 0, fontSize: '14px' }}
      codeTagProps={{ className: `language-${language}` }}
      renderer={({ rows, stylesheet, useInlineStyles }) => {
        // Prism tokenizes `req.TenantID` into multiple children (`req`, `.`,
        // `TenantID`). To overlay the danger-var styling we have to find any
        // consecutive run of token values whose concatenation equals
        // `dangerVar`, then collapse that run into a single highlighted span.
        const tokenStyleFor = (child: any) =>
          useInlineStyles && child.properties?.className
            ? child.properties.className.reduce(
                (acc: any, cls: string) => ({ ...acc, ...stylesheet[cls] }),
                {},
              )
            : {};

        const tokenValue = (child: any): string => {
          if (typeof child?.value === 'string') return child.value;
          if (Array.isArray(child?.children)) {
            return child.children.map(tokenValue).join('');
          }
          return '';
        };

        return rows.map((row: any, i: number) => {
          const children: any[] = row.children ?? [];
          const out: React.ReactNode[] = [];
          let j = 0;
          while (j < children.length) {
            let matched = false;
            if (dangerVar) {
              // Try the longest run starting at j whose concatenation equals dangerVar.
              let acc = '';
              for (let k = j; k < children.length; k++) {
                acc += tokenValue(children[k]);
                if (acc === dangerVar) {
                  out.push(
                    <span
                      key={`d-${i}-${j}`}
                      data-testid="hero-danger-var"
                      data-danger-var
                      className="text-amber-400 underline decoration-red-500 decoration-2"
                    >
                      {acc}
                    </span>,
                  );
                  j = k + 1;
                  matched = true;
                  break;
                }
                if (!dangerVar.startsWith(acc)) break;
              }
            }
            if (!matched) {
              const child = children[j];
              out.push(
                <span key={`t-${i}-${j}`} style={tokenStyleFor(child)}>
                  {tokenValue(child)}
                </span>,
              );
              j += 1;
            }
          }
          return (
            <div key={i} style={{ display: 'block' }}>
              {out}
            </div>
          );
        });
      }}
    >
      {code}
    </SyntaxHighlighter>
  );
}
