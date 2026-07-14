import {
  GITHUB_CREDITS_WORKFLOW,
  GITHUB_ENTERPRISE_WORKFLOW,
} from '@/lib/ci/github-workflows';

export type CiRecipe = {
  id:
    | 'github-credits'
    | 'github-enterprise'
    | 'gitlab'
    | 'jenkins'
    | 'precommit'
    | 'azure'
    | 'circleci';
  label: string;
  filename: string;
  snippet: string;
  provisional: boolean;
};

export const CI_RECIPES: CiRecipe[] = [
  {
    id: 'github-credits',
    label: 'GitHub Actions, Credits',
    filename: '.github/workflows/metricguard.yml',
    snippet: GITHUB_CREDITS_WORKFLOW,
    provisional: true,
  },
  {
    id: 'github-enterprise',
    label: 'GitHub Actions, Enterprise',
    filename: '.github/workflows/metricguard.yml',
    snippet: GITHUB_ENTERPRISE_WORKFLOW,
    provisional: true,
  },
  {
    id: 'gitlab',
    label: 'GitLab CI',
    filename: '.gitlab-ci.yml',
    snippet: `# Phase 3 placeholder. Replace the image before running this pipeline.
metricguard:
  image: <PHASE_3_IMAGE_REFERENCE>
  script:
    - metricguard activate
    - metricguard scan . --format junit --output results.xml --fail-on high
  artifacts:
    when: always
    reports:
      junit: results.xml`,
    provisional: true,
  },
  {
    id: 'jenkins',
    label: 'Jenkins',
    filename: 'Jenkinsfile',
    snippet: `pipeline {
  agent any
  stages {
    stage('MetricGuard') {
      steps {
        // Phase 3 placeholder. Replace this package command before use.
        sh 'python -m pip install metricguard==<PHASE_3_PACKAGE_VERSION>'
        sh 'metricguard activate'
        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
          sh 'metricguard scan . --format junit --output results.xml --fail-on high'
        }
        junit 'results.xml'
      }
    }
  }
}`,
    provisional: true,
  },
  {
    id: 'precommit',
    label: 'Pre-commit, Enterprise',
    filename: '.pre-commit-config.yaml',
    snippet: `# Phase 3 placeholder. Install the approved package before enabling this hook.
repos:
  - repo: local
    hooks:
      - id: metricguard
        name: metricguard scan
        entry: metricguard scan . --staged --fail-on high
        language: system
        pass_filenames: false`,
    provisional: true,
  },
  {
    id: 'azure',
    label: 'Azure Pipelines',
    filename: 'azure-pipelines.yml',
    snippet: `# Phase 3 placeholder. Replace the package version before running this pipeline.
trigger: [main]
pool: { vmImage: ubuntu-latest }
steps:
  - task: UsePythonVersion@0
    inputs: { versionSpec: '3.12' }
  - script: python -m pip install metricguard==<PHASE_3_PACKAGE_VERSION>
  - script: metricguard activate
  - script: metricguard scan . --format junit --output results.xml --fail-on high
    continueOnError: true
  - task: PublishTestResults@2
    condition: always()
    inputs:
      testResultsFormat: JUnit
      testResultsFiles: results.xml`,
    provisional: true,
  },
  {
    id: 'circleci',
    label: 'CircleCI',
    filename: '.circleci/config.yml',
    snippet: `# Phase 3 placeholder. Replace the package version before running this pipeline.
version: 2.1
jobs:
  metricguard:
    docker:
      - image: cimg/python:3.12
    steps:
      - checkout
      - run: python -m pip install metricguard==<PHASE_3_PACKAGE_VERSION>
      - run: metricguard activate
      - run:
          name: Scan
          command: metricguard scan . --format junit --output results.xml --fail-on high
          when: always
      - store_test_results: { path: results.xml }`,
    provisional: true,
  },
];
