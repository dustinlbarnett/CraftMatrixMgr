# CraftMatrix — Docker & Podman Orchestration Guide

CraftMatrix runs as a container-native Minecraft network orchestrator powered by **Docker** or **Podman**. It automatically provisions the required **Velocity proxy** (`itzg/mc-proxy`), an auto-provisioned **Paper Lobby** (`itzg/minecraft-server`), and any game servers you create or remove from the web UI on a shared bridge network (`craftmatrix-net`).

The container image is published to **GitHub Container Registry (GHCR)** (`ghcr.io/dustinlbarnett/craftmatrix`) for `linux/amd64` and `linux/arm64`.

---

## Quick Start (All-in-One Single Host)

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/CraftMatrix/main/compose.yaml
docker compose up -d
```

Verify CraftMatrix is healthy:

```bash
docker compose ps
docker compose logs -f craftmatrix
```

Open `http://<server-ip>:3000` (or `http://localhost:3000`), create your administrator account, and click **Provision Velocity & Lobby** to initialize the required `cm-velocity` proxy and `cm-lobby` Paper server on the local host.

---

## Standalone Control Plane (Remote Velocity & Game Server Hosts)

CraftMatrix does not require a local Docker or Podman socket when Velocity and your Minecraft servers live on other machines. Omit the socket mount and set `CRAFTMATRIX_INTERNAL_URL` (or configure each host's **CraftMatrix Callback URL** in the UI) so remote containers can connect back to CraftMatrix:

```yaml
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
      # Reachable URL for remote Velocity & game server bridge plugins
      CRAFTMATRIX_INTERNAL_URL: http://10.0.0.10:3000
      CRAFTMATRIX_PUBLIC_PORT: ${CRAFTMATRIX_PUBLIC_PORT:-25565}
    volumes:
      - craftmatrix_data:/app/data

volumes:
  craftmatrix_data:
```

### First-Run Steps for Remote Hosts

1. Open `http://<craftmatrix-host>:3000` and create your administrator account.
2. Go to **Hosts → Add Host** and register the Docker/Podman host that will run **Velocity** and the **Paper Lobby** (co-located so the lobby stays internal-only on `cm-lobby:25565`):
   - **Connection:** Prefer **mutual TLS (`https://<host>:2376`)** with CA/client cert/client key PEMs, or `http://` strictly over a private VPN (WireGuard/Tailscale). Never expose port `2375` publicly.
   - **Advertise Host:** A non-loopback IP or hostname reachable by players and other hosts (e.g., `10.0.0.20` or `proxy.example.com`).
   - **CraftMatrix Callback URL:** Required for remote hosts unless `CRAFTMATRIX_INTERNAL_URL` is set (e.g., `http://10.0.0.10:3000` or your HTTPS reverse proxy).
3. Repeat **Hosts → Add Host** for any additional remote hosts that will run Minecraft game servers.
4. Click **Recheck Hosts** if needed, then return to **Overview** or **Servers**, choose your **Velocity & Lobby Host**, and click **Provision Velocity & Lobby**.
5. Go to **Servers → Create Server** to launch game servers on any reachable host.

---

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP/WebSocket listening port inside the container |
| `NODE_ENV` | `production` | Runtime mode (`production` serves built `dist/`) |
| `SESSION_SECRET` | generated | Optional secret for signing session tokens |
| `DOCKER_HOST` | auto-detected | Optional override for the local Docker/Podman socket endpoint |
| `CRAFTMATRIX_PORT` | `3000` | Host port mapped to CraftMatrix in `compose.yaml` |
| `CRAFTMATRIX_TAG` | `latest` | Image tag to pull from GHCR |
| `CRAFTMATRIX_NETWORK` | `craftmatrix-net` | Shared Docker/Podman bridge network name |
| `CRAFTMATRIX_INTERNAL_URL` | `http://craftmatrix:3000` | Fallback callback URL used by Velocity & backend containers to connect to CraftMatrix |
| `CRAFTMATRIX_PUBLIC_PORT` | `25565` | Default public game port published on `cm-velocity` |
| `CRAFTMATRIX_PROXY_IMAGE` | `itzg/mc-proxy:latest` | Default Velocity proxy image |
| `CRAFTMATRIX_SERVER_IMAGE` | `itzg/minecraft-server:latest` | Default Paper Lobby & game server image |

---

## Podman Setup (Rootful & Rootless)

### Rootful Podman

Enable the Podman API socket and swap the socket mount in `compose.yaml`:

```bash
sudo systemctl enable --now podman.socket
```

```yaml
volumes:
  - craftmatrix_data:/app/data
  - /run/podman/podman.sock:/var/run/docker.sock:ro,Z
```

### Rootless Podman

Enable the user-scoped socket and mount `$XDG_RUNTIME_DIR/podman/podman.sock`:

```bash
systemctl --user enable --now podman.socket
```

```yaml
volumes:
  - craftmatrix_data:/app/data
  - ${XDG_RUNTIME_DIR}/podman/podman.sock:/var/run/docker.sock:ro,Z
```

---

## Network & Container Architecture

- **Proxy (`cm-velocity`)**: Runs `itzg/mc-proxy:latest`, publishes `${CRAFTMATRIX_PUBLIC_PORT}:25565`, and forwards players with modern Velocity forwarding to backend containers. Protected from removal in the UI.
- **Lobby (`cm-lobby`)**: Runs `itzg/minecraft-server:latest` with `TYPE=PAPER` on the Velocity host's internal network (`cm-lobby:25565`, zero exposed host ports). Players land here by default. Protected from deletion.
- **Game Servers (`cm-<slug>`)**: Created and removed directly from **Servers**. Each runs `itzg/minecraft-server:latest` (`PAPER`, `PURPUR`, `FABRIC`, `FORGE`, `NEOFORGE`, or `VANILLA`), receives the shared Velocity forwarding secret automatically, and registers both live via `craftmatrix-proxy` and persistently in `velocity.toml`.
  - **Same host as Velocity:** Zero exposed host ports; routed internally as `cm-<slug>:25565`.
  - **Different host from Velocity:** Automatically allocates a free port from that host's configured range (default `25566–25665`), publishes `<hostPort>:25565`, and registers `<advertiseHost>:<hostPort>` in Velocity.
- **World Data Safety**: Removing a game server prompts you to either **Keep World Data** (archives the named volume `cm_vol_<slug>` so you can restore it later) or **Delete All Data Permanently** (requires typing the server name).

---

## Lobby Portal Registry API

Every Minecraft server you create is automatically added to the read-only **Portal Registry API** so a future lobby portal plugin can discover and generate portals dynamically:

```http
GET /api/portals
Authorization: Bearer <portal-api-key>
```

Manage portal visibility, display order, categories, icons, and the least-privilege Bearer API key under **Portals** in the sidebar.

---

## Security Notes

- On the Velocity host, only `cm-velocity` exposes the public Minecraft port (`25565`). Co-located backend servers and `cm-lobby` stay isolated on the internal bridge network.
- Remote game servers run with `ONLINE_MODE=FALSE` behind Velocity. Firewall each remote host's `25566–25665` port range to accept TCP connections **only** from the Velocity host IP or private VPN subnet.
- CraftMatrix communicates directly with the Docker/Podman Engine API (local socket or remote HTTPS/HTTP) without spawning shell commands.
- Volume uploads use named Docker/Podman volumes rather than arbitrary host bind mounts, and TLS private keys are kept strictly server-side.
- Keep port `3000` behind a firewall or TLS reverse proxy in production environments.

---

## Upgrading & Maintenance

```bash
# Upgrade CraftMatrix (preserves craftmatrix_data and all server volumes)
docker compose pull
docker compose up -d

# Stop CraftMatrix (Velocity and Minecraft containers continue running)
docker compose down
```
