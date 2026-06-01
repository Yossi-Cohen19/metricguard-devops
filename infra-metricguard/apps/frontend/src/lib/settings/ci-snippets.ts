// Spec 2 §8.2(b) — builds the 3 install snippets shown in CIInstallSnippets.
// Renders the MASKED key on display; the real key is delivered to clipboard
// by the component (consistent with LicenseKeyManager).

export interface Snippet {
  id: 'github' | 'gitlab' | 'shell';
  title: string;
  language: 'yaml' | 'bash';
  body: string;
}

export function buildSnippets({ maskedKey }: { maskedKey: string }): Snippet[] {
  const github = `name: MetricGuard
on: [pull_request]
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Yossi-Cohen19/MetricGuard@v1
        with:
          license-key: \${{ secrets.METRICGUARD_LICENSE_KEY }}
`;

  const gitlab = `metricguard:
  image: ghcr.io/yossi-cohen19/metricguard:latest
  script:
    - metricguard scan . --license-key "$METRICGUARD_LICENSE_KEY"
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
`;

  const shell = `export METRICGUARD_LICENSE_KEY=${maskedKey}
metricguard scan .
`;

  return [
    { id: 'github', title: 'GitHub Actions', language: 'yaml', body: github },
    { id: 'gitlab', title: 'GitLab CI', language: 'yaml', body: gitlab },
    { id: 'shell', title: 'Shell (local)', language: 'bash', body: shell },
  ];
}
