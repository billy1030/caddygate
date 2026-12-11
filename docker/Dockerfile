# Stage 1: Build React + Vite + Tailwind frontend
FROM node:22-alpine AS ui-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci || npm install
COPY web/ ./
RUN npm run build

# Stage 2: Build Go backend with embedded UI
FROM golang:1.26-alpine AS go-builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=ui-builder /src/internal/ui/dist ./internal/ui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/caddygate ./cmd/caddydock

# Stage 3: Build Caddy with DNS-01, rate-limit, and Coraza WAF (OWASP CRS) plugins via xcaddy
FROM caddy:2-builder-alpine AS caddy-builder
RUN xcaddy build \
    --with github.com/caddy-dns/cloudflare \
    --with github.com/caddy-dns/route53 \
    --with github.com/caddy-dns/digitalocean \
    --with github.com/caddy-dns/duckdns \
    --with github.com/caddy-dns/porkbun \
    --with github.com/mholt/caddy-ratelimit \
    --with github.com/corazawaf/coraza-caddy/v2

# Stage 4: Minimal runtime image combining Caddy + CaddyGate
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
COPY --from=caddy-builder /usr/bin/caddy /usr/bin/caddy
COPY --from=go-builder /out/caddygate /usr/local/bin/caddygate

ENV CADDYGATE_LISTEN=":8080" \
    CADDYGATE_DATA_DIR="/data/caddygate" \
    CADDYGATE_CADDY_ADMIN="http://127.0.0.1:2019" \
    CADDYGATE_MANAGE_CADDY="true" \
    CADDYGATE_DOCKER_ENABLED="true" \
    XDG_DATA_HOME="/data" \
    XDG_CONFIG_HOME="/config"

VOLUME ["/data", "/config"]
EXPOSE 80 443 443/udp 8080

ENTRYPOINT ["/usr/local/bin/caddygate"]
