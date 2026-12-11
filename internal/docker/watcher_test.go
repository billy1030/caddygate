package docker

import (
	"testing"
)

func TestParseCaddyLabels(t *testing.T) {
	labels := map[string]string{
		"caddy":                  "app.example.com, www.example.com",
		"caddy.reverse_proxy":    "{{upstreams 3000}}",
		"caddy.tls":              "internal",
		"caddy.encode":           "gzip zstd",
		"caddy_1":                "api.example.com",
		"caddy_1.reverse_proxy":  "{{upstreams http 8080}}",
		"unrelated.label":        "ignored",
	}

	routes := ParseCaddyLabels("my-web", "demo:web", "my-web", "172.18.0.5", []int{3000, 8080}, labels, "caddy")
	if len(routes) != 2 {
		t.Fatalf("expected 2 routes, got %d", len(routes))
	}

	r0 := routes[0]
	if len(r0.Domains) != 2 || r0.Domains[0] != "app.example.com" || r0.Domains[1] != "www.example.com" {
		t.Errorf("unexpected domains for r0: %v", r0.Domains)
	}
	if r0.Upstream != "my-web:3000" {
		t.Errorf("expected upstream my-web:3000, got %q", r0.Upstream)
	}
	if r0.TLS != "internal" {
		t.Errorf("expected tls internal, got %q", r0.TLS)
	}
	if len(r0.Directives) != 1 || r0.Directives[0] != "encode gzip zstd" {
		t.Errorf("unexpected directives: %v", r0.Directives)
	}

	r1 := routes[1]
	if len(r1.Domains) != 1 || r1.Domains[0] != "api.example.com" {
		t.Errorf("unexpected domains for r1: %v", r1.Domains)
	}
	if r1.Upstream != "http://my-web:8080" {
		t.Errorf("expected upstream http://my-web:8080, got %q", r1.Upstream)
	}
}
