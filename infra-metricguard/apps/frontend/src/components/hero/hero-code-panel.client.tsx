'use client';
import { useEffect, useRef } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import oneDark from 'react-syntax-highlighter/dist/cjs/styles/prism/one-dark';
import gsap from 'gsap';

export interface HeroCodePanelProps {
  code: string;
  language: string;
  dangerVar?: string;
}

export function HeroCodePanel({ code, language, dangerVar }: HeroCodePanelProps) {
  // Plan 4 Phase 3 Inc 6 Task 6.9 (GAP 12) — vertical sweep band animated by
  // GSAP, gated by prefers-reduced-motion. The static repeating-linear-gradient
  // overlay (1px line / 3px period at 1.2% opacity) layers underneath it for
  // the cinematic CRT-scanline look from Spec §5.2 #1.
  const sweepRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sweepRef.current;
    if (!node) return;
    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    if (mql?.matches) return;
    const tween = gsap.to(node, {
      yPercent: 2200,
      duration: 6,
      repeat: -1,
      ease: 'none',
      yoyo: false,
    });
    // gsap.to may be mocked in tests to return undefined — guard the cleanup
    // so unmount doesn't crash sibling assertions.
    return () => {
      if (tween && typeof (tween as { kill?: () => void }).kill === 'function') {
        (tween as { kill: () => void }).kill();
      }
    };
  }, []);

  return (
    <div className="relative min-w-max">
      <div
        data-testid="hero-scanlines-static"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(255,255,255,0.012) 0px, rgba(255,255,255,0.012) 1px, transparent 1px, transparent 3px)',
        }}
      />
      <div
        ref={sweepRef}
        data-testid="hero-scanlines-sweep"
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 top-0 h-px bg-gradient-to-b from-transparent via-red-500/30 to-transparent"
      />
      <SyntaxHighlighter
      language={language}
      style={oneDark}
	      customStyle={{
	        background: '#09090b',
	        color: '#e5e7eb',
	        overflow: 'visible',
	        padding: 0,
	        margin: 0,
	        fontSize: '12px',
          lineHeight: '1.35rem',
          minWidth: 'max-content',
	      }}
      codeTagProps={{ className: `language-${language}`, style: { whiteSpace: 'pre' } }}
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
                      className="text-amber-400"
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
            <div key={i} style={{ display: 'block', whiteSpace: 'pre' }}>
              {out}
            </div>
          );
        });
      }}
    >
      {code}
    </SyntaxHighlighter>
    </div>
  );
}
