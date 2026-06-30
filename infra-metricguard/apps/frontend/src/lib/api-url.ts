export function metricguardApiUrl(): string {
  return (
    process.env.METRICGUARD_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "https://api.metricguard.io"
  );
}
