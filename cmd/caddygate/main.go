package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/billy1030/caddygate/internal/api"
	"github.com/billy1030/caddygate/internal/auth"
	"github.com/billy1030/caddygate/internal/caddy"
	"github.com/billy1030/caddygate/internal/compiler"
	"github.com/billy1030/caddygate/internal/config"
	"github.com/billy1030/caddygate/internal/docker"
	"github.com/billy1030/caddygate/internal/health"
	"github.com/billy1030/caddygate/internal/logs"
	"github.com/billy1030/caddygate/internal/store"
)

func main() {
	seedSample := flag.Bool("seed-sample", false, "Populate full-set sample config into SQLite and exit")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("load config: %v", err)
	}

	// Ensure hot-reloadable WAF custom rules directory exists
	wafDir := filepath.Join(cfg.DataDir, "waf-rules")
	if err := os.MkdirAll(wafDir, 0o750); err == nil {
		readmePath := filepath.Join(wafDir, "README.txt")
		if _, err := os.Stat(readmePath); os.IsNotExist(err) {
			_ = os.WriteFile(readmePath, []byte(
				"Drop custom Coraza / OWASP SecRule *.conf files into this folder.\n"+
					"CaddyGate automatically includes all *.conf files in this directory for every host with Coraza WAF enabled.\n"+
					"Click 'Reload Firewall Rules' (or 'Apply Configuration' in Config Studio) after adding or editing a .conf file.\n",
			), 0o644)
		}
	}

	st, err := store.Open(cfg.DataDir)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer st.Close()

	if *seedSample {
		n, err := st.SeedSampleConfig(ctx)
		if err != nil {
			log.Fatalf("seed sample config: %v", err)
		}
		_ = st.AddAuditEntry(ctx, "cli", "config.load_sample", "full-set", "Seeded full-set sample config via --seed-sample")
		log.Printf("[caddygate] seeded full-set sample config (%d new hosts, access list, docker override, global settings)", n)
		return
	}

	// Optionally spawn and supervise Caddy inside the same container
	if cfg.ManageCaddy {
		cmd, err := caddy.StartProcess(ctx, cfg.CaddyBin)
		if err != nil {
			log.Fatalf("start managed caddy: %v", err)
		}
		log.Printf("[caddygate] started managed caddy (pid=%d)", cmd.Process.Pid)
		go func() {
			if err := cmd.Wait(); err != nil && ctx.Err() == nil {
				log.Printf("[caddygate] caddy process exited: %v", err)
			}
		}()
		// Give Caddy Admin API a moment to bind
		time.Sleep(800 * time.Millisecond)
	}

	caddyClient := caddy.NewClient(cfg.CaddyAdminURL)
	authSvc := auth.NewService(cfg.JWTSecret, cfg.CookieSecure, st)

	var rec *compiler.Reconciler
	var dockerWatcher *docker.Watcher

	if cfg.DockerEnabled {
		dockerWatcher = docker.NewWatcher(cfg.LabelPrefix, func() {
			if rec != nil {
				syncCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				_, _ = rec.Sync(syncCtx, "docker", false)
			}
		})
	}

	rec = compiler.NewReconciler(cfg, st, dockerWatcher, caddyClient)

	if dockerWatcher != nil {
		go dockerWatcher.Run(ctx)
	}

	// Attempt initial sync on startup (non-fatal if Caddy isn't reachable yet in dev mode)
	go func() {
		time.Sleep(1200 * time.Millisecond)
		syncCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if _, err := rec.Sync(syncCtx, "startup", false); err != nil {
			log.Printf("[caddygate] initial sync deferred: %v", err)
		}
	}()

	logPath := filepath.Join(cfg.DataDir, "access.log")
	if gs, err := st.GetGlobalSettings(ctx); err == nil && gs.AccessLogPath != "" {
		logPath = gs.AccessLogPath
	}
	retention := time.Duration(cfg.LogRetentionMinutes) * time.Minute
	logTailer := logs.NewTailer(logPath, 500, retention, cfg.RedisAddr, cfg.RedisPassword)
	go logTailer.Run(ctx)

	healthChecker := health.NewChecker(st, dockerWatcher)
	go healthChecker.Run(ctx, 15*time.Second)

	srv := api.NewServer(cfg, st, authSvc, caddyClient, dockerWatcher, rec, logTailer, healthChecker)
	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srv,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("[caddygate] %s listening on %s (caddy admin: %s)", config.Version, cfg.ListenAddr, cfg.CaddyAdminURL)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("[caddygate] shutting down...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
