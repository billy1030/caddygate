package health

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/billy1030/caddygate/internal/docker"
	"github.com/billy1030/caddygate/internal/store"
)

// UpstreamStatus reports reachability of a single upstream target.
type UpstreamStatus struct {
	Target    string `json:"target"`
	Up        bool   `json:"up"`
	LatencyMs int64  `json:"latency_ms"`
	StatusCode int   `json:"status_code,omitempty"`
	Error     string `json:"error,omitempty"`
}

// HostHealth aggregates upstream reachability and Docker container state for a ProxyHost.
type HostHealth struct {
	HostID      string           `json:"host_id"`
	Status      string           `json:"status"` // "up", "degraded", "down", "disabled", "redirect"
	DockerState string           `json:"docker_state,omitempty"`
	LatencyMs   int64            `json:"latency_ms,omitempty"`
	CheckedAt   time.Time        `json:"checked_at"`
	Upstreams   []UpstreamStatus `json:"upstreams"`
}

// Checker probes proxy host upstreams and cross-references Docker container states.
type Checker struct {
	store  *store.Store
	docker *docker.Watcher

	mu      sync.RWMutex
	results map[string]HostHealth
}

func NewChecker(st *store.Store, dw *docker.Watcher) *Checker {
	return &Checker{
		store:   st,
		docker:  dw,
		results: map[string]HostHealth{},
	}
}

// Snapshot returns the latest cached health map (hostID -> HostHealth).
func (c *Checker) Snapshot() map[string]HostHealth {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := make(map[string]HostHealth, len(c.results))
	for k, v := range c.results {
		out[k] = v
	}
	return out
}

// Run periodically probes all configured proxy hosts every interval.
func (c *Checker) Run(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 15 * time.Second
	}
	_, _ = c.CheckAll(ctx)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = c.CheckAll(ctx)
		}
	}
}

// CheckAll probes all proxy hosts concurrently and updates the cache.
func (c *Checker) CheckAll(ctx context.Context) (map[string]HostHealth, error) {
	hosts, err := c.store.ListProxyHosts(ctx)
	if err != nil {
		return nil, err
	}

	// Build container lookup by name (for Docker state cross-reference)
	containerStates := map[string]string{}
	if c.docker != nil {
		for _, ctr := range c.docker.Containers() {
			containerStates[ctr.Name] = ctr.State
		}
	}

	results := make(map[string]HostHealth, len(hosts))
	var mu sync.Mutex
	var wg sync.WaitGroup

	for _, h := range hosts {
		host := h
		wg.Add(1)
		go func() {
			defer wg.Done()
			hh := probeHost(ctx, host, containerStates)
			mu.Lock()
			results[host.ID] = hh
			mu.Unlock()
		}()
	}
	wg.Wait()

	c.mu.Lock()
	c.results = results
	c.mu.Unlock()
	return results, nil
}

func probeHost(ctx context.Context, h store.ProxyHost, containerStates map[string]string) HostHealth {
	now := time.Now().UTC()
	hh := HostHealth{
		HostID:    h.ID,
		CheckedAt: now,
		Upstreams: []UpstreamStatus{},
	}

	// Match Docker container state if known
	if h.DockerContainer != "" {
		if st, ok := containerStates[h.DockerContainer]; ok {
			hh.DockerState = st
		}
	} else if len(h.Upstreams) > 0 {
		hostPart := extractHost(h.Upstreams[0])
		if st, ok := containerStates[hostPart]; ok {
			hh.DockerState = st
		}
	}

	if !h.Enabled {
		hh.Status = "disabled"
		return hh
	}
	if h.Redirect != nil && h.Redirect.Enabled {
		hh.Status = "redirect"
		return hh
	}

	targets := append([]string{}, h.Upstreams...)
	for _, pr := range h.PathRoutes {
		targets = append(targets, pr.Upstreams...)
	}
	if len(targets) == 0 {
		hh.Status = "down"
		return hh
	}

	upCount := 0
	var minLatency int64 = -1

	for _, t := range targets {
		us := probeTarget(ctx, t, h.HealthCheckPath, h.InsecureSkipVerify)
		hh.Upstreams = append(hh.Upstreams, us)
		if us.Up {
			upCount++
			if minLatency < 0 || us.LatencyMs < minLatency {
				minLatency = us.LatencyMs
			}
		}
	}

	if minLatency >= 0 {
		hh.LatencyMs = minLatency
	}
	switch {
	case upCount == len(targets):
		hh.Status = "up"
	case upCount > 0:
		hh.Status = "degraded"
	default:
		hh.Status = "down"
	}
	return hh
}

func probeTarget(ctx context.Context, target, healthPath string, skipVerify bool) UpstreamStatus {
	start := time.Now()
	probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	// If healthPath is configured, perform an HTTP GET probe
	if healthPath != "" {
		rawURL := target
		if !strings.Contains(rawURL, "://") {
			rawURL = "http://" + rawURL
		}
		rawURL = strings.TrimRight(rawURL, "/") + "/" + strings.TrimLeft(healthPath, "/")
		client := &http.Client{
			Timeout: 2 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: skipVerify}, //nolint:gosec
			},
		}
		req, err := http.NewRequestWithContext(probeCtx, http.MethodGet, rawURL, nil)
		if err != nil {
			return UpstreamStatus{Target: target, Up: false, LatencyMs: time.Since(start).Milliseconds(), Error: err.Error()}
		}
		resp, err := client.Do(req)
		if err != nil {
			return UpstreamStatus{Target: target, Up: false, LatencyMs: time.Since(start).Milliseconds(), Error: err.Error()}
		}
		_ = resp.Body.Close()
		up := resp.StatusCode < 500
		errMsg := ""
		if !up {
			errMsg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return UpstreamStatus{
			Target:     target,
			Up:         up,
			LatencyMs:  time.Since(start).Milliseconds(),
			StatusCode: resp.StatusCode,
			Error:      errMsg,
		}
	}

	// Default: fast TCP dial to host:port
	addr := normalizeDialAddr(target)
	var d net.Dialer
	conn, err := d.DialContext(probeCtx, "tcp", addr)
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		return UpstreamStatus{Target: target, Up: false, LatencyMs: elapsed, Error: err.Error()}
	}
	_ = conn.Close()
	return UpstreamStatus{Target: target, Up: true, LatencyMs: elapsed}
}

func normalizeDialAddr(target string) string {
	raw := target
	defaultPort := "80"
	if strings.HasPrefix(raw, "https://") {
		defaultPort = "443"
	}
	if !strings.Contains(raw, "://") {
		raw = "http://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return target
	}
	if u.Port() == "" {
		return net.JoinHostPort(u.Hostname(), defaultPort)
	}
	return u.Host
}

func extractHost(target string) string {
	raw := target
	if !strings.Contains(raw, "://") {
		raw = "http://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return target
	}
	return u.Hostname()
}
