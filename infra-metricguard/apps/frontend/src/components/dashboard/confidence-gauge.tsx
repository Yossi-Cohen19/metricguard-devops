// rank=82: pure SVG with no hooks — drop 'use client' so the RSC build
// keeps this on the server boundary.

interface Props {
  confidence: number; // 0-1
  isTruePositive: boolean | null;
}

export function ConfidenceGauge({ confidence, isTruePositive }: Props) {
  const pct = Math.round(confidence * 100);
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (confidence * circumference);

  const color =
    pct >= 80 ? "text-severity-resolved stroke-severity-resolved" :
    pct >= 50 ? "text-severity-medium stroke-severity-medium" :
    "text-severity-critical stroke-severity-critical";

  return (
    <div className="flex items-center gap-4">
      <div
        className="relative h-24 w-24"
        role="meter"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Engine confidence: ${pct} percent`}
      >
        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
          <circle
            cx="50" cy="50" r={radius}
            fill="none"
            stroke="hsl(217, 33%, 17%)"
            strokeWidth="8"
          />
          <circle
            cx="50" cy="50" r={radius}
            fill="none"
            className={color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-lg font-bold ${color.split(" ")[0]}`}>{pct}%</span>
        </div>
      </div>
      <div>
        <p className="text-sm font-medium">Engine Confidence</p>
        <p className="text-xs text-muted-foreground">
          {isTruePositive === true && "Confirmed true positive"}
          {isTruePositive === false && "Marked false positive"}
          {isTruePositive === null && "Pending review"}
        </p>
      </div>
    </div>
  );
}
