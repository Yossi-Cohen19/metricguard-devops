import { buildDocsSearchIndex, type DocsIndexEntry } from '@/lib/docs/search-index-builder';
import { SCAN_FLAG_GROUPS, ENV_VARS } from '@/app/(public)/docs/_data/scan-flags';
import { DOCS_SECTION_MANIFEST } from '@/app/(public)/docs/_data/section-manifest';
import { DOCS_RULE_PREFIXES } from '@/app/(public)/docs/_data/rule-prefixes';

/**
 * Build-time materialized index. Importing this from a 'use client' module
 * inlines the full payload into the client bundle — keep it under ~4 KB gz.
 */
export const DOCS_SEARCH_INDEX: DocsIndexEntry[] = buildDocsSearchIndex({
  sections: DOCS_SECTION_MANIFEST,
  flagGroups: SCAN_FLAG_GROUPS,
  envVars: ENV_VARS,
  rulePrefixes: DOCS_RULE_PREFIXES,
});

export type { DocsIndexEntry };
