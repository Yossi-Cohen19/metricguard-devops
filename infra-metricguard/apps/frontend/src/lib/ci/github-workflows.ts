export const PHASE3_ACTION_REFERENCE = '<PHASE_3_RELEASE_TAG_OR_SHA>';

const WORKFLOW_HEADER = `name: MetricGuard
on:
  pull_request:

# Phase 3 placeholder. Replace the Action reference below with the approved
# release tag or immutable commit before running this workflow.
`;

export const GITHUB_CREDITS_WORKFLOW = `${WORKFLOW_HEADER}jobs:
  scan:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write

    steps:
      - name: Check out the pull request
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Scan changed code
        id: metricguard
        continue-on-error: true
        uses: Yossi-Cohen19/MetricGuard@${PHASE3_ACTION_REFERENCE}
        with:
          license-key: \${{ secrets.MG_LICENSE_KEY }}
          diff-base: \${{ github.event.pull_request.base.sha }}
          format: sarif
          output-file: metricguard-results.sarif
          fail-on: high

      - name: Upload SARIF to GitHub code scanning
        if: always() && hashFiles('metricguard-results.sarif') != ''
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: metricguard-results.sarif

      - name: Apply the MetricGuard gate
        if: always() && steps.metricguard.outcome == 'failure'
        run: exit 1

  fork-notice:
    if: github.event.pull_request.head.repo.full_name != github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - run: echo "MetricGuard did not run because repository secrets are not exposed to forked pull requests."
`;

export const GITHUB_ENTERPRISE_WORKFLOW = `${WORKFLOW_HEADER}jobs:
  scan:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
      pull-requests: write

    steps:
      - name: Check out the pull request
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Scan changed code
        id: metricguard
        continue-on-error: true
        uses: Yossi-Cohen19/MetricGuard@${PHASE3_ACTION_REFERENCE}
        with:
          license-key: \${{ secrets.MG_LICENSE_KEY }}
          diff-base: \${{ github.event.pull_request.base.sha }}
          format: sarif
          output-file: metricguard-results.sarif
          fail-on: high
          pr-comment-file: metricguard-pr.md

      - name: Upload SARIF to GitHub code scanning
        if: always() && hashFiles('metricguard-results.sarif') != ''
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: metricguard-results.sarif

      - name: Post the MetricGuard review
        if: always() && hashFiles('metricguard-pr.md') != ''
        env:
          GH_TOKEN: \${{ github.token }}
          PR_NUMBER: \${{ github.event.pull_request.number }}
        run: gh pr comment "$PR_NUMBER" --body-file metricguard-pr.md

      - name: Apply the MetricGuard gate
        if: always() && steps.metricguard.outcome == 'failure'
        run: exit 1

  fork-notice:
    if: github.event.pull_request.head.repo.full_name != github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - run: echo "MetricGuard did not run because repository secrets are not exposed to forked pull requests."
`;

export function hasPhase3Placeholder(value: string): boolean {
  return value.includes('<PHASE_3_');
}
