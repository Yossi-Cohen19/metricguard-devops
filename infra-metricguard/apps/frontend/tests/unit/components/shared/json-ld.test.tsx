import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { JsonLd, softwareApplicationLd, breadcrumbListLd } from '@/components/shared/json-ld';

describe('<JsonLd />', () => {
  it('renders a script tag with type=application/ld+json', () => {
    const { container } = render(<JsonLd data={{ '@context': 'https://schema.org', '@type': 'Thing', name: 'x' }} />);
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script).toBeTruthy();
  });

  it('escapes </script> in JSON payload to avoid XSS injection', () => {
    const { container } = render(
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Thing', name: 'evil </script><img src=x onerror=alert(1)>' }} />,
    );
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script!.innerHTML).not.toContain('</script>');
  });

  it('softwareApplicationLd returns a valid SoftwareApplication schema', () => {
    const data = softwareApplicationLd();
    expect(data['@type']).toBe('SoftwareApplication');
    expect(data.name).toBe('MetricGuard');
    expect(data.applicationCategory).toBe('DeveloperApplication');
    expect(data.offers).toBeDefined();
  });

  it('breadcrumbListLd builds an ordered BreadcrumbList from items', () => {
    const data = breadcrumbListLd([
      { name: 'Home', url: '/' },
      { name: 'Docs', url: '/docs' },
    ]);
    expect(data['@type']).toBe('BreadcrumbList');
    expect(data.itemListElement).toHaveLength(2);
    expect(data.itemListElement[0]).toMatchObject({ '@type': 'ListItem', position: 1, name: 'Home' });
    expect(data.itemListElement[1]).toMatchObject({ position: 2, name: 'Docs' });
  });
});
