# internal/handler — API conventions

This package implements the HTTP handlers for the MetricGuard SaaS API.
Per-route logic lives in topic files (`findings.go`, `credits.go`, …);
shared infrastructure (request body caps, DB wrappers, error envelopes)
lives in `db.go` and a small set of cross-cutting files.

## List-endpoint response shape (rank=76)

The chosen convention is **Path A: wrapper object with pagination meta**.

Every paginated list endpoint returns a JSON object — never a bare array
— so adding `total` / `limit` / `offset` / future fields (cursors, etag,
schema version) is a forward-compatible change rather than a breaking
contract flip.

```jsonc
GET /api/v1/findings?limit=50&offset=0
200 OK
{
  "findings": [...],
  "total":  1245,
  "limit":  50,
  "offset": 0
}
```

Rationale:
- Plan-2 backlog UX requires `total` for the "showing N of TOTAL" rail
  on `/findings/page.tsx` and the FN backlog count on
  `overview/_hero-data.tsx`. A bare array forces a second HEAD-style
  `COUNT(*)` request per page render.
- Adding fields to the envelope (cursor token, etag) is backward-
  compatible; switching from a bare array to a wrapper is a breaking
  flip.

### Frontend integration

`apps/frontend/src/lib/api.ts:fetchFindingsList` carries a defensive
unwrap (commit `e4c9e889f`) that accepts both shapes. With Path A
adopted, the bare-array branch in that helper is a **deprecation
shim** — when a Plan-2 follow-up removes it, the API will already be
serving the wrapper.

### CI guard for new list handlers

Any new paginated list handler must follow Path A. Reviewer checklist:

1. The handler returns `map[string]any{"X": rows, "total": ..., "limit": ..., "offset": ...}` (or a typed equivalent), never a bare slice.
2. The frontend client adds the new field to its TypeScript type alias and reads via the wrapper.
3. README is updated if a new envelope field (cursor, etag, …) is introduced.

A grep gate that flags new handlers returning a bare slice via
`writeJSON(w, http.StatusOK, []model.X{...})` is tracked as a
follow-up CI batch.
