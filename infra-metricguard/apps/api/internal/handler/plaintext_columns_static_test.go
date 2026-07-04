package handler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

func TestPlaintextSecretColumnsNotReferencedByProductionHandlerQueries(t *testing.T) {
	type forbiddenRef struct {
		file   string
		table  string
		column *regexp.Regexp
	}
	forbidden := []forbiddenRef{
		{
			file:   "onboarding.go",
			table:  "licenses",
			column: regexp.MustCompile(`\b(key|jwt_token)\b`),
		},
		{
			file:   "integrations.go",
			table:  "integration_configs",
			column: regexp.MustCompile(`\bconfig\b`),
		},
	}

	for _, ref := range forbidden {
		t.Run(ref.file, func(t *testing.T) {
			for _, query := range goStringLiteralsFromFile(t, ref.file) {
				flat := strings.Join(strings.Fields(query), " ")
				if !strings.Contains(flat, ref.table) {
					continue
				}
				if ref.column.MatchString(flat) {
					t.Fatalf("%s query still references removed plaintext column matching %s:\n%s",
						ref.file, ref.column.String(), query)
				}
			}
		})
	}
}

func goStringLiteralsFromFile(t *testing.T, path string) []string {
	t.Helper()
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
	if err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	var out []string
	ast.Inspect(f, func(n ast.Node) bool {
		lit, ok := n.(*ast.BasicLit)
		if !ok || lit.Kind != token.STRING {
			return true
		}
		s, err := strconv.Unquote(lit.Value)
		if err != nil {
			t.Fatalf("unquote string literal in %s: %v", path, err)
		}
		out = append(out, s)
		return true
	})
	return out
}
