package api

import (
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strings"

	coreruleset "github.com/corazawaf/coraza-coreruleset/v4"
	"github.com/go-chi/chi/v5"
)

type owaspRuleSummary struct {
	ID       string   `json:"id"`
	Phase    string   `json:"phase,omitempty"`
	Msg      string   `json:"msg,omitempty"`
	Severity string   `json:"severity,omitempty"`
	Tags     []string `json:"tags,omitempty"`
}

type owaspRuleFileSummary struct {
	File      string             `json:"file"`
	Category  string             `json:"category"`
	RuleCount int                `json:"rule_count"`
	Rules     []owaspRuleSummary `json:"rules"`
}

var (
	reRuleID       = regexp.MustCompile(`id:(\d+)`)
	reRulePhase    = regexp.MustCompile(`phase:(\d+)`)
	reRuleMsg      = regexp.MustCompile(`msg:'([^']+)'`)
	reRuleSeverity = regexp.MustCompile(`severity:'([^']+)'`)
	reRuleTag      = regexp.MustCompile(`tag:'([^']+)'`)
)

func parseSecRules(content string) []owaspRuleSummary {
	// Join backslash-continued lines into single logical rule blocks
	rawLines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	var logical []string
	var cur strings.Builder
	for _, line := range rawLines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			if cur.Len() > 0 {
				logical = append(logical, cur.String())
				cur.Reset()
			}
			continue
		}
		if strings.HasSuffix(trimmed, `\`) {
			cur.WriteString(strings.TrimSuffix(trimmed, `\`))
			cur.WriteByte(' ')
			continue
		}
		cur.WriteString(trimmed)
		logical = append(logical, cur.String())
		cur.Reset()
	}
	if cur.Len() > 0 {
		logical = append(logical, cur.String())
	}

	rules := make([]owaspRuleSummary, 0)
	for _, stmt := range logical {
		if !strings.HasPrefix(stmt, "SecRule ") && !strings.HasPrefix(stmt, "SecAction ") {
			continue
		}
		idMatch := reRuleID.FindStringSubmatch(stmt)
		if len(idMatch) < 2 {
			continue
		}
		r := owaspRuleSummary{ID: idMatch[1]}
		if m := reRulePhase.FindStringSubmatch(stmt); len(m) >= 2 {
			r.Phase = m[1]
		}
		if m := reRuleMsg.FindStringSubmatch(stmt); len(m) >= 2 {
			r.Msg = m[1]
		}
		if m := reRuleSeverity.FindStringSubmatch(stmt); len(m) >= 2 {
			r.Severity = m[1]
		}
		for _, tm := range reRuleTag.FindAllStringSubmatch(stmt, -1) {
			if len(tm) >= 2 {
				r.Tags = append(r.Tags, tm[1])
			}
		}
		rules = append(rules, r)
	}
	return rules
}

func categoryFromFilename(name string) string {
	s := strings.TrimSuffix(name, ".conf")
	s = strings.TrimPrefix(s, "REQUEST-")
	s = strings.TrimPrefix(s, "RESPONSE-")
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		s = s[idx+1:]
	}
	return strings.ReplaceAll(s, "-", " ")
}

func (s *Server) handleListOWASPRules(w http.ResponseWriter, r *http.Request) {
	entries, err := fs.ReadDir(coreruleset.FS, "@owasp_crs")
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to read embedded OWASP CRS: "+err.Error())
		return
	}

	files := make([]owaspRuleFileSummary, 0, len(entries))
	totalRules := 0
	for _, ent := range entries {
		if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".conf") {
			continue
		}
		raw, err := fs.ReadFile(coreruleset.FS, path.Join("@owasp_crs", ent.Name()))
		if err != nil {
			continue
		}
		parsed := parseSecRules(string(raw))
		totalRules += len(parsed)
		files = append(files, owaspRuleFileSummary{
			File:      ent.Name(),
			Category:  categoryFromFilename(ent.Name()),
			RuleCount: len(parsed),
			Rules:     parsed,
		})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].File < files[j].File })

	writeJSON(w, http.StatusOK, map[string]any{
		"total_files": len(files),
		"total_rules": totalRules,
		"files":       files,
	})
}

func (s *Server) handleGetOWASPRuleFile(w http.ResponseWriter, r *http.Request) {
	name := path.Base(strings.TrimSpace(chi.URLParam(r, "file")))
	if !strings.HasSuffix(name, ".conf") {
		writeErr(w, http.StatusBadRequest, "invalid OWASP rule filename")
		return
	}
	raw, err := fs.ReadFile(coreruleset.FS, path.Join("@owasp_crs", name))
	if err != nil {
		writeErr(w, http.StatusNotFound, "OWASP CRS rule file not found")
		return
	}
	parsed := parseSecRules(string(raw))
	writeJSON(w, http.StatusOK, map[string]any{
		"file":       name,
		"category":   categoryFromFilename(name),
		"rule_count": len(parsed),
		"rules":      parsed,
		"raw":        string(raw),
	})
}
