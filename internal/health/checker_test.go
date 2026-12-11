package health

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/caddydock/caddydock/internal/store"
)

func TestProbeHostUpAndDown(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	upHost := store.ProxyHost{
		ID:        "h1",
		Name:      "Reachable",
		Enabled:   true,
		Upstreams: []string{strings.TrimPrefix(ts.URL, "http://")},
	}
	resUp := probeHost(context.Background(), upHost, map[string]string{})
	if resUp.Status != "up" {
		t.Fatalf("expected status=up, got %+v", resUp)
	}

	downHost := store.ProxyHost{
		ID:        "h2",
		Name:      "Unreachable",
		Enabled:   true,
		Upstreams: []string{"127.0.0.1:1"},
	}
	resDown := probeHost(context.Background(), downHost, map[string]string{})
	if resDown.Status != "down" {
		t.Fatalf("expected status=down, got %+v", resDown)
	}
}
