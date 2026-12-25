# CraftMatrix

> **Disclaimer:** This app is vibe coded and provided as-is. And when I say vibe coded, I'm serious. I used google aistudio and created an app using the built-in process. It is very vague on what gets getting created, so I have no idea how this even works. Review the code and test in a non-production environment before using it on production servers.

Self-hosted, container-native control plane for managing **Velocity** (`itzg/mc-proxy`) and **Paper/Purpur/Fabric/Forge/NeoForge/Vanilla** Minecraft servers (`itzg/minecraft-server`) across one or more **Docker** or **Podman** hosts. Includes automatic Velocity registration, a protected Paper lobby, a read-only Portal Registry API, live telemetry, console access, Hangar plugin deployment, config editing, and alerts.

**Repository:** [github.com/dustinlbarnett/CraftMatrix](https://github.com/dustinlbarnett/CraftMatrix)

## Prerequisites

- **Docker** (with Compose plugin) or **Podman** (rootful or rootless).
- CraftMatrix can run either **on the same host** as Velocity (mounting the local Docker/Podman socket) or as a **standalone control plane** (no local socket mounted) managing remote Docker/Podman hosts over mTLS or a private VPN (WireGuard/Tailscale).
- **Important for remote hosts:** Make sure CraftMatrix is reachable from your remote Velocity and game server hosts at a callback URL (e.g., `http://10.0.0.10:3000` or your HTTPS reverse proxy).

## Quick Start (Docker Compose)

Pulls the multi-arch (`amd64`/`arm64`) image from GHCR, including the prebuilt `craftmatrix-proxy` and `craftmatrix-server` bridge plugins:

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/CraftMatrix/main/compose.yaml
docker compose up -d
```

- **All-in-one (single host):** Keep the `/var/run/docker.sock:/var/run/docker.sock` mount in `compose.yaml` (or swap it for the Podman socket — see [DOCKER.md](./DOCKER.md)).
- **Standalone control plane (remote Velocity & servers):** Comment out the `/var/run/docker.sock` mount in `compose.yaml` before starting, and set `CRAFTMATRIX_INTERNAL_URL` (or configure each host's callback URL in the UI).

Open `http://localhost:3000` (or `http://<server-ip>:3000`). Persistent data (`config.json`, SQLite stats/logs DB, and downloaded plugins) is stored in the `craftmatrix_data` volume (`/app/data`).

## First-Run Setup

1. **Create your admin account** in the Setup Wizard.
2. **Connect a container host:**
   - **Single host:** If you mounted the local Docker or Podman socket, CraftMatrix detects it automatically.
   - **Remote Velocity & game servers:** Open **Hosts** in the sidebar and click **Add Host**. Configure the remote Docker/Podman endpoint (`https://<host>:2376` with mTLS certs, or `http://` over a private VPN), the **Advertise Host** (IP/hostname reachable by Velocity/clients), and the required **CraftMatrix Callback URL**.
3. **Provision Velocity & Paper Lobby:** On **Overview** or **Servers**, pick your **Velocity & Lobby Host**, optionally click **Customize** (public port, memory, lobby version, MOTD, images), and click **Provision Velocity & Lobby**. This creates the protected `cm-velocity` proxy and co-located internal-only `cm-lobby` Paper server with a shared modern forwarding secret.
4. **Add game servers:** Open **Servers → Create Server**, select a target host, software type, version, and memory. CraftMatrix creates the container, configures forwarding, and registers it live in Velocity and `velocity.toml`.
   - Servers **on the same host as Velocity** stay internal-only (`cm-<slug>:25565`, zero exposed host ports).
   - Servers **on a different host from Velocity** automatically get a port from that host's range (default `25566–25665`). Firewall that range to accept TCP connections only from the Velocity host or private VPN.
5. **Configure Lobby Portals (optional):** Open **Portals** to customize visibility, categories, icons, and the read-only Bearer API key for `GET /api/portals`.

## Upgrading & Maintenance

- **Upgrade:** `docker compose pull && docker compose up -d`
- **Custom port/tag:** `CRAFTMATRIX_PORT=8080 CRAFTMATRIX_TAG=latest docker compose up -d`
- **Stop dashboard only:** `docker compose down` (managed Velocity and Minecraft containers keep running)
- **Full container & multi-host guide:** see [DOCKER.md](./DOCKER.md)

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
| `DOCKER_HOST` | auto-detected | Optional override for the local Docker/Podman socket endpoint |
| `CRAFTMATRIX_PORT` | `3000` | Host port mapping in `compose.yaml` |
| `CRAFTMATRIX_TAG` | `latest` | Image tag in `compose.yaml` |
| `CRAFTMATRIX_NETWORK` | `craftmatrix-net` | Shared Docker/Podman bridge network name |
| `CRAFTMATRIX_INTERNAL_URL` | `http://craftmatrix:3000` | Fallback callback URL used by Velocity & backend containers to reach CraftMatrix |
| `CRAFTMATRIX_PUBLIC_PORT` | `25565` | Default public Minecraft port published on `cm-velocity` |
| `CRAFTMATRIX_PROXY_IMAGE` | `itzg/mc-proxy:latest` | Default container image for Velocity |
| `CRAFTMATRIX_SERVER_IMAGE` | `itzg/minecraft-server:latest` | Default container image for Lobby & game servers |
