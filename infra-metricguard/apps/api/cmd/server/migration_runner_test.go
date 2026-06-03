// Audit batch rank=33 (R934-followup infra-metricguard audit, HIGH).
//
// Unit coverage for the NO TRANSACTION marker detector. The runner itself
// is exercised in the migrate Job at deploy time (and indirectly by every
// boot of the API in dev), but the detector's contract is the part that
// matters: filename suffix `_nontx.sql` or first non-empty line equal to
// `-- metricguard:no-transaction` (case-insensitive). Anything else stays
// on the tx-wrapped path.

package main

import "testing"

func TestIsNoTransactionMigration(t *testing.T) {
	cases := []struct {
		name string
		file string
		body string
		want bool
	}{
		{
			name: "filename suffix _nontx.sql",
			file: "025_metric_index_concurrently_nontx.sql",
			body: "CREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "exact marker, first line",
			file: "025_create_findings_index.sql",
			body: "-- metricguard:no-transaction\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "marker case-insensitive",
			file: "025_create_findings_index.sql",
			body: "-- METRICGUARD:NO-TRANSACTION\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "marker after blank line",
			file: "025_create_findings_index.sql",
			body: "\n\n-- metricguard:no-transaction\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "normal SQL file",
			file: "024_findings_label_name.sql",
			body: "ALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';",
			want: false,
		},
		{
			name: "marker buried after real SQL line",
			file: "024_findings_label_name.sql",
			body: "ALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';\n-- metricguard:no-transaction\n",
			want: false,
		},
		{
			name: "comment that isn't the marker",
			file: "024_findings_label_name.sql",
			body: "-- adds findings.label_name\nALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';",
			want: false,
		},
		{
			name: "empty file",
			file: "024_findings_label_name.sql",
			body: "",
			want: false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := isNoTransactionMigration(tc.file, []byte(tc.body))
			if got != tc.want {
				t.Fatalf("isNoTransactionMigration(%q, …)=%v, want %v", tc.file, got, tc.want)
			}
		})
	}
}
