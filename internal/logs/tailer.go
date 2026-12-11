package logs

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

const redisLogsKey = "caddygate:access_logs"

// AccessLogEntry is a normalized Caddy structured JSON HTTP access log line.
type AccessLogEntry struct {
	ID         string  `json:"id,omitempty"`
	Timestamp  string  `json:"timestamp"`
	TsMs       int64   `json:"ts_ms,omitempty"`
	Host       string  `json:"host"`
	Method     string  `json:"method"`
	URI        string  `json:"uri"`
	Status     int     `json:"status"`
	DurationMs float64 `json:"duration_ms"`
	RemoteIP   string  `json:"remote_ip"`
	UserAgent  string  `json:"user_agent,omitempty"`
	Size       int64   `json:"size"`
}

// Tailer watches a Caddy JSON access log file, persists entries in Redis (with 15m TTL/retention
// by default) or in-memory fallback, and broadcasts live updates to SSE clients.
type Tailer struct {
	path      string
	retention time.Duration
	rdb       *redis.Client
	seq       atomic.Uint64

	mu       sync.RWMutex
	redisOK  bool
	buffer   []AccessLogEntry
	maxBuf   int
	clients  map[chan AccessLogEntry]struct{}
}

func NewTailer(path string, maxBuf int, retention time.Duration, redisAddr, redisPassword string) *Tailer {
	if maxBuf <= 0 {
		maxBuf = 500
	}
	if retention <= 0 {
		retention = 15 * time.Minute
	}
	t := &Tailer{
		path:      path,
		retention: retention,
		buffer:    make([]AccessLogEntry, 0, maxBuf),
		maxBuf:    maxBuf,
		clients:   map[chan AccessLogEntry]struct{}{},
	}

	if redisAddr != "" {
		t.rdb = redis.NewClient(&redis.Options{
			Addr:         redisAddr,
			Password:     redisPassword,
			DialTimeout:  2 * time.Second,
			ReadTimeout:  2 * time.Second,
			WriteTimeout: 2 * time.Second,
		})
		pingCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		if err := t.rdb.Ping(pingCtx).Err(); err != nil {
			log.Printf("[logs] redis (%s) unavailable at startup (falling back to memory): %v", redisAddr, err)
		} else {
			t.redisOK = true
			log.Printf("[logs] connected to redis (%s), log retention=%s", redisAddr, retention)
		}
		cancel()
	}

	return t
}

func (t *Tailer) Path() string {
	return t.path
}

func (t *Tailer) RetentionMinutes() int {
	return int(t.retention.Minutes())
}

func (t *Tailer) StorageBackend() string {
	t.mu.RLock()
	ok := t.redisOK
	t.mu.RUnlock()
	if t.rdb != nil && ok {
		return "redis"
	}
	return "memory"
}

// Recent returns log entries within the retention window (newest first).
func (t *Tailer) Recent(limit int) []AccessLogEntry {
	if limit <= 0 {
		limit = 200
	}
	cutoffMs := time.Now().Add(-t.retention).UnixMilli()

	// Prefer Redis ZSET if configured & reachable
	if t.rdb != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()

		_ = t.rdb.ZRemRangeByScore(ctx, redisLogsKey, "-inf", strconv.FormatInt(cutoffMs, 10)).Err()
		vals, err := t.rdb.ZRevRangeByScore(ctx, redisLogsKey, &redis.ZRangeBy{
			Max:   "+inf",
			Min:   strconv.FormatInt(cutoffMs, 10),
			Count: int64(limit),
		}).Result()
		if err == nil {
			t.setRedisOK(true)
			out := make([]AccessLogEntry, 0, len(vals))
			for _, raw := range vals {
				var e AccessLogEntry
				if json.Unmarshal([]byte(raw), &e) == nil {
					out = append(out, e)
				}
			}
			return out
		}
		t.setRedisOK(false)
	}

	// Fallback to in-memory buffer (pruned to retention window)
	t.mu.RLock()
	defer t.mu.RUnlock()
	out := make([]AccessLogEntry, 0, limit)
	for i := len(t.buffer) - 1; i >= 0 && len(out) < limit; i-- {
		if t.buffer[i].TsMs >= cutoffMs {
			out = append(out, t.buffer[i])
		}
	}
	return out
}

// Subscribe registers a channel for live log entries.
func (t *Tailer) Subscribe() chan AccessLogEntry {
	ch := make(chan AccessLogEntry, 64)
	t.mu.Lock()
	t.clients[ch] = struct{}{}
	t.mu.Unlock()
	return ch
}

// Unsubscribe removes a subscriber channel.
func (t *Tailer) Unsubscribe(ch chan AccessLogEntry) {
	t.mu.Lock()
	delete(t.clients, ch)
	close(ch)
	t.mu.Unlock()
}

func (t *Tailer) setRedisOK(ok bool) {
	t.mu.Lock()
	t.redisOK = ok
	t.mu.Unlock()
}

func (t *Tailer) push(e AccessLogEntry) {
	nowMs := time.Now().UnixMilli()
	if e.TsMs <= 0 {
		e.TsMs = nowMs
	}
	cutoffMs := nowMs - t.retention.Milliseconds()
	if e.TsMs < cutoffMs {
		return // skip already-expired historical lines
	}
	e.ID = fmt.Sprintf("%d-%d", e.TsMs, t.seq.Add(1))

	// Persist to Redis ZSET with automatic retention pruning & TTL
	if t.rdb != nil {
		if b, err := json.Marshal(e); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			pipe := t.rdb.Pipeline()
			pipe.ZAdd(ctx, redisLogsKey, redis.Z{Score: float64(e.TsMs), Member: string(b)})
			pipe.ZRemRangeByScore(ctx, redisLogsKey, "-inf", strconv.FormatInt(cutoffMs, 10))
			pipe.Expire(ctx, redisLogsKey, t.retention+time.Minute)
			_, err := pipe.Exec(ctx)
			cancel()
			t.setRedisOK(err == nil)
		}
	}

	t.mu.Lock()
	// Prune expired items from in-memory fallback
	keepIdx := 0
	for keepIdx < len(t.buffer) && t.buffer[keepIdx].TsMs < cutoffMs {
		keepIdx++
	}
	if keepIdx > 0 {
		t.buffer = t.buffer[keepIdx:]
	}
	if len(t.buffer) >= t.maxBuf {
		t.buffer = t.buffer[1:]
	}
	t.buffer = append(t.buffer, e)
	for ch := range t.clients {
		select {
		case ch <- e:
		default:
		}
	}
	t.mu.Unlock()
}

// Run polls and tails the access log file until ctx is canceled.
func (t *Tailer) Run(ctx context.Context) {
	var offset int64
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			if t.rdb != nil {
				_ = t.rdb.Close()
			}
			return
		case <-ticker.C:
			if t.path == "" {
				continue
			}
			info, err := os.Stat(t.path)
			if err != nil {
				continue
			}
			if info.Size() < offset {
				offset = 0 // log rotated
			}
			if info.Size() == offset {
				continue
			}
			f, err := os.Open(t.path)
			if err != nil {
				continue
			}
			_, _ = f.Seek(offset, io.SeekStart)
			scanner := bufio.NewScanner(f)
			scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
			for scanner.Scan() {
				if entry, ok := parseCaddyJSONLog(scanner.Bytes()); ok {
					t.push(entry)
				}
			}
			offset, _ = f.Seek(0, io.SeekCurrent)
			_ = f.Close()
		}
	}
}

func parseCaddyJSONLog(raw []byte) (AccessLogEntry, bool) {
	var doc struct {
		Ts       float64 `json:"ts"`
		Status   int     `json:"status"`
		Size     int64   `json:"size"`
		Duration float64 `json:"duration"`
		Request  struct {
			RemoteIP string              `json:"remote_ip"`
			Method   string              `json:"method"`
			Host     string              `json:"host"`
			URI      string              `json:"uri"`
			Headers  map[string][]string `json:"headers"`
		} `json:"request"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return AccessLogEntry{}, false
	}
	if doc.Request.Method == "" && doc.Status == 0 {
		return AccessLogEntry{}, false
	}
	entryTime := time.Now().UTC()
	if doc.Ts > 0 {
		sec := int64(doc.Ts)
		nsec := int64((doc.Ts - float64(sec)) * 1e9)
		entryTime = time.Unix(sec, nsec).UTC()
	}
	ua := ""
	if vals := doc.Request.Headers["User-Agent"]; len(vals) > 0 {
		ua = vals[0]
	}
	return AccessLogEntry{
		Timestamp:  entryTime.Format(time.RFC3339),
		TsMs:       entryTime.UnixMilli(),
		Host:       doc.Request.Host,
		Method:     doc.Request.Method,
		URI:        doc.Request.URI,
		Status:     doc.Status,
		DurationMs: doc.Duration * 1000,
		RemoteIP:   doc.Request.RemoteIP,
		UserAgent:  ua,
		Size:       doc.Size,
	}, true
}
