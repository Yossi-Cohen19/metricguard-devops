package handler

import (
	"strings"
	"testing"
)

// P5-ADMIN-011 (Batch D): every admin mutation requires a client-minted
// action_id (idempotency key) and a non-empty reason. validateMutationCommon
// is the pure guard, unit-tested without a DB.
func TestValidateMutationCommon(t *testing.T) {
	const validID = "11111111-2222-3333-4444-555555555555"
	cases := []struct {
		name     string
		actionID string
		reason   string
		wantErr  bool
	}{
		{"valid", validID, "customer requested disable", false},
		{"empty action_id", "", "reason", true},
		{"whitespace action_id", "   ", "reason", true},
		{"too-short action_id", "abc", "reason", true},
		{"empty reason", validID, "", true},
		{"whitespace reason", validID, "   ", true},
		{"reason too long", validID, strings.Repeat("x", 1001), true},
		{"reason at max", validID, strings.Repeat("x", 1000), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateMutationCommon(tc.actionID, tc.reason)
			if tc.wantErr && err == nil {
				t.Fatalf("expected error, got nil")
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("expected no error, got %v", err)
			}
		})
	}
}
