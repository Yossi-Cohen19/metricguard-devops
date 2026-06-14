import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FileDiscoveryPanel } from '../file-discovery-panel';

describe('FileDiscoveryPanel', () => {
  it('renders file total, worker count, and language rows', () => {
    render(<FileDiscoveryPanel filled />);
    expect(screen.getByText('File Discovery')).toBeTruthy();
    expect(screen.getByText(/1,726 files/)).toBeTruthy();
    expect(screen.getByText(/10 workers/)).toBeTruthy();
    expect(screen.getByText('Go')).toBeTruthy();
  });
});
