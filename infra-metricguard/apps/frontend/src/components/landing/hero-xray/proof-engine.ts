import type { XraySampleLang } from '@/lib/marketing/xray-samples';

// These labels identify the deterministic analyzer family behind each approved
// marketing example. They intentionally do not imply a per-row validated_by
// field, because the landing samples are illustrative rather than scan output.
export const XRAY_PROOF_ENGINE: Record<XraySampleLang, string> = {
  go: 'Go analyzer',
  py: 'Python analyzer',
  ts: 'TypeScript analyzer',
  java: 'Java analyzer',
  cs: 'C# analyzer',
  rs: 'Rust analyzer',
  js: 'JavaScript analyzer',
  rb: 'Ruby analyzer',
  php: 'PHP analyzer',
  cpp: 'C++ analyzer',
  scala: 'Scala analyzer',
  swift: 'Swift analyzer',
  dart: 'Dart analyzer',
  ex: 'Elixir analyzer',
  lua: 'Lua analyzer',
  kt: 'Kotlin analyzer',
  groovy: 'Groovy analyzer',
  hcl: 'HCL analyzer',
  sh: 'Shell analyzer',
  sql: 'SQL analyzer',
  json: 'JSON scanner',
  yaml: 'YAML scanner',
};
