package docker

import (
	"context"
	"fmt"
	"log"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/events"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/client"
)

// ContainerInfo represents a discovered Docker container and any parsed caddy labels.
type ContainerInfo struct {
	ID             string            `json:"id"`
	ShortID        string            `json:"short_id"`
	Name           string            `json:"name"`
	Image          string            `json:"image"`
	State          string            `json:"state"`
	Status         string            `json:"status"`
	MatchKey       string            `json:"match_key"` // compose "project:service" or container name
	Networks       map[string]string `json:"networks"`  // network name -> IP
	ExposedPorts   []int             `json:"exposed_ports"`
	CaddyLabels    map[string]string `json:"caddy_labels"`
	ParsedRoutes   []LabelRoute      `json:"parsed_routes"`
}

// LabelRoute represents a site block parsed from caddy-docker-proxy compatible labels.
type LabelRoute struct {
	ContainerName string            `json:"container_name"`
	MatchKey      string            `json:"match_key"`
	Domains       []string          `json:"domains"`
	Upstream      string            `json:"upstream"`
	TLS           string            `json:"tls,omitempty"`
	Directives    []string          `json:"directives,omitempty"`
	RawLabels     map[string]string `json:"raw_labels"`
}

// Watcher monitors the Docker Engine for container state changes and caches discovered containers.
type Watcher struct {
	cli         *client.Client
	labelPrefix string

	mu         sync.RWMutex
	available  bool
	lastError  string
	containers []ContainerInfo
	onChange   func()
}

// NewWatcher initializes a Docker Engine client (honoring DOCKER_HOST if set).
func NewWatcher(labelPrefix string, onChange func()) *Watcher {
	if labelPrefix == "" {
		labelPrefix = "caddy"
	}
	w := &Watcher{
		labelPrefix: labelPrefix,
		onChange:    onChange,
		containers:  []ContainerInfo{},
	}

	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		w.lastError = err.Error()
		return w
	}
	w.cli = cli
	return w
}

// Status reports Docker Engine connectivity.
type Status struct {
	Available      bool   `json:"available"`
	ContainerCount int    `json:"container_count"`
	Error          string `json:"error,omitempty"`
}

func (w *Watcher) Status() Status {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return Status{
		Available:      w.available,
		ContainerCount: len(w.containers),
		Error:          w.lastError,
	}
}

// Containers returns a snapshot of the currently discovered containers.
func (w *Watcher) Containers() []ContainerInfo {
	w.mu.RLock()
	defer w.mu.RUnlock()
	out := make([]ContainerInfo, len(w.containers))
	copy(out, w.containers)
	return out
}

// LabelRoutes extracts all parsed caddy-docker-proxy routes from running containers.
func (w *Watcher) LabelRoutes() []LabelRoute {
	w.mu.RLock()
	defer w.mu.RUnlock()
	var routes []LabelRoute
	for _, c := range w.containers {
		if c.State != "running" {
			continue
		}
		routes = append(routes, c.ParsedRoutes...)
	}
	return routes
}

// Refresh queries Docker for all containers and updates the in-memory cache.
func (w *Watcher) Refresh(ctx context.Context) error {
	if w.cli == nil {
		return fmt.Errorf("docker client not initialized: %s", w.lastError)
	}

	pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if _, err := w.cli.Ping(pingCtx); err != nil {
		// On Windows with Docker Desktop, the active context often uses dockerDesktopLinuxEngine
		// instead of the legacy docker_engine pipe when DOCKER_HOST is unset.
		if runtime.GOOS == "windows" && os.Getenv("DOCKER_HOST") == "" {
			if alt, altErr := client.NewClientWithOpts(
				client.WithHost("npipe:////./pipe/dockerDesktopLinuxEngine"),
				client.WithAPIVersionNegotiation(),
			); altErr == nil {
				altPingCtx, altCancel := context.WithTimeout(ctx, 2*time.Second)
				_, pingAltErr := alt.Ping(altPingCtx)
				altCancel()
				if pingAltErr == nil {
					_ = w.cli.Close()
					w.cli = alt
					err = nil
				} else {
					_ = alt.Close()
				}
			}
		}
		if err != nil {
			w.mu.Lock()
			w.available = false
			w.lastError = err.Error()
			w.mu.Unlock()
			return err
		}
	}

	list, err := w.cli.ContainerList(ctx, container.ListOptions{All: true})
	if err != nil {
		w.mu.Lock()
		w.available = false
		w.lastError = err.Error()
		w.mu.Unlock()
		return err
	}

	infos := make([]ContainerInfo, 0, len(list))
	for _, c := range list {
		name := ""
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		shortID := c.ID
		if len(shortID) > 12 {
			shortID = shortID[:12]
		}

		matchKey := name
		if proj, ok := c.Labels["com.docker.compose.project"]; ok {
			if svc, ok2 := c.Labels["com.docker.compose.service"]; ok2 {
				matchKey = proj + ":" + svc
			}
		}

		nets := map[string]string{}
		firstIP := ""
		if c.NetworkSettings != nil {
			for netName, netCfg := range c.NetworkSettings.Networks {
				if netCfg != nil {
					nets[netName] = netCfg.IPAddress
					if firstIP == "" && netCfg.IPAddress != "" {
						firstIP = netCfg.IPAddress
					}
				}
			}
		}

		portSet := map[int]struct{}{}
		for _, p := range c.Ports {
			if p.PrivatePort > 0 {
				portSet[int(p.PrivatePort)] = struct{}{}
			}
		}
		ports := make([]int, 0, len(portSet))
		for p := range portSet {
			ports = append(ports, p)
		}
		sort.Ints(ports)

		caddyLabels := map[string]string{}
		for k, v := range c.Labels {
			if k == w.labelPrefix || strings.HasPrefix(k, w.labelPrefix+".") || strings.HasPrefix(k, w.labelPrefix+"_") {
				caddyLabels[k] = v
			}
		}

		targetHost := name
		if targetHost == "" {
			targetHost = firstIP
		}
		parsed := ParseCaddyLabels(name, matchKey, targetHost, firstIP, ports, caddyLabels, w.labelPrefix)

		infos = append(infos, ContainerInfo{
			ID:           c.ID,
			ShortID:      shortID,
			Name:         name,
			Image:        c.Image,
			State:        c.State,
			Status:       c.Status,
			MatchKey:     matchKey,
			Networks:     nets,
			ExposedPorts: ports,
			CaddyLabels:  caddyLabels,
			ParsedRoutes: parsed,
		})
	}

	sort.Slice(infos, func(i, j int) bool {
		return infos[i].Name < infos[j].Name
	})

	w.mu.Lock()
	w.available = true
	w.lastError = ""
	w.containers = infos
	w.mu.Unlock()
	return nil
}

// Run starts the background Docker event loop (debounced) to keep state in sync.
func (w *Watcher) Run(ctx context.Context) {
	if err := w.Refresh(ctx); err != nil {
		log.Printf("[docker] initial refresh skipped/failed: %v", err)
	} else if w.onChange != nil {
		w.onChange()
	}

	for {
		if ctx.Err() != nil {
			return
		}
		if w.cli == nil {
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Second):
				continue
			}
		}

		f := filters.NewArgs()
		f.Add("type", "container")
		f.Add("event", "start")
		f.Add("event", "stop")
		f.Add("event", "die")
		f.Add("event", "destroy")
		f.Add("event", "rename")

		msgCh, errCh := w.cli.Events(ctx, events.ListOptions{Filters: f})
		var debounce *time.Timer

		trigger := func() {
			if debounce != nil {
				debounce.Stop()
			}
			debounce = time.AfterFunc(400*time.Millisecond, func() {
				if err := w.Refresh(ctx); err != nil {
					log.Printf("[docker] refresh error: %v", err)
					return
				}
				if w.onChange != nil {
					w.onChange()
				}
			})
		}

	eventLoop:
		for {
			select {
			case <-ctx.Done():
				return
			case _, ok := <-msgCh:
				if !ok {
					break eventLoop
				}
				trigger()
			case err, ok := <-errCh:
				if !ok {
					break eventLoop
				}
				if err != nil && ctx.Err() == nil {
					w.mu.Lock()
					w.available = false
					w.lastError = err.Error()
					w.mu.Unlock()
					log.Printf("[docker] event stream error (retrying in 10s): %v", err)
				}
				break eventLoop
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
			_ = w.Refresh(ctx)
		}
	}
}

// ParseCaddyLabels parses lucaslorentz/caddy-docker-proxy style labels:
//   - caddy=app.example.com
//   - caddy.reverse_proxy={{upstreams 8080}}
//   - caddy.tls=internal
//   - caddy_0=api.example.com, caddy_0.reverse_proxy={{upstreams 3000}}
func ParseCaddyLabels(
	containerName, matchKey, targetHost, firstIP string,
	exposedPorts []int,
	labels map[string]string,
	prefix string,
) []LabelRoute {
	if len(labels) == 0 {
		return nil
	}

	// Group labels by root prefix: "caddy", "caddy_0", "caddy_1", etc.
	groups := map[string]map[string]string{}
	for k, v := range labels {
		var groupKey, subKey string
		if dot := strings.IndexByte(k, '.'); dot >= 0 {
			groupKey = k[:dot]
			subKey = k[dot+1:]
		} else {
			groupKey = k
			subKey = ""
		}
		if groupKey != prefix && !strings.HasPrefix(groupKey, prefix+"_") {
			continue
		}
		if groups[groupKey] == nil {
			groups[groupKey] = map[string]string{}
		}
		groups[groupKey][subKey] = v
	}

	keys := make([]string, 0, len(groups))
	for k := range groups {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var routes []LabelRoute
	for _, gk := range keys {
		g := groups[gk]
		domainsRaw := strings.TrimSpace(g[""])
		if domainsRaw == "" {
			continue
		}
		domains := splitDomains(domainsRaw)
		if len(domains) == 0 {
			continue
		}

		upstream := resolveUpstream(g["reverse_proxy"], targetHost, firstIP, exposedPorts)
		tlsVal := strings.TrimSpace(g["tls"])

		var directives []string
		subKeys := make([]string, 0, len(g))
		for sk := range g {
			if sk == "" || sk == "reverse_proxy" || sk == "tls" {
				continue
			}
			subKeys = append(subKeys, sk)
		}
		sort.Strings(subKeys)
		for _, sk := range subKeys {
			val := strings.TrimSpace(g[sk])
			directiveName := strings.ReplaceAll(sk, ".", " ")
			if val != "" {
				directives = append(directives, fmt.Sprintf("%s %s", directiveName, val))
			} else {
				directives = append(directives, directiveName)
			}
		}

		rawCopy := map[string]string{}
		for sk, sv := range g {
			if sk == "" {
				rawCopy[gk] = sv
			} else {
				rawCopy[gk+"."+sk] = sv
			}
		}

		routes = append(routes, LabelRoute{
			ContainerName: containerName,
			MatchKey:      matchKey,
			Domains:       domains,
			Upstream:      upstream,
			TLS:           tlsVal,
			Directives:    directives,
			RawLabels:     rawCopy,
		})
	}
	return routes
}

func resolveUpstream(rpVal, targetHost, firstIP string, exposedPorts []int) string {
	host := targetHost
	if host == "" {
		host = firstIP
	}
	rpVal = strings.TrimSpace(rpVal)
	if rpVal == "" {
		port := 80
		if len(exposedPorts) > 0 {
			port = exposedPorts[0]
		}
		return fmt.Sprintf("%s:%d", host, port)
	}

	// Support caddy-docker-proxy template: {{upstreams 8080}} or {{upstreams http 8080}}
	if strings.Contains(rpVal, "{{upstreams") {
		inner := rpVal
		start := strings.Index(inner, "{{upstreams")
		end := strings.Index(inner, "}}")
		if start >= 0 && end > start {
			args := strings.Fields(inner[start+len("{{upstreams") : end])
			scheme := ""
			port := 80
			if len(exposedPorts) > 0 {
				port = exposedPorts[0]
			}
			for _, a := range args {
				if p, err := strconv.Atoi(a); err == nil {
					port = p
				} else if a == "http" || a == "https" || a == "h2c" {
					scheme = a + "://"
				}
			}
			return fmt.Sprintf("%s%s:%d", scheme, host, port)
		}
	}
	return rpVal
}

func splitDomains(raw string) []string {
	raw = strings.ReplaceAll(raw, ",", " ")
	fields := strings.Fields(raw)
	out := make([]string, 0, len(fields))
	for _, f := range fields {
		if f != "" {
			out = append(out, f)
		}
	}
	return out
}
