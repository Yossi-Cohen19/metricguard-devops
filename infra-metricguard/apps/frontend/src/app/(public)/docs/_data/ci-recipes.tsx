export type CiRecipe = {
  id: "github" | "gitlab" | "jenkins" | "precommit" | "azure" | "circleci";
  label: string;
  filename: string;
  snippet: string;
};

export const CI_RECIPES: CiRecipe[] = [
  {
    id: "github",
    label: "GitHub Actions",
    filename: ".github/workflows/metricguard.yml",
    snippet: `name: MetricGuard\non: [pull_request]\njobs:\n  scan:\n    runs-on: ubuntu-latest\n    env:\n      MG_LICENSE_KEY: \${{ secrets.MG_LICENSE_KEY }}\n    steps:\n      - uses: actions/checkout@v4\n        with: { fetch-depth: 0 }\n      - uses: actions/setup-python@v5\n        with: { python-version: "3.12" }\n      - run: pip install metricguard==1.5.3\n      - run: metricguard activate "$MG_LICENSE_KEY"\n      - run: metricguard scan . \\\n            --diff origin/main \\\n            --format sarif \\\n            --output mg.sarif \\\n            --pr-comment-file pr.md \\\n            --fail-on high\n      - uses: github/codeql-action/upload-sarif@v3\n        with: { sarif_file: mg.sarif }`,
  },
  {
    id: "gitlab",
    label: "GitLab CI",
    filename: ".gitlab-ci.yml",
    snippet: `metricguard:\n  image: python:3.12-slim\n  script:\n    - pip install metricguard==1.5.3\n    - metricguard activate "$MG_LICENSE_KEY"\n    - metricguard scan . --format junit --output results.xml --fail-on high\n  artifacts:\n    when: always\n    reports:\n      junit: results.xml`,
  },
  {
    id: "jenkins",
    label: "Jenkins",
    filename: "Jenkinsfile",
    snippet: `pipeline {\n  agent any\n  stages {\n    stage('MetricGuard') {\n      steps {\n        sh 'pip install metricguard==1.5.3'\n        sh 'metricguard activate "$MG_LICENSE_KEY"'\n        sh 'metricguard scan . --format junit --output results.xml --fail-on high'\n        junit 'results.xml'\n      }\n    }\n  }\n}`,
  },
  {
    id: "precommit",
    label: "Pre-commit",
    filename: ".pre-commit-config.yaml",
    snippet: `repos:\n  - repo: local\n    hooks:\n      - id: metricguard\n        name: metricguard scan\n        entry: metricguard scan . --staged --fail-on high\n        language: system\n        pass_filenames: false`,
  },
  {
    id: "azure",
    label: "Azure Pipelines",
    filename: "azure-pipelines.yml",
    snippet: `trigger: [main]\npool: { vmImage: ubuntu-latest }\nsteps:\n  - task: UsePythonVersion@0\n    inputs: { versionSpec: '3.12' }\n  - script: pip install metricguard==1.5.3\n  - script: metricguard activate "$MG_LICENSE_KEY"\n  - script: metricguard scan . --format junit --output results.xml --fail-on high\n  - task: PublishTestResults@2\n    inputs:\n      testResultsFormat: JUnit\n      testResultsFiles: results.xml`,
  },
  {
    id: "circleci",
    label: "CircleCI",
    filename: ".circleci/config.yml",
    snippet: `version: 2.1\njobs:\n  metricguard:\n    docker:\n      - image: cimg/python:3.12\n    steps:\n      - checkout\n      - run: pip install metricguard==1.5.3\n      - run: metricguard activate "$MG_LICENSE_KEY"\n      - run: metricguard scan . --format junit --output results.xml --fail-on high\n      - store_test_results: { path: results.xml }`,
  },
];
