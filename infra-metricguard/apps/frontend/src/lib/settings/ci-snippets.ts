import {
  GITHUB_CREDITS_WORKFLOW,
  GITHUB_ENTERPRISE_WORKFLOW,
  hasPhase3Placeholder,
} from '@/lib/ci/github-workflows';

export interface Snippet {
  id: 'github-credits' | 'github-enterprise' | 'gitlab' | 'shell';
  title: string;
  language: 'yaml' | 'bash';
  body: string;
  provisional: boolean;
}

export function buildSnippets({ maskedKey }: { maskedKey: string }): Snippet[] {
  const gitlab = `# Provisional template. Replace the image placeholder with the published reference before use.
# Add MG_LICENSE_KEY as a masked, protected CI/CD variable.
metricguard:
  image: <PHASE_3_IMAGE_REFERENCE>
  script:
    - metricguard activate
    - metricguard scan . --format junit --output results.xml --fail-on high
  artifacts:
    when: always
    reports:
      junit: results.xml
`;

  const shell = `# Provisional template. Replace the package placeholder with the published version before use.
python -m pip install metricguard==<PHASE_3_PACKAGE_VERSION>
export MG_LICENSE_KEY=${maskedKey}
metricguard activate
metricguard scan . --format json --output metricguard-results.json --fail-on high
`;

  const snippets: Snippet[] = [
    {
      id: 'github-credits',
      title: 'GitHub Credits',
      language: 'yaml',
      body: GITHUB_CREDITS_WORKFLOW,
      provisional: hasPhase3Placeholder(GITHUB_CREDITS_WORKFLOW),
    },
    {
      id: 'github-enterprise',
      title: 'GitHub Enterprise',
      language: 'yaml',
      body: GITHUB_ENTERPRISE_WORKFLOW,
      provisional: hasPhase3Placeholder(GITHUB_ENTERPRISE_WORKFLOW),
    },
    {
      id: 'gitlab',
      title: 'GitLab CI',
      language: 'yaml',
      body: gitlab,
      provisional: true,
    },
    {
      id: 'shell',
      title: 'Shell',
      language: 'bash',
      body: shell,
      provisional: true,
    },
  ];

  return snippets;
}
