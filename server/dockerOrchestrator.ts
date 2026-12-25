import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ContainerEngineType,
  ContainerLifecycleState,
  ContainerRuntimeStatus,
  ContainerServerType,
  HostConnectionType,
} from '../src/types/velocity.ts';

export const DEFAULT_NETWORK_NAME = process.env.CRAFTMATRIX_NETWORK?.trim() || 'craftmatrix-net';
export const DEFAULT_PROXY_IMAGE = process.env.CRAFTMATRIX_PROXY_IMAGE?.trim() || 'itzg/mc-proxy:latest';
export const DEFAULT_SERVER_IMAGE = process.env.CRAFTMATRIX_SERVER_IMAGE?.trim() || 'itzg/minecraft-server:latest';
export const DEFAULT_PUBLIC_PORT = Number(process.env.CRAFTMATRIX_PUBLIC_PORT || 25565) || 25565;

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const VOLUME_NAME_REGEX = /^cm_vol_[a-z0-9-]+$/;
const IMAGE_REF_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{1,180}$/;
const VERSION_REGEX = /^[a-zA-Z0-9._+-]{1,40}$/;

export function validateServerSlug(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!SLUG_REGEX.test(clean)) {
    throw new Error(
      'Server name must be 3–32 characters using lowercase letters, numbers, and hyphens (no leading/trailing hyphen).'
    );
  }
  if (clean === 'velocity' || clean === 'proxy' || clean === 'craftmatrix') {
    throw new Error(`"${clean}" is a reserved core name. Choose a different server name.`);
  }
  return clean;
}

export function validateVolumeName(raw: string): string {
  const clean = raw.trim();
  if (!VOLUME_NAME_REGEX.test(clean)) {
    throw new Error('Invalid managed volume name');
  }
  return clean;
}

export function validateImageRef(raw: string, fallback: string): string {
  const clean = (raw || '').trim() || fallback;
  if (!IMAGE_REF_REGEX.test(clean) || clean.includes('..')) {
    throw new Error('Invalid container image reference');
  }
  return clean;
}

export function validateMcVersion(raw: string): string {
  const clean = (raw || 'LATEST').trim() || 'LATEST';
  if (!VERSION_REGEX.test(clean)) {
    throw new Error('Invalid Minecraft version format');
  }
  return clean;
}

export function sanitizeContainerName(slug: string): string {
  return `cm-${slug}`;
}

export function makeVolumeName(slug: string): string {
  return `cm_vol_${slug}`;
}

const HOST_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const HOSTNAME_CHARS_REGEX = /^[a-zA-Z0-9._:-]+$/;

export function isLinkLocalOrMetadataHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'instance-data' ||
    host.endsWith('.internal.cloudapp.net')
  ) {
    return true;
  }
  // IPv4 link-local / metadata 169.254.0.0/16
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  // IPv6 link-local fe80::/10
  if (/^fe[89ab][0-9a-f]?:/i.test(host)) return true;
  return false;
}

export function validateHostId(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (clean === 'local') return 'local';
  if (!HOST_ID_REGEX.test(clean)) {
    throw new Error(
      'Host ID must be 3–32 characters using lowercase letters, numbers, and hyphens.'
    );
  }
  return clean;
}

export function validateEndpointUrl(raw: string, connectionType: HostConnectionType): string {
  const trimmed = raw.trim();
  if (connectionType === 'unix') {
    if (!trimmed) return '';
    if (trimmed.includes('..') || /[\r\n\0]/.test(trimmed)) {
      throw new Error('Invalid Unix socket path');
    }
    const normalized = trimmed.startsWith('unix://') ? trimmed : `unix://${trimmed}`;
    if (!normalized.startsWith('unix:///')) {
      throw new Error('Unix socket endpoint must be an absolute path (e.g. /var/run/docker.sock)');
    }
    return normalized;
  }

  if (!trimmed) {
    throw new Error('Remote host endpoint URL is required');
  }
  const normalized = trimmed.startsWith('tcp://')
    ? `${connectionType === 'tls' ? 'https' : 'http'}://${trimmed.slice('tcp://'.length)}`
    : trimmed;

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error('Invalid host endpoint URL (expected e.g. https://node2.example:2376)');
  }
  if (url.username || url.password) {
    throw new Error('Do not embed credentials inside the host endpoint URL');
  }
  if (connectionType === 'tls' && url.protocol !== 'https:') {
    throw new Error('TLS hosts must use an https:// (or tcp://) endpoint URL');
  }
  if (connectionType === 'http' && url.protocol !== 'http:') {
    throw new Error('Private HTTP hosts must use an http:// (or tcp://) endpoint URL');
  }
  if (isLinkLocalOrMetadataHost(url.hostname)) {
    throw new Error('Link-local and cloud metadata addresses are not allowed as container host endpoints');
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 2376 : 2375;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Host endpoint port must be between 1 and 65535');
  }
  return `${url.protocol}//${url.hostname}${url.port ? `:${port}` : ''}`;
}

export function validateAdvertiseHost(raw: string): string {
  const clean = raw.trim().replace(/^\[|\]$/g, '');
  if (!clean || clean.length > 253 || !HOSTNAME_CHARS_REGEX.test(clean) || /[\s/\\?#]/.test(clean)) {
    throw new Error('Advertise host must be a valid IP address or hostname (no scheme or path)');
  }
  if (clean === '0.0.0.0' || clean === '::') {
    throw new Error('Advertise host cannot be a wildcard address (0.0.0.0 or ::)');
  }
  if (isLinkLocalOrMetadataHost(clean)) {
    throw new Error('Link-local and cloud metadata addresses are not allowed as advertise hosts');
  }
  return clean;
}

export interface DockerOrchestratorOptions {
  endpoint?: string;
  networkName?: string;
  tlsCa?: string;
  tlsCert?: string;
  tlsKey?: string;
  rejectUnauthorized?: boolean;
}

/**
 * Minimal POSIX ustar tar builder so CraftMatrix can inject forwarding.secret,
 * velocity.toml, paper-global.yml, and companion bridge JARs directly into
 * named container volumes over the Docker/Podman Engine API without arbitrary
 * host bind mounts.
 */
export interface TarFileEntry {
  path: string; // relative path inside target directory, e.g. "plugins/craftmatrix-server.jar"
  content: Buffer;
  mode?: number;
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  buf.write(str, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

export function buildTarBuffer(entries: TarFileEntry[]): Buffer {
  const chunks: Buffer[] = [];
  const createdDirs = new Set<string>();

  const pushHeader = (entryPath: string, size: number, mode: number, typeFlag: string) => {
    const header = Buffer.alloc(512, 0);
    const cleanPath = entryPath.replace(/^\/+/, '');
    if (cleanPath.length <= 100) {
      header.write(cleanPath, 0, cleanPath.length, 'utf8');
    } else {
      const splitIdx = cleanPath.lastIndexOf('/');
      const prefix = splitIdx > 0 ? cleanPath.slice(0, splitIdx) : '';
      const name = splitIdx > 0 ? cleanPath.slice(splitIdx + 1) : cleanPath;
      header.write(name.slice(0, 100), 0, Math.min(name.length, 100), 'utf8');
      header.write(prefix.slice(0, 155), 345, Math.min(prefix.length, 155), 'utf8');
    }
    writeOctal(header, 100, 8, mode);
    writeOctal(header, 108, 8, 1000); // uid (matches itzg/minecraft-server default)
    writeOctal(header, 116, 8, 1000); // gid
    writeOctal(header, 124, 12, size);
    writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));
    header.fill(0x20, 148, 156); // checksum placeholder spaces
    header.write(typeFlag, 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');

    let checksum = 0;
    for (let i = 0; i < 512; i++) {
      checksum += header[i];
    }
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    chunks.push(header);
  };

  for (const entry of entries) {
    const clean = entry.path.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean || clean.includes('..')) {
      throw new Error(`Unsafe archive entry path: ${entry.path}`);
    }
    const parts = clean.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/') + '/';
      if (!createdDirs.has(dir)) {
        createdDirs.add(dir);
        pushHeader(dir, 0, 0o755, '5');
      }
    }
    pushHeader(clean, entry.content.length, entry.mode ?? 0o644, '0');
    chunks.push(entry.content);
    const remainder = entry.content.length % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }

  // Two 512-byte zero blocks mark end-of-archive
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

interface SocketTarget {
  kind: 'unix' | 'http' | 'https';
  socketPath?: string;
  host?: string;
  port?: number;
  label: string;
}

interface EngineResponse {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

function parseDockerHost(raw: string): SocketTarget | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('unix://')) {
    const socketPath = trimmed.slice('unix://'.length);
    return { kind: 'unix', socketPath, label: trimmed };
  }
  if (trimmed.startsWith('/')) {
    return { kind: 'unix', socketPath: trimmed, label: `unix://${trimmed}` };
  }
  try {
    const normalized = trimmed.startsWith('tcp://')
      ? `http://${trimmed.slice('tcp://'.length)}`
      : trimmed;
    const url = new URL(normalized);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const kind = url.protocol === 'https:' ? 'https' : 'http';
    const port = url.port ? Number(url.port) : kind === 'https' ? 2376 : 2375;
    return { kind, host: url.hostname, port, label: trimmed };
  } catch {
    return null;
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export class DockerOrchestrator {
  private readonly endpointOverride: string;
  private readonly networkName: string;
  private readonly tlsCa?: Buffer;
  private readonly tlsCert?: Buffer;
  private readonly tlsKey?: Buffer;
  private readonly rejectUnauthorized: boolean;
  private cachedTarget: SocketTarget | null = null;
  private lastStatus: ContainerRuntimeStatus;

  constructor(options: DockerOrchestratorOptions = {}) {
    this.endpointOverride = (options.endpoint || '').trim();
    this.networkName = (options.networkName || DEFAULT_NETWORK_NAME).trim() || DEFAULT_NETWORK_NAME;
    this.tlsCa = options.tlsCa?.trim() ? Buffer.from(options.tlsCa, 'utf8') : undefined;
    this.tlsCert = options.tlsCert?.trim() ? Buffer.from(options.tlsCert, 'utf8') : undefined;
    this.tlsKey = options.tlsKey?.trim() ? Buffer.from(options.tlsKey, 'utf8') : undefined;
    this.rejectUnauthorized = options.rejectUnauthorized !== false;
    this.lastStatus = {
      available: false,
      engine: 'unavailable',
      endpoint: this.endpointOverride,
      version: null,
      apiVersion: null,
      operatingSystem: null,
      totalMemoryBytes: null,
      cpus: null,
      networkName: this.networkName,
      networkReady: false,
      checkedAt: 0,
      error: 'Runtime check has not completed yet',
    };
  }

  public getNetworkName(): string {
    return this.networkName;
  }

  public getLastStatus(): ContainerRuntimeStatus {
    return { ...this.lastStatus };
  }

  private async resolveTarget(): Promise<SocketTarget | null> {
    if (this.endpointOverride) {
      const parsed = parseDockerHost(this.endpointOverride);
      if (!parsed) return null;
      if (parsed.kind === 'unix') {
        return parsed.socketPath && (await pathExists(parsed.socketPath)) ? parsed : null;
      }
      return parsed;
    }

    if (process.env.DOCKER_HOST) {
      const parsed = parseDockerHost(process.env.DOCKER_HOST);
      if (parsed) {
        if (parsed.kind !== 'unix' || (parsed.socketPath && (await pathExists(parsed.socketPath)))) {
          return parsed;
        }
      }
    }

    const candidates = ['/var/run/docker.sock', '/run/podman/podman.sock'];
    if (process.env.XDG_RUNTIME_DIR) {
      candidates.push(path.join(process.env.XDG_RUNTIME_DIR, 'podman', 'podman.sock'));
    }
    if (typeof process.getuid === 'function') {
      candidates.push(`/run/user/${process.getuid()}/podman/podman.sock`);
    }

    for (const sock of candidates) {
      if (await pathExists(sock)) {
        return { kind: 'unix', socketPath: sock, label: `unix://${sock}` };
      }
    }
    return null;
  }

  private request(
    target: SocketTarget,
    method: string,
    apiPath: string,
    body?: Buffer | string,
    contentType = 'application/json',
    timeoutMs = 30_000
  ): Promise<EngineResponse> {
    return new Promise((resolve, reject) => {
      const payload =
        body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      const headers: http.OutgoingHttpHeaders = {};
      if (payload !== undefined) {
        headers['Content-Type'] = contentType;
        headers['Content-Length'] = payload.length;
      }

      const options: https.RequestOptions =
        target.kind === 'unix'
          ? {
              socketPath: target.socketPath,
              path: apiPath,
              method,
              headers,
              timeout: timeoutMs,
            }
          : target.kind === 'https'
          ? {
              hostname: target.host,
              port: target.port,
              path: apiPath,
              method,
              headers,
              timeout: timeoutMs,
              ca: this.tlsCa,
              cert: this.tlsCert,
              key: this.tlsKey,
              rejectUnauthorized: this.rejectUnauthorized,
            }
          : {
              hostname: target.host,
              port: target.port,
              path: apiPath,
              method,
              headers,
              timeout: timeoutMs,
            };

      const transport = target.kind === 'https' ? https : http;
      const req = transport.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          });
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error(`Container engine request timed out (${method} ${apiPath})`));
      });
      req.on('error', reject);
      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  }

  private async ensureTarget(): Promise<SocketTarget> {
    if (this.cachedTarget) return this.cachedTarget;
    const found = await this.resolveTarget();
    if (!found) {
      throw new Error(
        'No Docker or Podman socket found. Mount /var/run/docker.sock or /run/podman/podman.sock (or set DOCKER_HOST) and restart CraftMatrix.'
      );
    }
    this.cachedTarget = found;
    return found;
  }

  public async probeRuntime(): Promise<ContainerRuntimeStatus> {
    const now = Date.now();
    this.cachedTarget = null;
    const target = await this.resolveTarget();
    if (!target) {
      this.lastStatus = {
        available: false,
        engine: 'unavailable',
        endpoint: this.endpointOverride,
        version: null,
        apiVersion: null,
        operatingSystem: null,
        totalMemoryBytes: null,
        cpus: null,
        networkName: this.networkName,
        networkReady: false,
        checkedAt: now,
        error: this.endpointOverride
          ? `Remote container host (${this.endpointOverride}) is unreachable.`
          : 'Container socket not mounted. Mount /var/run/docker.sock (Docker) or /run/podman/podman.sock (Podman) to manage Velocity and Minecraft servers.',
      };
      return this.getLastStatus();
    }

    try {
      const [verRes, infoRes] = await Promise.all([
        this.request(target, 'GET', '/version', undefined, 'application/json', 5_000),
        this.request(target, 'GET', '/info', undefined, 'application/json', 5_000),
      ]);
      if (verRes.status < 200 || verRes.status >= 300) {
        throw new Error(`Engine returned HTTP ${verRes.status}: ${verRes.body.slice(0, 200)}`);
      }
      const ver = JSON.parse(verRes.body) as {
        Version?: string;
        ApiVersion?: string;
        Platform?: { Name?: string };
        Components?: Array<{ Name?: string }>;
      };
      const info =
        infoRes.status >= 200 && infoRes.status < 300
          ? (JSON.parse(infoRes.body) as {
              OperatingSystem?: string;
              MemTotal?: number;
              NCPU?: number;
              ServerVersion?: string;
            })
          : {};

      const platformName = (ver.Platform?.Name || '').toLowerCase();
      const hasPodman =
        platformName.includes('podman') ||
        target.label.toLowerCase().includes('podman') ||
        (ver.Components || []).some((c) => (c.Name || '').toLowerCase().includes('podman'));
      const engine: ContainerEngineType = hasPodman ? 'podman' : 'docker';

      let networkReady = false;
      try {
        const netRes = await this.request(
          target,
          'GET',
          `/networks/${encodeURIComponent(this.networkName)}`,
          undefined,
          'application/json',
          5_000
        );
        networkReady = netRes.status >= 200 && netRes.status < 300;
      } catch {
        networkReady = false;
      }

      this.cachedTarget = target;
      this.lastStatus = {
        available: true,
        engine,
        endpoint: target.label,
        version: ver.Version || info.ServerVersion || null,
        apiVersion: ver.ApiVersion || null,
        operatingSystem: info.OperatingSystem || null,
        totalMemoryBytes: typeof info.MemTotal === 'number' ? info.MemTotal : null,
        cpus: typeof info.NCPU === 'number' ? info.NCPU : null,
        networkName: this.networkName,
        networkReady,
        checkedAt: now,
        error: null,
      };
      return this.getLastStatus();
    } catch (err) {
      this.lastStatus = {
        available: false,
        engine: 'unavailable',
        endpoint: target.label,
        version: null,
        apiVersion: null,
        operatingSystem: null,
        totalMemoryBytes: null,
        cpus: null,
        networkName: this.networkName,
        networkReady: false,
        checkedAt: now,
        error: err instanceof Error ? err.message : 'Unable to reach container engine API',
      };
      return this.getLastStatus();
    }
  }

  public async ensureNetwork(networkName = this.networkName): Promise<void> {
    const target = await this.ensureTarget();
    const inspect = await this.request(target, 'GET', `/networks/${encodeURIComponent(networkName)}`);
    if (inspect.status >= 200 && inspect.status < 300) {
      this.lastStatus.networkReady = true;
      return;
    }
    const create = await this.request(
      target,
      'POST',
      '/networks/create',
      JSON.stringify({
        Name: networkName,
        Driver: 'bridge',
        CheckDuplicate: true,
        Labels: { 'craftmatrix.managed': 'true' },
      })
    );
    if (create.status < 200 || create.status >= 300) {
      throw new Error(`Failed to create network ${networkName}: ${create.body.slice(0, 240)}`);
    }
    this.lastStatus.networkReady = true;
  }

  public async ensureVolume(volumeName: string, labels: Record<string, string> = {}): Promise<void> {
    const cleanVol = validateVolumeName(volumeName);
    const target = await this.ensureTarget();
    const inspect = await this.request(target, 'GET', `/volumes/${encodeURIComponent(cleanVol)}`);
    if (inspect.status >= 200 && inspect.status < 300) {
      return;
    }
    const res = await this.request(
      target,
      'POST',
      '/volumes/create',
      JSON.stringify({
        Name: cleanVol,
        Labels: { 'craftmatrix.managed': 'true', ...labels },
      })
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to create volume ${cleanVol}: ${res.body.slice(0, 240)}`);
    }
  }

  public async removeVolume(volumeName: string): Promise<void> {
    const cleanVol = validateVolumeName(volumeName);
    const target = await this.ensureTarget();
    const res = await this.request(
      target,
      'DELETE',
      `/volumes/${encodeURIComponent(cleanVol)}?force=true`
    );
    if (res.status !== 404 && (res.status < 200 || res.status >= 300)) {
      throw new Error(`Failed to remove volume ${cleanVol}: ${res.body.slice(0, 240)}`);
    }
  }

  public async pullImage(
    imageRef: string,
    onProgress?: (msg: string) => void
  ): Promise<void> {
    const cleanImg = validateImageRef(imageRef, DEFAULT_SERVER_IMAGE);
    const target = await this.ensureTarget();

    // Split image into repo and tag (respecting digests/ports)
    let fromImage = cleanImg;
    let tag = 'latest';
    const lastColon = cleanImg.lastIndexOf(':');
    const lastSlash = cleanImg.lastIndexOf('/');
    if (lastColon > lastSlash) {
      fromImage = cleanImg.slice(0, lastColon);
      tag = cleanImg.slice(lastColon + 1);
    }

    onProgress?.(`Pulling ${fromImage}:${tag}...`);
    const res = await this.request(
      target,
      'POST',
      `/images/create?fromImage=${encodeURIComponent(fromImage)}&tag=${encodeURIComponent(tag)}`,
      undefined,
      'application/json',
      300_000
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to pull image ${cleanImg}: ${res.body.slice(0, 240)}`);
    }
    if (res.body.includes('"errorDetail"') || res.body.includes('"error":')) {
      const lines = res.body.trim().split('\n');
      for (const line of lines.reverse()) {
        try {
          const parsed = JSON.parse(line) as { error?: string };
          if (parsed.error) {
            throw new Error(`Image pull failed: ${parsed.error}`);
          }
        } catch (err) {
          if (err instanceof Error && err.message.startsWith('Image pull failed:')) {
            throw err;
          }
        }
      }
    }
    onProgress?.(`Image ready: ${fromImage}:${tag}`);
  }

  public async uploadFilesToContainer(
    containerId: string,
    destPath: string,
    files: TarFileEntry[]
  ): Promise<void> {
    if (files.length === 0) return;
    const target = await this.ensureTarget();
    const tar = buildTarBuffer(files);
    const res = await this.request(
      target,
      'PUT',
      `/containers/${encodeURIComponent(containerId)}/archive?path=${encodeURIComponent(destPath)}`,
      tar,
      'application/x-tar',
      60_000
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to upload config files to container: ${res.body.slice(0, 240)}`);
    }
  }

  public async createAndStartVelocity(opts: {
    image: string;
    publicPort: number;
    memoryMb: number;
    networkName: string;
    volumeName: string;
    forwardingSecret: string;
    velocityToml: string;
    bridgeJar?: Buffer | null;
    bridgeConfigProperties: string;
  }): Promise<{ containerId: string; containerName: string }> {
    const target = await this.ensureTarget();
    const containerName = 'cm-velocity';
    const image = validateImageRef(opts.image, DEFAULT_PROXY_IMAGE);
    const port = Math.min(Math.max(Math.trunc(opts.publicPort), 1), 65535);
    const memoryMb = Math.min(Math.max(Math.trunc(opts.memoryMb), 256), 32768);

    await this.ensureNetwork(opts.networkName);
    await this.ensureVolume(opts.volumeName, { 'craftmatrix.role': 'proxy' });

    // Remove stale container with same name if present
    await this.request(
      target,
      'DELETE',
      `/containers/${encodeURIComponent(containerName)}?force=true`
    ).catch(() => undefined);

    const payload = {
      Image: image,
      Env: [
        'TYPE=VELOCITY',
        `MEMORY=${memoryMb}M`,
        'REPLACE_ENV_VARIABLES=TRUE',
        'LOG_TIMESTAMP=true',
      ],
      Labels: {
        'craftmatrix.managed': 'true',
        'craftmatrix.role': 'proxy',
        'craftmatrix.server-id': 'velocity',
      },
      ExposedPorts: { '25577/tcp': {} },
      HostConfig: {
        Binds: [`${opts.volumeName}:/server`],
        NetworkMode: opts.networkName,
        RestartPolicy: { Name: 'unless-stopped' },
        PortBindings: {
          '25577/tcp': [{ HostPort: String(port) }],
        },
        Memory: Math.round(memoryMb * 1.35 * 1024 * 1024),
      },
      NetworkingConfig: {
        EndpointsConfig: {
          [opts.networkName]: {
            Aliases: ['cm-velocity', 'velocity'],
          },
        },
      },
    };

    const createRes = await this.request(
      target,
      'POST',
      `/containers/create?name=${encodeURIComponent(containerName)}`,
      JSON.stringify(payload)
    );
    if (createRes.status < 200 || createRes.status >= 300) {
      throw new Error(`Failed to create Velocity container: ${createRes.body.slice(0, 300)}`);
    }
    const { Id: containerId } = JSON.parse(createRes.body) as { Id: string };

    const files: TarFileEntry[] = [
      { path: 'forwarding.secret', content: Buffer.from(opts.forwardingSecret, 'utf8'), mode: 0o600 },
      { path: 'velocity.toml', content: Buffer.from(opts.velocityToml, 'utf8'), mode: 0o644 },
      {
        path: 'plugins/craftmatrix-proxy/config.properties',
        content: Buffer.from(opts.bridgeConfigProperties, 'utf8'),
        mode: 0o600,
      },
    ];
    if (opts.bridgeJar && opts.bridgeJar.length > 0) {
      files.push({
        path: 'plugins/craftmatrix-proxy.jar',
        content: opts.bridgeJar,
        mode: 0o644,
      });
    }
    await this.uploadFilesToContainer(containerId, '/server', files);
    await this.startContainer(containerId);

    return { containerId, containerName };
  }

  public async createAndStartMcServer(opts: {
    slug: string;
    role: 'lobby' | 'game';
    image: string;
    serverType: ContainerServerType;
    version: string;
    memoryMb: number;
    maxPlayers: number;
    motd: string;
    networkName: string;
    volumeName: string;
    forwardingSecret: string;
    autoStart: boolean;
    hostPort?: number | null;
    nodeBridgeJar?: Buffer | null;
    nodeBridgeConfigYml: string;
  }): Promise<{ containerId: string; containerName: string }> {
    const target = await this.ensureTarget();
    const containerName = sanitizeContainerName(opts.slug);
    const image = validateImageRef(opts.image, DEFAULT_SERVER_IMAGE);
    const version = validateMcVersion(opts.version);
    const memoryMb = Math.min(Math.max(Math.trunc(opts.memoryMb), 512), 65536);
    const maxPlayers = Math.min(Math.max(Math.trunc(opts.maxPlayers), 1), 10000);
    const cleanMotd = (opts.motd || `CraftMatrix ${opts.slug}`).replace(/[\r\n\0]+/g, ' ').slice(0, 120);
    const publishedPort =
      typeof opts.hostPort === 'number' && Number.isInteger(opts.hostPort) && opts.hostPort >= 1 && opts.hostPort <= 65535
        ? opts.hostPort
        : null;

    await this.ensureNetwork(opts.networkName);
    await this.ensureVolume(opts.volumeName, {
      'craftmatrix.role': opts.role,
      'craftmatrix.server-id': opts.slug,
    });

    await this.request(
      target,
      'DELETE',
      `/containers/${encodeURIComponent(containerName)}?force=true`
    ).catch(() => undefined);

    const env = [
      'EULA=TRUE',
      `TYPE=${opts.serverType}`,
      `VERSION=${version}`,
      'ONLINE_MODE=FALSE',
      `MEMORY=${memoryMb}M`,
      `MAX_PLAYERS=${maxPlayers}`,
      `MOTD=${cleanMotd}`,
      'SERVER_PORT=25565',
      'USE_AIKAR_FLAGS=true',
    ];

    const hostConfig: Record<string, unknown> = {
      Binds: [`${opts.volumeName}:/data`],
      NetworkMode: opts.networkName,
      RestartPolicy: { Name: opts.autoStart ? 'unless-stopped' : 'no' },
      Memory: Math.round(memoryMb * 1.35 * 1024 * 1024),
    };
    if (publishedPort !== null) {
      // Remote host server: expose port so Velocity on the primary host can route traffic to it.
      // Firewall this port range to accept traffic only from the Velocity host or private VPN.
      hostConfig.PortBindings = {
        '25565/tcp': [{ HostPort: String(publishedPort) }],
      };
    }

    const payload: Record<string, unknown> = {
      Image: image,
      Env: env,
      Labels: {
        'craftmatrix.managed': 'true',
        'craftmatrix.role': opts.role,
        'craftmatrix.server-id': opts.slug,
      },
      ...(publishedPort !== null ? { ExposedPorts: { '25565/tcp': {} } } : {}),
      HostConfig: hostConfig,
      NetworkingConfig: {
        EndpointsConfig: {
          [opts.networkName]: {
            Aliases: [containerName, opts.slug],
          },
        },
      },
    };

    const createRes = await this.request(
      target,
      'POST',
      `/containers/create?name=${encodeURIComponent(containerName)}`,
      JSON.stringify(payload)
    );
    if (createRes.status < 200 || createRes.status >= 300) {
      throw new Error(`Failed to create server container ${containerName}: ${createRes.body.slice(0, 300)}`);
    }
    const { Id: containerId } = JSON.parse(createRes.body) as { Id: string };

    const files: TarFileEntry[] = [
      {
        path: 'plugins/craftmatrix-server/config.yml',
        content: Buffer.from(opts.nodeBridgeConfigYml, 'utf8'),
        mode: 0o600,
      },
    ];

    if (opts.nodeBridgeJar && opts.nodeBridgeJar.length > 0) {
      files.push({
        path: 'plugins/craftmatrix-server.jar',
        content: opts.nodeBridgeJar,
        mode: 0o644,
      });
    }

    // Configure Paper / Purpur modern Velocity forwarding directly
    if (opts.serverType === 'PAPER' || opts.serverType === 'PURPUR') {
      const safeSecret = opts.forwardingSecret.replace(/["'\\\r\n]/g, '');
      const paperGlobal = [
        'proxies:',
        '  bungee-cord:',
        '    online-mode: false',
        '  velocity:',
        '    enabled: true',
        '    online-mode: true',
        `    secret: "${safeSecret}"`,
        '',
      ].join('\n');
      files.push({
        path: 'config/paper-global.yml',
        content: Buffer.from(paperGlobal, 'utf8'),
        mode: 0o600,
      });
    }

    await this.uploadFilesToContainer(containerId, '/data', files);
    if (opts.autoStart) {
      await this.startContainer(containerId);
    }

    return { containerId, containerName };
  }

  public async startContainer(containerIdOrName: string): Promise<void> {
    const target = await this.ensureTarget();
    const res = await this.request(
      target,
      'POST',
      `/containers/${encodeURIComponent(containerIdOrName)}/start`,
      undefined,
      'application/json',
      30_000
    );
    if (res.status !== 204 && res.status !== 304 && (res.status < 200 || res.status >= 300)) {
      throw new Error(`Failed to start container ${containerIdOrName}: ${res.body.slice(0, 240)}`);
    }
  }

  public async stopContainer(containerIdOrName: string, timeoutSeconds = 20): Promise<void> {
    const target = await this.ensureTarget();
    const res = await this.request(
      target,
      'POST',
      `/containers/${encodeURIComponent(containerIdOrName)}/stop?t=${Math.trunc(timeoutSeconds)}`,
      undefined,
      'application/json',
      (timeoutSeconds + 15) * 1000
    );
    if (
      res.status !== 204 &&
      res.status !== 304 &&
      res.status !== 404 &&
      (res.status < 200 || res.status >= 300)
    ) {
      throw new Error(`Failed to stop container ${containerIdOrName}: ${res.body.slice(0, 240)}`);
    }
  }

  public async restartContainer(containerIdOrName: string, timeoutSeconds = 20): Promise<void> {
    const target = await this.ensureTarget();
    const res = await this.request(
      target,
      'POST',
      `/containers/${encodeURIComponent(containerIdOrName)}/restart?t=${Math.trunc(timeoutSeconds)}`,
      undefined,
      'application/json',
      (timeoutSeconds + 20) * 1000
    );
    if (res.status !== 204 && (res.status < 200 || res.status >= 300)) {
      throw new Error(`Failed to restart container ${containerIdOrName}: ${res.body.slice(0, 240)}`);
    }
  }

  public async removeContainer(containerIdOrName: string): Promise<void> {
    const target = await this.ensureTarget();
    const res = await this.request(
      target,
      'DELETE',
      `/containers/${encodeURIComponent(containerIdOrName)}?force=true&v=false`
    );
    if (res.status !== 404 && (res.status < 200 || res.status >= 300)) {
      throw new Error(`Failed to remove container ${containerIdOrName}: ${res.body.slice(0, 240)}`);
    }
  }

  public async inspectContainerState(
    containerIdOrName: string
  ): Promise<ContainerLifecycleState> {
    try {
      const target = await this.ensureTarget();
      const res = await this.request(
        target,
        'GET',
        `/containers/${encodeURIComponent(containerIdOrName)}/json`,
        undefined,
        'application/json',
        5_000
      );
      if (res.status === 404) return 'stopped';
      if (res.status < 200 || res.status >= 300) return 'unavailable';
      const json = JSON.parse(res.body) as {
        State?: { Status?: string; Running?: boolean; Restarting?: boolean };
      };
      const st = (json.State?.Status || '').toLowerCase();
      if (st === 'running') return 'running';
      if (st === 'restarting') return 'starting';
      if (st === 'created') return 'stopped';
      if (st === 'exited' || st === 'dead') return 'stopped';
      if (st === 'paused') return 'stopped';
      return json.State?.Running ? 'running' : 'stopped';
    } catch {
      return 'unavailable';
    }
  }

  public async listManagedContainerStates(): Promise<Map<string, ContainerLifecycleState>> {
    const result = new Map<string, ContainerLifecycleState>();
    try {
      const target = await this.ensureTarget();
      const filters = JSON.stringify({ label: ['craftmatrix.managed=true'] });
      const res = await this.request(
        target,
        'GET',
        `/containers/json?all=true&filters=${encodeURIComponent(filters)}`,
        undefined,
        'application/json',
        5_000
      );
      if (res.status < 200 || res.status >= 300) return result;
      const items = JSON.parse(res.body) as Array<{
        State?: string;
        Labels?: Record<string, string>;
      }>;
      for (const item of items) {
        const serverId = item.Labels?.['craftmatrix.server-id'];
        if (!serverId) continue;
        const st = (item.State || '').toLowerCase();
        const mapped: ContainerLifecycleState =
          st === 'running'
            ? 'running'
            : st === 'restarting'
            ? 'starting'
            : st === 'created' || st === 'exited' || st === 'dead' || st === 'paused'
            ? 'stopped'
            : 'error';
        result.set(serverId, mapped);
      }
    } catch {
      // Ignore if socket temporarily unavailable
    }
    return result;
  }
}

export function buildDefaultVelocityToml(opts: {
  publicPort?: number;
  motd?: string;
  maxPlayers?: number;
  lobbyHost?: string;
  lobbyPort?: number;
  servers?: Record<string, string>;
}): string {
  const lobbyAddr = `${opts.lobbyHost || 'cm-lobby'}:${opts.lobbyPort || 25565}`;
  const servers: Record<string, string> = {
    lobby: lobbyAddr,
    ...(opts.servers || {}),
  };
  const serverLines = Object.entries(servers)
    .map(([name, addr]) => `${name} = "${addr}"`)
    .join('\n');
  const safeMotd = (opts.motd || 'CraftMatrix Minecraft Network').replace(/["\r\n]/g, '');

  return [
    'config-version = "2.7"',
    'bind = "0.0.0.0:25577"',
    `motd = "${safeMotd}"`,
    `show-max-players = ${opts.maxPlayers ?? 100}`,
    'online-mode = true',
    'force-key-authentication = true',
    'player-info-forwarding-mode = "modern"',
    'forwarding-secret-file = "forwarding.secret"',
    'ping-passthrough = "DISABLED"',
    '',
    '[servers]',
    serverLines,
    'try = [',
    '  "lobby"',
    ']',
    '',
    '[forced-hosts]',
    '',
    '[advanced]',
    'compression-threshold = 256',
    'compression-level = -1',
    'login-ratelimit = 3000',
    'connection-timeout = 5000',
    'read-timeout = 30000',
    '',
  ].join('\n');
}
