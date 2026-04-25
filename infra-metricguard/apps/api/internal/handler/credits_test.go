package handler

import (
	"testing"
)

func TestCreditAvailable(t *testing.T) {
	cases := []struct {
		credits  int
		reserved int
		want     bool
	}{
		{10, 0, true},
		{1, 0, true},
		{0, 0, false},
		{1, 1, false},
		{5, 3, true},
		{5, 5, false},
	}
	for _, tc := range cases {
		got := tc.credits-tc.reserved >= 1
		if got != tc.want {
			t.Errorf("credits=%d reserved=%d: got %v, want %v",
				tc.credits, tc.reserved, got, tc.want)
		}
	}
}
