import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FeatureMatrixSticky } from '../feature-matrix-sticky.client';

describe('<FeatureMatrixSticky /> — sticky header behaviour', () => {
  it('renders a wrapper that applies position:sticky to a <thead> descendant', () => {
    const { container } = render(
      <FeatureMatrixSticky>
        <table>
          <thead data-testid="matrix-thead">
            <tr>
              <th>F</th>
              <th>PAYG</th>
              <th>Ent</th>
              <th>OSS</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>row</td>
              <td>·</td>
              <td>·</td>
              <td>·</td>
            </tr>
          </tbody>
        </table>
      </FeatureMatrixSticky>,
    );
    const thead = container.querySelector('thead');
    expect(thead).not.toBeNull();
    // Either inline style position:sticky OR class containing 'sticky'
    const computed = thead!.className + ' ' + (thead!.getAttribute('style') ?? '');
    expect(computed).toMatch(/sticky/);
  });

  it('thead pin offset clears the 4rem (top-16) global nav', () => {
    const { container } = render(
      <FeatureMatrixSticky>
        <table>
          <thead>
            <tr>
              <th>F</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>r</td>
            </tr>
          </tbody>
        </table>
      </FeatureMatrixSticky>,
    );
    const thead = container.querySelector('thead');
    const combined = thead!.className + ' ' + (thead!.getAttribute('style') ?? '');
    expect(combined).toMatch(/top-16|top:\s*4rem/);
  });
});
