package caddy

import (
	"bufio"
	"context"
	"net/http"
	"strconv"
	"strings"
)

// MetricsSummary holds parsed traffic & upstream health metrics from Caddy's /metrics endpoint.
type MetricsSummary struct {
	Available        bool    `json:"available"`
	TotalRequests    float64 `json:"total_requests"`
	Status2xx        float64 `json:"status_2xx"`
	Status3xx        float64 `json:"status_3xx"`
	Status4xx        float64 `json:"status_4xx"`
	Status5xx        float64 `json:"status_5xx"`
	InFlight         float64 `json:"in_flight"`
	UpstreamsHealthy int     `json:"upstreams_healthy"`
	UpstreamsTotal   int     `json:"upstreams_total"`
	Error            string  `json:"error,omitempty"`
}

// GetMetrics scrapes and parses Prometheus metrics from Caddy's /metrics endpoint.
func (c *Client) GetMetrics(ctx context.Context) MetricsSummary {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/metrics", nil)
	if err != nil {
		return MetricsSummary{Error: err.Error()}
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return MetricsSummary{Error: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return MetricsSummary{Error: "HTTP " + strconv.Itoa(resp.StatusCode)}
	}
	return ParsePrometheusMetrics(resp.Body)
}

// ParsePrometheusMetrics extracts key Caddy HTTP & reverse_proxy counters from Prometheus text exposition format.
func ParsePrometheusMetrics(r interface{ Read([]byte) (int, error) }) MetricsSummary {
	out := MetricsSummary{Available: true}
	var legacyTotal, legacy2, legacy3, legacy4, legacy5 float64
	var durTotal, dur2, dur3, dur4, dur5 float64

	scanner := bufio.NewScanner(r)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		metricSpec := fields[0]
		val, err := strconv.ParseFloat(fields[len(fields)-1], 64)
		if err != nil {
			continue
		}

		switch {
		case strings.HasPrefix(metricSpec, "caddy_http_responses_total"):
			legacyTotal += val
			addByCode(extractLabel(metricSpec, "code"), val, &legacy2, &legacy3, &legacy4, &legacy5)
		case strings.HasPrefix(metricSpec, "caddy_http_request_duration_seconds_count"):
			durTotal += val
			addByCode(extractLabel(metricSpec, "code"), val, &dur2, &dur3, &dur4, &dur5)
		case strings.HasPrefix(metricSpec, "caddy_http_requests_in_flight"):
			out.InFlight += val
		case strings.HasPrefix(metricSpec, "caddy_reverse_proxy_upstreams_healthy"):
			out.UpstreamsTotal++
			if val >= 1 {
				out.UpstreamsHealthy++
			}
		}
	}

	if legacyTotal > 0 {
		out.TotalRequests, out.Status2xx, out.Status3xx, out.Status4xx, out.Status5xx = legacyTotal, legacy2, legacy3, legacy4, legacy5
	} else {
		out.TotalRequests, out.Status2xx, out.Status3xx, out.Status4xx, out.Status5xx = durTotal, dur2, dur3, dur4, dur5
	}
	return out
}

func addByCode(code string, val float64, s2, s3, s4, s5 *float64) {
	switch {
	case strings.HasPrefix(code, "2"):
		*s2 += val
	case strings.HasPrefix(code, "3"):
		*s3 += val
	case strings.HasPrefix(code, "4"):
		*s4 += val
	case strings.HasPrefix(code, "5"):
		*s5 += val
	}
}

func extractLabel(metricSpec, key string) string {
	needle := key + `="`
	idx := strings.Index(metricSpec, needle)
	if idx < 0 {
		return ""
	}
	rest := metricSpec[idx+len(needle):]
	end := strings.IndexByte(rest, '"')
	if end < 0 {
		return ""
	}
	return rest[:end]
}
