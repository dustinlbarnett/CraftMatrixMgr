# CraftMatrix — Docker & Podman Orchestration Guide

CraftMatrix runs as a container-native Minecraft network orchestrator powered by **Docker** or **Podman**. It automatically provisions the required **Velocity proxy** (`itzg/mc-proxy`), an auto-provisioned **Paper Lobby** (`itzg/minecraft-server`), and any game servers you create or remove from the web UI on a shared internal network (`craftmatrix-net`).

The container image is published to **GitHub Container Registry (GHCR)** (`ghcr.io/dustinlbarnett/craftmatrix`) for `linux/amd64` and `linux/arm64`.

---

## Quick Start (Docker Compose)

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/CraftMatrix/main/compose.yaml
docker compose up -d
```

Verify CraftMatrix is healthy:

```bash
docker compose ps
docker compose logs -f craftmatrix
```

Open `http://<server-ip>:3000` (or `http://localhost:3000`), create your administrator account, and click **Provision Velocity & Lobby** to initialize the required `cm-velocity` proxy and `cm-lobby` Paper server.

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `CRAFTMATRIX_PORT` | `3000` | Host port for the web UI and internal bridge WebSocket |
| `CRAFTMATRIX_TAG` | `latest` | Image tag to pull from GHCR |
| `CRAFTMATRIX_NETWORK` | `craftmatrix-net` | Shared Docker/Podman bridge network name |
| `CRAFTMATRIX_INTERNAL_URL` | `http://craftmatrix:3000` | Internal URL used by Velocity & backend containers to connect to CraftMatrix |
| `CRAFTMATRIX_PUBLIC_PORT` | `25565` | Public game port published on `cm-velocity` (backend servers publish zero host ports) |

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

- **Proxy (`cm-velocity`)**: Runs `itzg/mc-proxy:latest`, publishes `${CRAFTMATRIX_PUBLIC_PORT}:25565`, and forwards players with modern Velocity forwarding to internal containers. It is a protected core service and cannot be removed from the UI.
- **Lobby (`cm-lobby`)**: Runs `itzg/minecraft-server:latest` with `TYPE=PAPER` on `craftmatrix-net` only. Players land here by default. Protected from deletion.
- **Game Servers (`cm-<slug>`)**: Created and removed directly from the **Servers** page. Each server runs `itzg/minecraft-server:latest` (`PAPER`, `PURPUR`, `FABRIC`, `FORGE`, `NEOFORGE`, or `VANILLA`) on `craftmatrix-net` with **no exposed host ports**, receives the shared Velocity forwarding secret automatically, and registers both live via `craftmatrix-proxy` and persistently in `velocity.toml`.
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

## Multi-Host Setup (Remote Velocity & Game Server Hosts)

CraftMatrix does not have to run on the same machine as Velocity or your Minecraft servers. You can run CraftMatrix as a **standalone control plane** (no local Docker socket mounted) and register:

1. A remote **Docker** or **Podman** host for **Velocity (`cm-velocity`)** and the **Paper Lobby (`cm-lobby`)** — co-located on that host so the lobby stays internal-only (`cm-lobby:25565`).
2. Additional remote hosts for **Minecraft game servers**.

- **Same host as Velocity**: Containers publish zero host ports and are routed internally as `cm-<slug>:25565`.
- **Different host from Velocity**: CraftMatrix automatically allocates a free port from that host's configured range (default `25566–25665`), publishes `<hostPort>:25565` on the container, and registers `<advertiseHost>:<hostPort>` in Velocity and `velocity.toml`.
- **Engine API security**: Connect remote hosts using **mutual TLS (`https://<host>:2376`)** with CA/client cert/client key PEMs, or over a trusted private VPN (WireGuard/Tailscale). Never expose port `2375` publicly.
- **Callback URL (required for remote hosts)**: Set each remote host's **CraftMatrix Callback URL** (or `CRAFTMATRIX_INTERNAL_URL`, e.g. `http://10.0.0.10:3000` or your HTTPS reverse proxy) so remote `craftmatrix-proxy` and `craftmatrix-server` plugins can connect back for live registration, logs, player tracking, and console control.
- **Firewall backend ports**: Remote game servers run with `ONLINE_MODE=FALSE` behind Velocity. Firewall each remote host's `25566–25665` port range to accept TCP connections **only** from the Velocity host IP or private VPN subnet.

---

## Security Notes

- On the primary host, only `cm-velocity` exposes the public Minecraft port (`25565`). Local backend servers stay isolated inside `craftmatrix-net`.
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
