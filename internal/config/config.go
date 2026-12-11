package config

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
)

// Version is the current CaddyGate release version.
const Version = "v0.3.0"

// Config holds runtime configuration for CaddyGate.
type Config struct {
	ListenAddr          string // HTTP address for the Web GUI & API (default ":8080")
	DataDir             string // Persistent storage directory for SQLite DB & secrets
	CaddyAdminURL       string // Caddy Admin API URL (default "http://127.0.0.1:2019")
	CaddyBin            string // Path to caddy binary; if empty, assumes external Caddy
	ManageCaddy         bool   // Whether CaddyGate spawns and supervises Caddy process
	DockerEnabled       bool   // Enable Docker socket discovery & event watcher
	DockerHost          string // Optional DOCKER_HOST override (e.g. tcp://socket-proxy:2375)
	LabelPrefix         string // Docker label prefix (default "caddy")
	RedisAddr           string // Optional Redis address for access log retention (e.g. "caddygate-redis:6379")
	RedisPassword       string // Optional Redis password
	LogRetentionMinutes int    // Access log retention window in minutes (default 15)
	JWTSecret           []byte // Secret key for signing session JWTs
	EncryptionKey       []byte // 32-byte AES-256-GCM key for encrypting stored secrets
	CookieSecure        bool   // Set Secure flag on session cookies
}

// Load reads configuration from environment variables (CADDYGATE_* with CADDYDOCK_* fallback).
func Load() (*Config, error) {
	dataDir := getEnv2("CADDYGATE_DATA_DIR", "CADDYDOCK_DATA_DIR", "./data")
	if err := os.MkdirAll(dataDir, 0o750); err != nil {
		return nil, err
	}

	jwtSecret, err := loadOrCreateSecret(
		getEnv2("CADDYGATE_JWT_SECRET", "CADDYDOCK_JWT_SECRET", ""),
		filepath.Join(dataDir, ".jwt_secret"),
	)
	if err != nil {
		return nil, err
	}

	encSeed, err := loadOrCreateSecret(
		getEnv2("CADDYGATE_ENCRYPTION_KEY", "CADDYDOCK_ENCRYPTION_KEY", ""),
		filepath.Join(dataDir, ".enc_key"),
	)
	if err != nil {
		return nil, err
	}
	encHash := sha256.Sum256(encSeed)

	return &Config{
		ListenAddr:          getEnv2("CADDYGATE_LISTEN", "CADDYDOCK_LISTEN", ":8080"),
		DataDir:             dataDir,
		CaddyAdminURL:       getEnv2("CADDYGATE_CADDY_ADMIN", "CADDYDOCK_CADDY_ADMIN", "http://127.0.0.1:2019"),
		CaddyBin:            getEnv2("CADDYGATE_CADDY_BIN", "CADDYDOCK_CADDY_BIN", "caddy"),
		ManageCaddy:         getEnvBool2("CADDYGATE_MANAGE_CADDY", "CADDYDOCK_MANAGE_CADDY", false),
		DockerEnabled:       getEnvBool2("CADDYGATE_DOCKER_ENABLED", "CADDYDOCK_DOCKER_ENABLED", true),
		DockerHost:          os.Getenv("DOCKER_HOST"),
		LabelPrefix:         getEnv2("CADDYGATE_LABEL_PREFIX", "CADDYDOCK_LABEL_PREFIX", "caddy"),
		RedisAddr:           getEnv2("CADDYGATE_REDIS_ADDR", "CADDYDOCK_REDIS_ADDR", ""),
		RedisPassword:       getEnv2("CADDYGATE_REDIS_PASSWORD", "CADDYDOCK_REDIS_PASSWORD", ""),
		LogRetentionMinutes: getEnvInt2("CADDYGATE_LOG_RETENTION_MINUTES", "CADDYDOCK_LOG_RETENTION_MINUTES", 15),
		JWTSecret:           jwtSecret,
		EncryptionKey:       encHash[:],
		CookieSecure:        getEnvBool2("CADDYGATE_COOKIE_SECURE", "CADDYDOCK_COOKIE_SECURE", false),
	}, nil
}

func loadOrCreateSecret(envVal, filePath string) ([]byte, error) {
	if envVal != "" {
		return []byte(envVal), nil
	}
	if b, err := os.ReadFile(filePath); err == nil && len(b) >= 32 {
		return b, nil
	}
	raw := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, raw); err != nil {
		return nil, err
	}
	encoded := []byte(base64.StdEncoding.EncodeToString(raw))
	if err := os.WriteFile(filePath, encoded, 0o600); err != nil {
		return nil, err
	}
	return encoded, nil
}

// Encrypt encrypts plaintext using AES-256-GCM and returns a base64 string.
func (c *Config) Encrypt(plaintext string) (string, error) {
	block, err := aes.NewCipher(c.EncryptionKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

// Decrypt decrypts a base64 AES-256-GCM ciphertext string.
func (c *Config) Decrypt(encoded string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(c.EncryptionKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}
	return string(plaintext), nil
}

func getEnv2(primary, legacy, fallback string) string {
	if v := os.Getenv(primary); v != "" {
		return v
	}
	if v := os.Getenv(legacy); v != "" {
		return v
	}
	return fallback
}

func getEnvBool2(primary, legacy string, fallback bool) bool {
	v := getEnv2(primary, legacy, "")
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func getEnvInt2(primary, legacy string, fallback int) int {
	v := getEnv2(primary, legacy, "")
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}
