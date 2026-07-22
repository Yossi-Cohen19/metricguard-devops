package handler

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/metricguard/api/internal/license"
)

type revocationSeed struct {
	jti       string
	sequence  int64
	revokedAt time.Time
}

func canonicalRevocationTestJTI(value int64) string {
	return fmt.Sprintf("00000000-0000-4000-8000-%012x", value)
}

type revocationTestDB struct {
	generation    int64
	generationErr error
	queryErr      error
	scanErrAt     int
	rowsErr       error
	seeds         []revocationSeed
	queries       []string
	queryArgs     [][]any
}

func (d *revocationTestDB) Exec(
	context.Context, string, ...any,
) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, nil
}

func (d *revocationTestDB) QueryRow(
	context.Context, string, ...any,
) pgx.Row {
	return revocationGenerationRow{generation: d.generation, err: d.generationErr}
}

func (d *revocationTestDB) Query(
	_ context.Context, sql string, args ...any,
) (pgx.Rows, error) {
	d.queries = append(d.queries, sql)
	d.queryArgs = append(d.queryArgs, append([]any(nil), args...))
	if d.queryErr != nil {
		return nil, d.queryErr
	}
	if strings.Contains(sql, "revoked_at > $1") {
		since := args[0].(time.Time)
		limit := args[1].(int)
		filtered := make([]revocationSeed, 0, len(d.seeds))
		for _, seed := range d.seeds {
			if seed.revokedAt.After(since) {
				filtered = append(filtered, seed)
			}
		}
		sort.Slice(filtered, func(i, j int) bool {
			if filtered[i].revokedAt.Equal(filtered[j].revokedAt) {
				return filtered[i].jti < filtered[j].jti
			}
			return filtered[i].revokedAt.Before(filtered[j].revokedAt)
		})
		if len(filtered) > limit {
			filtered = filtered[:limit]
		}
		return &revocationRows{
			seeds: filtered, scanErrAt: d.scanErrAt, rowsErr: d.rowsErr,
			current: -1, legacy: true,
		}, nil
	}
	from := args[0].(int64)
	generation := args[1].(int64)
	limit := args[2].(int)
	filtered := make([]revocationSeed, 0, len(d.seeds))
	for _, seed := range d.seeds {
		if seed.sequence > from && seed.sequence <= generation {
			filtered = append(filtered, seed)
		}
	}
	sort.Slice(filtered, func(i, j int) bool {
		if filtered[i].sequence == filtered[j].sequence {
			return filtered[i].jti < filtered[j].jti
		}
		return filtered[i].sequence < filtered[j].sequence
	})
	if len(filtered) > limit {
		filtered = filtered[:limit]
	}
	return &revocationRows{
		seeds:     filtered,
		scanErrAt: d.scanErrAt,
		rowsErr:   d.rowsErr,
		current:   -1,
	}, nil
}

func (d *revocationTestDB) Begin(context.Context) (pgx.Tx, error) {
	return nil, errors.New("revocationTestDB.Begin not implemented")
}

type revocationGenerationRow struct {
	generation int64
	err        error
}

func (r revocationGenerationRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	*(dest[0].(*int64)) = r.generation
	return nil
}

type revocationRows struct {
	seeds     []revocationSeed
	next      int
	current   int
	scanErrAt int
	rowsErr   error
	legacy    bool
}

func (r *revocationRows) Close()                                       {}
func (r *revocationRows) Err() error                                   { return r.rowsErr }
func (r *revocationRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *revocationRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *revocationRows) Values() ([]any, error)                       { return nil, nil }
func (r *revocationRows) RawValues() [][]byte                          { return nil }
func (r *revocationRows) Conn() *pgx.Conn                              { return nil }

func (r *revocationRows) Next() bool {
	if r.next >= len(r.seeds) {
		return false
	}
	r.current = r.next
	r.next++
	return true
}

func (r *revocationRows) Scan(dest ...any) error {
	if r.current < 0 || r.current >= len(r.seeds) {
		return errors.New("revocationRows.Scan without current row")
	}
	if r.scanErrAt >= 0 && r.current == r.scanErrAt {
		return errors.New("forced row scan failure")
	}
	seed := r.seeds[r.current]
	*(dest[0].(*string)) = seed.jti
	if r.legacy {
		*(dest[1].(*time.Time)) = seed.revokedAt
	} else {
		*(dest[1].(*int64)) = seed.sequence
	}
	return nil
}

func revocationHandlerForTest(
	t *testing.T, db DB, pageSize int,
) (*LicenseHandler, *license.Signer) {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	signer, err := license.GenerateDevSigner(log)
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	return &LicenseHandler{
		db:                 db,
		log:                log,
		signer:             signer,
		revocationPageSize: pageSize,
	}, signer
}

func callRevocationSnapshot(
	t *testing.T, handler *LicenseHandler, signer *license.Signer, path string,
) (*httptest.ResponseRecorder, license.RevocationSnapshot) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	rec := httptest.NewRecorder()
	handler.RevocationSnapshot(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s: status=%d body=%s", path, rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control=%q, want no-store", rec.Header().Get("Cache-Control"))
	}
	if rec.Header().Get("Content-Type") != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type=%q, want strict JSON", rec.Header().Get("Content-Type"))
	}
	var response map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(response) != 1 || response["snapshot_jwt"] == nil {
		t.Fatalf("response must contain only snapshot_jwt, got %s", rec.Body.String())
	}
	var token string
	if err := json.Unmarshal(response["snapshot_jwt"], &token); err != nil {
		t.Fatalf("decode snapshot_jwt: %v", err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("snapshot token has %d parts", len(parts))
	}
	headerBytes, _ := base64.RawURLEncoding.DecodeString(parts[0])
	var header map[string]any
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		t.Fatalf("decode header: %v", err)
	}
	if header["kid"] != signer.PublicKeyID() {
		t.Fatalf("header kid=%v, want %q", header["kid"], signer.PublicKeyID())
	}
	payloadBytes, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var snapshot license.RevocationSnapshot
	if err := json.Unmarshal(payloadBytes, &snapshot); err != nil {
		t.Fatalf("decode snapshot payload: %v", err)
	}
	if snapshot.SignerKeyID != signer.PublicKeyID() {
		t.Fatalf("payload signer_key_id=%q, want %q",
			snapshot.SignerKeyID, signer.PublicKeyID())
	}
	publicRaw, err := base64.StdEncoding.DecodeString(signer.PublicKeyBase64())
	if err != nil {
		t.Fatalf("decode public key: %v", err)
	}
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	if !ed25519.Verify(ed25519.PublicKey(publicRaw), []byte(parts[0]+"."+parts[1]), sig) {
		t.Fatal("snapshot signature verification failed")
	}
	return rec, snapshot
}

func TestRevokedJTIsPaginatesSameTimestampRowsWithoutSkipping(t *testing.T) {
	sameTime := time.Date(2026, 7, 22, 12, 0, 0, 0, time.UTC)
	db := &revocationTestDB{
		generation: 5,
		scanErrAt:  -1,
		seeds: []revocationSeed{
			{canonicalRevocationTestJTI(5), 5, sameTime},
			{canonicalRevocationTestJTI(3), 3, sameTime},
			{canonicalRevocationTestJTI(1), 1, sameTime},
			{canonicalRevocationTestJTI(4), 4, sameTime},
			{canonicalRevocationTestJTI(2), 2, sameTime},
		},
	}
	handler, signer := revocationHandlerForTest(t, db, 2)

	_, first := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=0",
	)
	_, second := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=2&generation=5",
	)
	_, third := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=4&generation=5",
	)

	pages := []license.RevocationSnapshot{first, second, third}
	wantFrom := []int64{0, 2, 4}
	wantCursor := []int64{2, 4, 5}
	wantComplete := []bool{false, false, true}
	var gotSequences []int64
	for i, page := range pages {
		if page.Generation != 5 || page.FromCursor != wantFrom[i] ||
			page.Cursor != wantCursor[i] || page.Complete != wantComplete[i] {
			t.Fatalf("page %d metadata = %+v", i+1, page)
		}
		if page.EntryCount != len(page.RevokedJTIs) {
			t.Fatalf("page %d entry_count=%d len=%d",
				i+1, page.EntryCount, len(page.RevokedJTIs))
		}
		for _, entry := range page.RevokedJTIs {
			gotSequences = append(gotSequences, entry.Sequence)
		}
	}
	if want := []int64{1, 2, 3, 4, 5}; !equalInt64s(gotSequences, want) {
		t.Fatalf("paginated sequences=%v, want %v", gotSequences, want)
	}
	for i, args := range db.queryArgs {
		if args[2] != 3 {
			t.Fatalf("query %d limit arg=%v, want pageSize+1=3", i+1, args[2])
		}
		if !strings.Contains(db.queries[i], "ORDER BY sequence ASC, jti ASC") {
			t.Fatalf("query %d lacks total sequence order: %s", i+1, db.queries[i])
		}
	}
}

func TestRevokedJTIsWorstCasePageFitsClientWireLimit(t *testing.T) {
	// The CLI independently caps each response at 512 KiB before parsing or
	// verifying it. Exercise a full producer page with canonical UUID JTIs and
	// maximum-width sequence integers: both are enforced producer invariants.
	const (
		clientResponseMaxBytes      = 512 << 10
		rowsNeededForIncompletePage = revocationSnapshotPageSize + 1
		maxInt64                    = int64(1<<63 - 1)
	)
	seeds := make([]revocationSeed, 0, rowsNeededForIncompletePage)
	firstSequence := maxInt64 - int64(rowsNeededForIncompletePage) + 1
	for index := 0; index < rowsNeededForIncompletePage; index++ {
		sequence := firstSequence + int64(index)
		seeds = append(seeds, revocationSeed{
			jti:      canonicalRevocationTestJTI(int64(index + 1)),
			sequence: sequence,
		})
	}
	db := &revocationTestDB{
		generation: maxInt64,
		scanErrAt:  -1,
		seeds:      seeds,
	}
	handler, signer := revocationHandlerForTest(t, db, 0)
	rec, snapshot := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=0",
	)
	if got, safetyCeiling := rec.Body.Len(), clientResponseMaxBytes*3/4; got > safetyCeiling {
		t.Fatalf("worst-case response size=%d, exceeds 75%% safety ceiling=%d (client cap=%d)",
			got, safetyCeiling, clientResponseMaxBytes)
	} else {
		t.Logf("worst-case response size=%d bytes (client cap=%d)", got, clientResponseMaxBytes)
	}
	if snapshot.Complete || snapshot.EntryCount != revocationSnapshotPageSize ||
		len(snapshot.RevokedJTIs) != revocationSnapshotPageSize ||
		snapshot.Cursor != firstSequence+revocationSnapshotPageSize-1 {
		t.Fatalf("worst-case bounded page metadata = %+v", snapshot)
	}
	if got := db.queryArgs[0][2]; got != rowsNeededForIncompletePage {
		t.Fatalf("query limit=%v, want page-size+1=%d", got, rowsNeededForIncompletePage)
	}
}

func TestRevokedJTIsCompletePageAdvancesAcrossRetainedSequenceGaps(t *testing.T) {
	db := &revocationTestDB{
		generation: 7,
		scanErrAt:  -1,
		seeds: []revocationSeed{
			{jti: canonicalRevocationTestJTI(4), sequence: 4, revokedAt: time.Now()},
		},
	}
	handler, signer := revocationHandlerForTest(t, db, 10)
	_, snapshot := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=0",
	)
	if !snapshot.Complete || snapshot.Cursor != 7 || snapshot.Generation != 7 {
		t.Fatalf("complete gap snapshot metadata = %+v", snapshot)
	}
	if len(snapshot.RevokedJTIs) != 1 || snapshot.RevokedJTIs[0].Sequence != 4 {
		t.Fatalf("retained entries = %#v", snapshot.RevokedJTIs)
	}
}

func TestRevokedJTIsFrozenGenerationExcludesConcurrentInsert(t *testing.T) {
	db := &revocationTestDB{
		generation: 3,
		scanErrAt:  -1,
		seeds: []revocationSeed{
			{jti: canonicalRevocationTestJTI(1), sequence: 1},
			{jti: canonicalRevocationTestJTI(2), sequence: 2},
			{jti: canonicalRevocationTestJTI(3), sequence: 3},
		},
	}
	handler, signer := revocationHandlerForTest(t, db, 2)
	_, first := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=0",
	)
	if first.Complete || first.Generation != 3 || first.Cursor != 2 {
		t.Fatalf("first page = %+v", first)
	}

	// A revocation committed between pages advances the live generation, but
	// the continuation remains frozen at the generation authenticated on page 1.
	db.seeds = append(db.seeds,
		revocationSeed{jti: canonicalRevocationTestJTI(4), sequence: 4})
	db.generation = 4
	_, continuation := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=2&generation=3",
	)
	if !continuation.Complete || continuation.Generation != 3 ||
		continuation.Cursor != 3 || len(continuation.RevokedJTIs) != 1 ||
		continuation.RevokedJTIs[0].Sequence != 3 {
		t.Fatalf("frozen continuation = %+v", continuation)
	}

	_, nextRefresh := callRevocationSnapshot(
		t, handler, signer, "/api/v1/license/revocation-snapshot?since=3",
	)
	if !nextRefresh.Complete || nextRefresh.Generation != 4 ||
		len(nextRefresh.RevokedJTIs) != 1 || nextRefresh.RevokedJTIs[0].Sequence != 4 {
		t.Fatalf("next refresh did not observe concurrent revocation: %+v", nextRefresh)
	}
}

func TestRevokedJTIsIssuerIgnoresCallerHostAndOrigin(t *testing.T) {
	db := &revocationTestDB{generation: 0, scanErrAt: -1}
	handler, signer := revocationHandlerForTest(t, db, 10)
	if err := signer.ConfigureRevocationEnvironment("staging"); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(
		http.MethodGet,
		"https://attacker-controlled.example/api/v1/license/revocation-snapshot?since=0",
		nil,
	)
	req.Header.Set("Origin", "https://attacker-controlled.example")
	rec := httptest.NewRecorder()
	handler.RevocationSnapshot(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var response struct {
		SnapshotJWT string `json:"snapshot_jwt"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(response.SnapshotJWT, ".")
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var snapshot license.RevocationSnapshot
	if err := json.Unmarshal(payloadBytes, &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Issuer != "https://staging-api.metricguard.io" {
		t.Fatalf("issuer=%q; request Host/Origin must not select authority", snapshot.Issuer)
	}
}

func TestRevokedJTIsNeverSignsPartialDatabaseResults(t *testing.T) {
	forced := errors.New("forced database failure")
	cases := []struct {
		name string
		db   *revocationTestDB
	}{
		{
			"generation query error",
			&revocationTestDB{generationErr: forced, scanErrAt: -1},
		},
		{
			"page query error",
			&revocationTestDB{generation: 2, queryErr: forced, scanErrAt: -1},
		},
		{
			"second row scan error after partial read",
			&revocationTestDB{
				generation: 2,
				scanErrAt:  1,
				seeds: []revocationSeed{
					{jti: canonicalRevocationTestJTI(1), sequence: 1},
					{jti: canonicalRevocationTestJTI(2), sequence: 2},
				},
			},
		},
		{
			"rows terminal error after partial read",
			&revocationTestDB{
				generation: 2,
				scanErrAt:  -1,
				rowsErr:    forced,
				seeds: []revocationSeed{
					{jti: canonicalRevocationTestJTI(1), sequence: 1},
					{jti: canonicalRevocationTestJTI(2), sequence: 2},
				},
			},
		},
		{
			"noncanonical database jti",
			&revocationTestDB{
				generation: 1,
				scanErrAt:  -1,
				seeds: []revocationSeed{
					{jti: "legacy-unbounded-jti", sequence: 1},
				},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			handler, _ := revocationHandlerForTest(t, tc.db, 10)
			req := httptest.NewRequest(
				http.MethodGet, "/api/v1/license/revocation-snapshot?since=0", nil,
			)
			rec := httptest.NewRecorder()
			handler.RevocationSnapshot(rec, req)
			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}
			if strings.Contains(rec.Body.String(), "snapshot_jwt") {
				t.Fatalf("partial database result was signed: %s", rec.Body.String())
			}
		})
	}
}

func TestRevokedJTIsRejectsRegressiveOrMalformedPagination(t *testing.T) {
	cases := []struct {
		path string
		want int
	}{
		{"?since=not-an-int", http.StatusBadRequest},
		{"?since=-1", http.StatusBadRequest},
		{"?since=1&since=2", http.StatusBadRequest},
		{"?generation=1", http.StatusBadRequest},
		{"?since=3&generation=2", http.StatusBadRequest},
		{"?since=6", http.StatusConflict},
		{"?since=2&generation=6", http.StatusConflict},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			db := &revocationTestDB{generation: 5, scanErrAt: -1}
			handler, _ := revocationHandlerForTest(t, db, 2)
			req := httptest.NewRequest(
				http.MethodGet, "/api/v1/license/revocation-snapshot"+tc.path, nil,
			)
			rec := httptest.NewRecorder()
			handler.RevocationSnapshot(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status=%d want=%d body=%s", rec.Code, tc.want, rec.Body.String())
			}
			if strings.Contains(rec.Body.String(), "snapshot_jwt") {
				t.Fatalf("invalid pagination was signed: %s", rec.Body.String())
			}
		})
	}
}

func TestRevokedJTIsPreservesLegacyTimestampContract(t *testing.T) {
	base := time.Unix(100, 0).UTC()
	db := &revocationTestDB{
		scanErrAt: -1,
		seeds: []revocationSeed{
			{jti: canonicalRevocationTestJTI(1), revokedAt: base},
			{jti: canonicalRevocationTestJTI(2), revokedAt: base.Add(time.Second)},
			{jti: canonicalRevocationTestJTI(3), revokedAt: base.Add(2 * time.Second)},
		},
	}
	handler, _ := revocationHandlerForTest(t, db, 10)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/license/revoked-jtis?since=100", nil)
	rec := httptest.NewRecorder()
	handler.RevokedJTIs(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control=%q", rec.Header().Get("Cache-Control"))
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"revoked", "count", "newest", "truncated"} {
		if body[key] == nil {
			t.Fatalf("legacy response missing %q: %s", key, rec.Body.String())
		}
	}
	if len(body) != 4 || body["snapshot_jwt"] != nil {
		t.Fatalf("legacy response keys drifted: %s", rec.Body.String())
	}
	var entries []map[string]json.RawMessage
	if err := json.Unmarshal(body["revoked"], &entries); err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("entries=%d body=%s", len(entries), rec.Body.String())
	}
	for _, entry := range entries {
		if len(entry) != 2 || entry["jti"] == nil || entry["revoked_at"] == nil {
			t.Fatalf("legacy entry schema drifted: %#v", entry)
		}
	}
	var count int
	var newest int64
	var truncated bool
	_ = json.Unmarshal(body["count"], &count)
	_ = json.Unmarshal(body["newest"], &newest)
	_ = json.Unmarshal(body["truncated"], &truncated)
	if count != 2 || newest != 102 || truncated {
		t.Fatalf("count=%d newest=%d truncated=%v", count, newest, truncated)
	}
	if len(db.queries) != 1 || !strings.Contains(db.queries[0], "revoked_at > $1") ||
		!strings.Contains(db.queries[0], "ORDER BY revoked_at ASC") {
		t.Fatalf("legacy query drifted: %#v", db.queries)
	}
	if got := db.queryArgs[0][0].(time.Time); !got.Equal(base) {
		t.Fatalf("since arg=%s want=%s", got, base)
	}
	if got := db.queryArgs[0][1].(int); got != 10000 {
		t.Fatalf("limit=%d want=10000", got)
	}
}

func TestRevokedJTIsLegacyEmptyPageIsArrayAndPreservesCursor(t *testing.T) {
	db := &revocationTestDB{scanErrAt: -1}
	handler, _ := revocationHandlerForTest(t, db, 10)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/license/revoked-jtis?since=123", nil)
	rec := httptest.NewRecorder()
	handler.RevokedJTIs(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var body struct {
		Revoked   []json.RawMessage `json:"revoked"`
		Count     int               `json:"count"`
		Newest    int64             `json:"newest"`
		Truncated bool              `json:"truncated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Revoked == nil || len(body.Revoked) != 0 || body.Count != 0 ||
		body.Newest != 123 || body.Truncated {
		t.Fatalf("empty legacy page drifted: %s", rec.Body.String())
	}
}

func TestRevokedJTIsLegacyNeverReturnsPartialDatabaseResults(t *testing.T) {
	forced := errors.New("forced legacy database failure")
	cases := map[string]*revocationTestDB{
		"query": {queryErr: forced, scanErrAt: -1},
		"scan": {
			scanErrAt: 0,
			seeds:     []revocationSeed{{jti: canonicalRevocationTestJTI(1), revokedAt: time.Unix(1, 0)}},
		},
		"rows": {
			scanErrAt: -1, rowsErr: forced,
			seeds: []revocationSeed{{jti: canonicalRevocationTestJTI(1), revokedAt: time.Unix(1, 0)}},
		},
	}
	for name, db := range cases {
		t.Run(name, func(t *testing.T) {
			handler, _ := revocationHandlerForTest(t, db, 10)
			rec := httptest.NewRecorder()
			handler.RevokedJTIs(rec,
				httptest.NewRequest(http.MethodGet, "/api/v1/license/revoked-jtis?since=0", nil))
			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}
			if strings.Contains(rec.Body.String(), `"revoked"`) {
				t.Fatalf("partial legacy page escaped: %s", rec.Body.String())
			}
		})
	}
}

func TestRevokedJTIsLegacyExactCapSetsTruncated(t *testing.T) {
	seeds := make([]revocationSeed, 10000)
	for i := range seeds {
		seeds[i] = revocationSeed{
			jti:       canonicalRevocationTestJTI(int64(i + 1)),
			revokedAt: time.Unix(int64(i+1), 0).UTC(),
		}
	}
	db := &revocationTestDB{scanErrAt: -1, seeds: seeds}
	handler, _ := revocationHandlerForTest(t, db, 10)
	rec := httptest.NewRecorder()
	handler.RevokedJTIs(rec,
		httptest.NewRequest(http.MethodGet, "/api/v1/license/revoked-jtis?since=0", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var body struct {
		Count     int  `json:"count"`
		Truncated bool `json:"truncated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Count != 10000 || !body.Truncated {
		t.Fatalf("count=%d truncated=%v", body.Count, body.Truncated)
	}
}

func equalInt64s(a, b []int64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
