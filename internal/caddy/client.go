package caddy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Client interacts with Caddy's Admin API (default http://127.0.0.1:2019).
type Client struct {
	baseURL    string
	httpClient *http.Client
}

// NewClient creates a Caddy Admin API client.
func NewClient(adminURL string) *Client {
	return &Client{
		baseURL: strings.TrimRight(adminURL, "/"),
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
		},
	}
}

// Status returns basic connectivity info for the Caddy Admin API.
type Status struct {
	Reachable bool   `json:"reachable"`
	AdminURL  string `json:"admin_url"`
	Error     string `json:"error,omitempty"`
}

// CheckStatus verifies whether Caddy's Admin API is reachable.
func (c *Client) CheckStatus(ctx context.Context) Status {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/config/", nil)
	if err != nil {
		return Status{Reachable: false, AdminURL: c.baseURL, Error: err.Error()}
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return Status{Reachable: false, AdminURL: c.baseURL, Error: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return Status{Reachable: false, AdminURL: c.baseURL, Error: fmt.Sprintf("HTTP %d: %s", resp.StatusCode, string(body))}
	}
	return Status{Reachable: true, AdminURL: c.baseURL}
}

// AdaptResult holds the result of dry-run adapting a Caddyfile to Caddy JSON.
type AdaptResult struct {
	JSON     json.RawMessage `json:"json,omitempty"`
	Warnings []any           `json:"warnings,omitempty"`
	Error    string          `json:"error,omitempty"`
}

// Adapt validates a Caddyfile using Caddy's /adapt endpoint without applying it.
func (c *Client) Adapt(ctx context.Context, caddyfile string) (*AdaptResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/adapt", strings.NewReader(caddyfile))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "text/caddyfile")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("caddy adapt request: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	if resp.StatusCode >= 400 {
		var errPayload struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(body, &errPayload) == nil && errPayload.Error != "" {
			return &AdaptResult{Error: errPayload.Error}, fmt.Errorf("caddyfile invalid: %s", errPayload.Error)
		}
		return &AdaptResult{Error: string(body)}, fmt.Errorf("caddy adapt failed (HTTP %d): %s", resp.StatusCode, string(body))
	}

	var parsed struct {
		Result   json.RawMessage `json:"result"`
		Warnings []any           `json:"warnings"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return &AdaptResult{JSON: body}, nil
	}
	return &AdaptResult{
		JSON:     parsed.Result,
		Warnings: parsed.Warnings,
	}, nil
}

// Load applies a Caddyfile directly to Caddy via POST /load (zero-downtime reload).
func (c *Client) Load(ctx context.Context, caddyfile string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/load", strings.NewReader(caddyfile))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "text/caddyfile")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("caddy load request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		var errPayload struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(body, &errPayload) == nil && errPayload.Error != "" {
			return fmt.Errorf("caddy load failed: %s", errPayload.Error)
		}
		return fmt.Errorf("caddy load failed (HTTP %d): %s", resp.StatusCode, string(body))
	}
	return nil
}

// GetConfig returns the active Caddy JSON configuration.
func (c *Client) GetConfig(ctx context.Context) (json.RawMessage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/config/", nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("caddy get config HTTP %d: %s", resp.StatusCode, string(body))
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, body, "", "  "); err == nil {
		return json.RawMessage(pretty.Bytes()), nil
	}
	return json.RawMessage(body), nil
}

// StartProcess spawns a managed `caddy run` subprocess when CADDYDOCK_MANAGE_CADDY=true.
func StartProcess(ctx context.Context, binPath string) (*exec.Cmd, error) {
	cmd := exec.CommandContext(ctx, binPath, "run", "--resume")
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start caddy (%s): %w", binPath, err)
	}
	return cmd, nil
}
