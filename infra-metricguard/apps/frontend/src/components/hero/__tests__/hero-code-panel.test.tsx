import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroCodePanel } from '@/components/hero/hero-code-panel.client';

describe('<HeroCodePanel /> (Task 6.6 — hero syntax highlight)', () => {
  it('renders a Prism-highlighted Go code block', () => {
    const { container } = render(
      <HeroCodePanel
        code="counter.WithLabelValues(req.TenantID).Inc()"
        language="go"
        dangerVar="req.TenantID"
      />
    );
    // react-syntax-highlighter sets className containing 'language-go'
    const code = container.querySelector('code.language-go, code[class*="language-go"]');
    expect(code).not.toBeNull();
    // At least one span with inline style color exists (proves tokenizer ran)
    const colored = container.querySelectorAll('span[style*="color"]');
    expect(colored.length).toBeGreaterThan(0);
  });
  it('highlights the danger-var without a red underline decoration', () => {
    render(
      <HeroCodePanel
        code="counter.WithLabelValues(req.TenantID).Inc()"
        language="go"
        dangerVar="req.TenantID"
      />
    );
    const dangerSpan = screen.getByTestId('hero-danger-var');
    expect(dangerSpan).toHaveTextContent('req.TenantID');
    expect(dangerSpan.className).toMatch(/text-amber/);
    expect(dangerSpan.className).not.toMatch(/underline/);
    expect(dangerSpan.className).not.toMatch(/decoration-red/);
  });

  it('keeps long sink lines on one horizontally-scrollable line', () => {
    const longLine = 'httpRequests.WithLabelValues(namespace, podName, containerName, tableName, shardName, customerAccountId, requestPath).Inc()';
    const { container } = render(
      <HeroCodePanel
        code={longLine}
        language="go"
        dangerVar="customerAccountId"
      />
    );
    const pre = container.querySelector('pre');
    const line = container.querySelector('code.language-go div');
    expect(pre).toHaveStyle({ fontSize: '12px', minWidth: 'max-content' });
    expect(line).toHaveStyle({ whiteSpace: 'pre' });
  });
});
