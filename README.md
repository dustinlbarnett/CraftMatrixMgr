# CraftMatrix

> **Disclaimer:** This app is vibe coded and provided as-is. And when I say vibe coded, I'm serious. I used google aistudio and created an app using the built-in process. It is very vague on what gets getting created, so I have no idea how this even works. Review the code and test in a non-production environment before using it on production servers.

Self-hosted control plane for managing **Velocity** proxies and **Paper/Spigot/Purpur/Folia** backend Minecraft servers, with live telemetry, console access, plugin deployment, config editing, and SMTP alerting.

**Repository:** [github.com/dustinlbarnett/CraftMatrix](https://github.com/dustinlbarnett/CraftMatrix)

## Quick Start (Docker Compose)

Requires Docker with the Compose plugin. Pulls the multi-arch (`amd64`/`arm64`) image from GHCR, including the prebuilt `craftmatrix-proxy` and `craftmatrix-server` plugins:

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/CraftMatrix/main/compose.yaml
docker compose up -d
```

```yaml
# compose.yaml
services:
  craftmatrix:
    image: ghcr.io/dustinlbarnett/craftmatrix:${CRAFTMATRIX_TAG:-latest}
    container_name: craftmatrix
    restart: unless-stopped
    ports:
      - "${CRAFTMATRIX_PORT:-3000}:3000"
    environment:
      NODE_ENV: production
      PORT: 3000
    volumes:
      - craftmatrix_data:/app/data
      # Optional: bind-mount a host Velocity plugins folder (ensure UID 1000 write access)
      # - /opt/velocity/plugins:/app/data/plugins
    extra_hosts:
      - "host.docker.internal:host-gateway"
    healthcheck:
      test:
        [
          "CMD",
          "node",
          "-e",
          "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 15s

volumes:
  craftmatrix_data:
```

Open `http://localhost:3000` to run the Setup Wizard. Persistent data (`config.json`, SQLite stats/logs DB, and downloaded plugins) is stored in the `craftmatrix_data` volume (`/app/data`).

- **Upgrade:** `docker compose pull && docker compose up -d`
- **Custom port/tag:** `CRAFTMATRIX_PORT=8080 CRAFTMATRIX_TAG=latest docker compose up -d`
- **More Docker options:** see [DOCKER.md](./DOCKER.md)

## Pairing Servers

1. **Velocity (`craftmatrix-proxy`):** In the dashboard (**Overview** or **Servers → Velocity**), download `craftmatrix-proxy.jar` and `config.properties`. Drop the JAR into `plugins/` and the config into `plugins/craftmatrix-proxy/config.properties`, then restart Velocity.
2. **Minecraft servers (`craftmatrix-server`):** From **Servers → [Server]**, download/build `craftmatrix-server.jar` and its `config.yml`. Drop the JAR into `plugins/` and config into `plugins/craftmatrix-server/config.yml`, then restart the server.

## Local Development

Requires Node.js 20+ (22 LTS recommended). Java 17+ and Maven 3.9+ are only needed to compile the bridge plugins from source in `bridge-plugin/` or `node-bridge-plugin/`.

```bash
npm install
npm run dev      # Dev server on http://localhost:3000
npm run build    # Build frontend (dist/) and server (server.js)
npm start        # Run production build
npm run lint     # Type-check with tsc --noEmit
```

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP/WebSocket listening port |
| `NODE_ENV` | `development` | `production` serves `dist/` |
| `SESSION_SECRET` | generated | Optional secret for signing session tokens |
| `CRAFTMATRIX_PORT` | `3000` | Host port mapping in `compose.yaml` |
| `CRAFTMATRIX_TAG` | `latest` | Image tag in `compose.yaml` |
