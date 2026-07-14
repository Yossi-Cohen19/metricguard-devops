import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HeroXray } from '@/components/landing/hero-xray.client';
import { XRAY_SAMPLES, type XraySampleLang } from '@/lib/marketing/xray-samples';

const { replaceMock } = vi.hoisted(() => ({ replaceMock: vi.fn() }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ replace: replaceMock }),
  usePathname: () => '/',
}));

function mobileLineNumbers() {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-line-number]'))
    .filter((line) => !line.classList.contains('hidden'))
    .map((line) => Number(line.dataset.lineNumber));
}

function sampleHop(lang: XraySampleLang, role: 'source' | 'sink') {
  return XRAY_SAMPLES[lang].taintHops.find((hop) => hop.role === role);
}

describe('HeroXray mobile contract', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    window.history.replaceState({}, '', '/?campaign=phase13&snapshot=true&lang=go');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('offers exactly 22 native options and preserves unrelated URL parameters on selection', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);
    const select = screen.getByRole('combobox', { name: 'Language' });

    expect(within(select).getAllByRole('option')).toHaveLength(22);
    await user.selectOptions(select, 'py');

    expect(select).toHaveValue('py');
    expect(screen.getByTestId('xray-mobile-source')).toHaveTextContent(
      sampleHop('py', 'source')!.symbol,
    );
    expect(screen.getByTestId('xray-mobile-sink')).toHaveTextContent(
      sampleHop('py', 'sink')!.symbol,
    );
    expect(replaceMock).toHaveBeenLastCalledWith(
      '/?campaign=phase13&snapshot=true&lang=py',
      { scroll: false },
    );
  });

  it('renders the Go and Lua mobile context windows with only needed ellipses', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);

    expect(mobileLineNumbers()).toEqual([6, 7, 8, 9, 10]);
    expect(screen.getByTestId('xray-context-leading-ellipsis')).toBeInTheDocument();
    expect(screen.getByTestId('xray-context-trailing-ellipsis')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'lua');
    expect(mobileLineNumbers()).toEqual([6, 7, 8]);
    expect(screen.getByTestId('xray-context-leading-ellipsis')).toBeInTheDocument();
    expect(screen.queryByTestId('xray-context-trailing-ellipsis')).not.toBeInTheDocument();
  });

  it('uses exact sample source, sink, verdict, proof, and honest missing-source fallback', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);
    const select = screen.getByRole('combobox', { name: 'Language' });

    expect(screen.getByTestId('xray-mobile-source')).toHaveTextContent(
      sampleHop('go', 'source')!.symbol,
    );
    expect(screen.getByTestId('xray-mobile-source-location')).toHaveTextContent(
      `${sampleHop('go', 'source')!.file}:${sampleHop('go', 'source')!.line}`,
    );
    expect(screen.getByTestId('xray-mobile-sink')).toHaveTextContent(
      sampleHop('go', 'sink')!.symbol,
    );
    expect(screen.getByTestId('xray-mobile-sink-location')).toHaveTextContent(
      `${sampleHop('go', 'sink')!.file}:${sampleHop('go', 'sink')!.line}`,
    );
    for (const hop of XRAY_SAMPLES.go.taintHops) {
      expect(screen.getByTestId(`xray-mobile-trace-location-${hop.role}`)).toHaveTextContent(
        `${hop.file}:${hop.line}`,
      );
    }
    expect(screen.getByTestId('xray-mobile-verdict')).toHaveTextContent(
      'CRITICAL · UNBOUNDED',
    );
    expect(screen.getByTestId('xray-mobile-proof')).toHaveTextContent(
      `Static trace · ${XRAY_SAMPLES.go.ruleId}`,
    );
    expect(screen.getByTestId('xray-mobile-proof')).toHaveClass('text-emerald-300');

    await user.selectOptions(select, 'hcl');
    expect(screen.getByTestId('xray-mobile-source')).toHaveTextContent(
      'Not separately resolved in this example.',
    );
    expect(screen.getByTestId('xray-mobile-sink')).toHaveTextContent(
      sampleHop('hcl', 'sink')!.symbol,
    );
    expect(screen.queryByTestId('xray-mobile-source-location')).not.toBeInTheDocument();
    expect(screen.getByTestId('xray-mobile-sink-location')).toHaveTextContent(
      `${sampleHop('hcl', 'sink')!.file}:${sampleHop('hcl', 'sink')!.line}`,
    );

    await user.selectOptions(select, 'sql');
    expect(screen.getByTestId('xray-mobile-source')).toHaveTextContent(
      'Not separately resolved in this example.',
    );
    expect(screen.getByTestId('xray-mobile-sink')).toHaveTextContent(
      sampleHop('sql', 'sink')!.symbol,
    );
    expect(screen.queryByTestId('xray-mobile-source-location')).not.toBeInTheDocument();
    expect(screen.getByTestId('xray-mobile-sink-location')).toHaveTextContent(
      `${sampleHop('sql', 'sink')!.file}:${sampleHop('sql', 'sink')!.line}`,
    );
  });

  it('removes synthetic counts and exposes the concise outcome and 44px action targets', () => {
    render(<HeroXray />);

    expect(screen.queryByLabelText('Severity distribution')).not.toBeInTheDocument();
    expect(document.querySelector('[data-severity]')).toBeNull();
    expect(screen.getByTestId('xray-mobile-outcome')).toHaveTextContent(
      'CRITICAL · UNBOUNDED',
    );
    expect(screen.getByTestId('xray-mobile-outcome')).not.toHaveTextContent(/\d/);
    expect(screen.getByTestId('xray-mobile-outcome')).not.toHaveClass('invisible', 'opacity-0');
    expect(screen.getByTestId('xray-mobile-verdict-card')).not.toHaveClass(
      'invisible',
      'opacity-0',
    );
    expect(screen.getByTestId('xray-mobile-outcome')).not.toHaveAttribute('data-revealed');
    expect(screen.getByTestId('xray-mobile-verdict-card')).not.toHaveAttribute('data-revealed');
    expect(screen.getByTestId('xray-mobile-why-button')).toHaveClass('min-h-11');
    expect(screen.getByTestId('xray-mobile-fix-button')).toHaveClass('min-h-11');
    expect(screen.getByRole('link', { name: /Try with your code/i })).toHaveClass(
      'min-h-11',
      'w-full',
      'justify-center',
      'lg:w-auto',
    );
  });

  it('renders exact Why and Fix Sheet fields from the active sample', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);

    await user.click(screen.getByTestId('xray-mobile-why-button'));
    let sheet = await screen.findByRole('dialog', { name: 'Why this is risky' });
    expect(sheet).toHaveAccessibleDescription('Go · MG-GO-372');
    expect(within(sheet).getByTestId('xray-mobile-why-content')).toHaveTextContent(
      XRAY_SAMPLES.go.whyRisky,
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByTestId('xray-mobile-fix-button'));
    sheet = await screen.findByRole('dialog', { name: 'How to fix' });
    expect(sheet).toHaveAccessibleDescription('Go · MG-GO-372');
    expect(sheet).toHaveTextContent(XRAY_SAMPLES.go.remediation.subtitle);
    expect(sheet).toHaveTextContent(XRAY_SAMPLES.go.remediation.explanation);
    expect(
      Array.from(
        within(sheet).getByTestId('xray-mobile-fix-before').querySelectorAll('code'),
      ).map((line) => line.textContent),
    ).toEqual(XRAY_SAMPLES.go.remediation.codeBefore);
    expect(
      Array.from(
        within(sheet).getByTestId('xray-mobile-fix-after').querySelectorAll('code'),
      ).map((line) => line.textContent),
    ).toEqual(XRAY_SAMPLES.go.remediation.codeAfter);
  });

  it('restores exact initiating-button focus after Escape', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);
    const whyButton = screen.getByTestId('xray-mobile-why-button');

    await user.click(whyButton);
    expect(await screen.findByRole('dialog', { name: 'Why this is risky' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(whyButton).toHaveFocus();
  });

  it('closes the controlled Sheet when language changes', async () => {
    const user = userEvent.setup();
    render(<HeroXray />);

    await user.click(screen.getByTestId('xray-mobile-fix-button'));
    expect(await screen.findByRole('dialog', { name: 'How to fix' })).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('xray-mobile-language-control').querySelector('select')!, {
      target: { value: 'py' },
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('py');
  });
});
