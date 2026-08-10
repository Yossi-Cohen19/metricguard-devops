import type { TreemapRect } from '@/lib/treemap/layout';
import { costCoverageText } from '@/lib/findings/cost-state';

export interface CostHotspotSrTableProps {
  rects: TreemapRect[];
}

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;

export function CostHotspotSrTable({ rects }: CostHotspotSrTableProps) {
  return (
    <div className="sr-only">
      <table>
        <caption>Cost hotspot by repository — table view of the treemap above</caption>
        <thead>
          <tr>
            <th scope="col">Repository</th>
            <th scope="col">Estimated monthly cost</th>
            <th scope="col">Total findings</th>
            <th scope="col">Critical</th>
            <th scope="col">High</th>
            <th scope="col">Severity density</th>
          </tr>
        </thead>
        <tbody>
          {rects.map((r) => (
            <tr key={r.repository}>
              <th scope="row">{r.repository}</th>
              <td>{costCoverageText(fmtUsd(r.totalCost), r.coverage)}</td>
              <td>{r.findingCount}</td>
              <td>{r.criticalCount}</td>
              <td>{r.highCount}</td>
              <td>{r.densityBucket === 0 ? 'clean' : `density ${r.densityBucket} of 5`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
