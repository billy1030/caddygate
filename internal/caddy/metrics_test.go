package caddy

import (
	"strings"
	"testing"
)

func TestParsePrometheusMetrics(t *testing.T) {
	sample := `
# HELP caddy_http_responses_total Total HTTP responses
caddy_http_responses_total{code="200",handler="reverse_proxy",method="GET",server="srv0"} 42
caddy_http_responses_total{code="404",handler="reverse_proxy",method="GET",server="srv0"} 3
caddy_http_responses_total{code="502",handler="reverse_proxy",method="GET",server="srv0"} 1
caddy_http_requests_in_flight{server="srv0"} 2
caddy_reverse_proxy_upstreams_healthy{upstream="app:3000"} 1
caddy_reverse_proxy_upstreams_healthy{upstream="db:5432"} 0
`
	m := ParsePrometheusMetrics(strings.NewReader(sample))
	if !m.Available {
		t.Fatal("expected metrics available")
	}
	if m.TotalRequests != 46 || m.Status2xx != 42 || m.Status4xx != 3 || m.Status5xx != 1 {
		t.Fatalf("unexpected request counts: %+v", m)
	}
	if m.InFlight != 2 {
		t.Fatalf("expected in_flight=2, got %v", m.InFlight)
	}
	if m.UpstreamsHealthy != 1 || m.UpstreamsTotal != 2 {
		t.Fatalf("expected 1/2 healthy upstreams, got %d/%d", m.UpstreamsHealthy, m.UpstreamsTotal)
	}
}
