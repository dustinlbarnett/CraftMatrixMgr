import crypto from 'node:crypto';
import type {
  OfficialSoftwareProject,
  SoftwareUpgradeStatus,
  SoftwareVersionOption,
} from '../src/types/velocity.ts';
import { parseCurrentVelocityString } from './velocityUpdateService.ts';

const USER_AGENT = 'CraftMatrix-Dashboard/0.1';
const MAX_JAR_BYTES = 250 * 1024 * 1024;
const ALLOWED_HOSTS = new Set([
  'fill.papermc.io',
  'fill-data.papermc.io',
  'api.purpurmc.org',
]);

export const SAFE_JAR_BASENAME_RE = /^[a-zA-Z0-9._+-]+\.jar$/;

const PAPERMC_PROJECTS = new Set<OfficialSoftwareProject>(['velocity', 'paper', 'folia']);

export function getProjectLabel(project: OfficialSoftwareProject): string {
  switch (project) {
    case 'velocity':
      return 'Velocity';
    case 'paper':
      return 'Paper';
    case 'folia':
      return 'Folia';
    case 'purpur':
      return 'Purpur';
  }
}

export function getProjectSourceInfo(project: OfficialSoftwareProject): {
  sourceName: string;
  sourceUrl: string;
  checksumAlgorithm: 'sha256' | 'md5';
} {
  if (project === 'purpur') {
    return {
      sourceName: 'Purpur Official API (v2)',
      sourceUrl: 'https://purpurmc.org/downloads',
      checksumAlgorithm: 'md5',
    };
  }
  return {
    sourceName: 'PaperMC Fill API (v3)',
    sourceUrl: `https://papermc.io/downloads/${project}`,
    checksumAlgorithm: 'sha256',
  };
}

export function isOfficialSoftwareProject(value: unknown): value is OfficialSoftwareProject {
  return value === 'velocity' || value === 'paper' || value === 'folia' || value === 'purpur';
}

export function isValidTargetJarName(name: string): boolean {
  if (!name || name.length > 160) return false;
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.includes('\0')) {
    return false;
  }
  return SAFE_JAR_BASENAME_RE.test(name);
}

function assertAllowedHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid official download URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Refused non-HTTPS software URL');
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Disallowed software host: ${parsed.hostname}`);
  }
  return parsed;
}

async function fetchJsonAllowlisted<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const safeUrl = assertAllowedHttpsUrl(url);
  const res = await fetch(safeUrl.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Official API (${safeUrl.hostname}) returned HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

function parseVersionTuple(ver: string): number[] | null {
  const match = ver.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

function compareVersionStringsDesc(a: string, b: string): number {
  const ta = parseVersionTuple(a);
  const tb = parseVersionTuple(b);
  if (ta && tb) {
    for (let i = 0; i < 3; i += 1) {
      if (ta[i] !== tb[i]) return tb[i] - ta[i];
    }
  }
  const aSnap = a.toUpperCase().includes('SNAPSHOT');
  const bSnap = b.toUpperCase().includes('SNAPSHOT');
  if (aSnap !== bSnap) return aSnap ? 1 : -1;
  return b.localeCompare(a, undefined, { numeric: true });
}

export interface ParsedServerSoftware {
  project: OfficialSoftwareProject | null;
  version: string | null;
  build: number | null;
  isSnapshot: boolean;
}

export function parseServerSoftware(raw: string): ParsedServerSoftware {
  const text = (raw || '').trim();
  if (!text) {
    return { project: null, version: null, build: null, isSnapshot: false };
  }

  const lower = text.toLowerCase();
  let project: OfficialSoftwareProject | null = null;
  if (lower.includes('purpur')) {
    project = 'purpur';
  } else if (lower.includes('folia')) {
    project = 'folia';
  } else if (lower.includes('paper')) {
    project = 'paper';
  } else if (lower.includes('velocity')) {
    project = 'velocity';
  }

  if (project === 'velocity') {
    const parsed = parseCurrentVelocityString(text);
    return {
      project: 'velocity',
      version: parsed.isProtocolRange ? null : parsed.version || null,
      build: parsed.build,
      isSnapshot: parsed.isSnapshot,
    };
  }

  // Extract MC version from formats like:
  // "git-Paper-496 (MC: 1.21.4)", "1.21.4-496-abc1234 (MC: 1.21.4)", "Purpur 1.21.4-2398"
  const mcParenMatch = text.match(/\(MC:\s*([0-9]+\.[0-9]+(?:\.[0-9]+)?(?:-[A-Za-z0-9.]+)?)\)/i);
  const directVerMatch = text.match(/\b(\d+\.\d+(?:\.\d+)?(?:-SNAPSHOT)?)\b/i);
  const version = mcParenMatch?.[1] || directVerMatch?.[1] || null;

  // Extract build number from common Bukkit/Paper/Purpur strings
  let build: number | null = null;
  const namedBuildMatch = text.match(/(?:paper|purpur|folia|spigot|build)[-\s#b]+(\d+)/i);
  const dashedBuildMatch = text.match(/\b\d+\.\d+(?:\.\d+)?-(\d+)(?:-[a-f0-9]+|\b)/i);
  const hashBuildMatch = text.match(/#(\d+)\b/);
  const rawBuild = namedBuildMatch?.[1] || dashedBuildMatch?.[1] || hashBuildMatch?.[1];
  if (rawBuild) {
    const parsedBuild = Number(rawBuild);
    if (Number.isSafeInteger(parsedBuild) && parsedBuild >= 0) {
      build = parsedBuild;
    }
  }

  const isSnapshot = text.toUpperCase().includes('SNAPSHOT');
  return { project, version, build, isSnapshot };
}

interface FillProjectResponse {
  versions?: Record<string, string[]>;
}

interface FillBuildDownload {
  name?: string;
  checksums?: {
    sha256?: string;
  };
  size?: number;
  url?: string;
}

interface FillBuildResponse {
  id: number;
  time?: string;
  channel?: string;
  downloads?: Record<string, FillBuildDownload>;
}

interface PurpurProjectResponse {
  versions?: string[];
}

interface PurpurBuildResponse {
  project?: string;
  version?: string;
  build?: string;
  result?: string;
  timestamp?: number;
  md5?: string;
}

function getFamilyForPurpurVersion(ver: string): string {
  const parts = ver.split('.');
  if (parts.length >= 2) {
    return `${parts[0]}.${parts[1]}`;
  }
  return ver;
}

async function fetchPaperMcVersions(project: OfficialSoftwareProject): Promise<SoftwareVersionOption[]> {
  const data = await fetchJsonAllowlisted<FillProjectResponse>(
    `https://fill.papermc.io/v3/projects/${encodeURIComponent(project)}`
  );
  const versionsMap = data.versions || {};
  const familyKeys = Object.keys(versionsMap).sort((a, b) => compareVersionStringsDesc(a, b));
  const options: SoftwareVersionOption[] = [];
  const seen = new Set<string>();

  for (const family of familyKeys) {
    const list = Array.isArray(versionsMap[family]) ? versionsMap[family] : [];
    const sorted = [...list].sort((a, b) => compareVersionStringsDesc(a, b));
    for (const ver of sorted) {
      if (!ver || seen.has(ver)) continue;
      seen.add(ver);
      options.push({
        version: ver,
        family,
        isSnapshot: ver.toUpperCase().includes('SNAPSHOT'),
      });
    }
  }
  return options;
}

async function fetchPaperMcLatestBuild(
  project: OfficialSoftwareProject,
  version: string,
  preferSnapshot: boolean
): Promise<FillBuildResponse | null> {
  const builds = await fetchJsonAllowlisted<FillBuildResponse[]>(
    `https://fill.papermc.io/v3/projects/${encodeURIComponent(project)}/versions/${encodeURIComponent(version)}/builds`
  );
  if (!Array.isArray(builds) || builds.length === 0) return null;

  const valid = builds.filter(
    (b) => typeof b?.id === 'number' && b.downloads && b.downloads['server:default']?.url
  );
  if (valid.length === 0) return null;
  valid.sort((a, b) => b.id - a.id);

  if (!preferSnapshot) {
    const stable = valid.find((b) => String(b.channel || '').toUpperCase() === 'STABLE');
    if (stable) return stable;
  }
  return valid[0];
}

async function fetchPurpurVersions(): Promise<SoftwareVersionOption[]> {
  const data = await fetchJsonAllowlisted<PurpurProjectResponse>(
    'https://api.purpurmc.org/v2/purpur'
  );
  const list = Array.isArray(data.versions) ? data.versions : [];
  const sorted = [...list].sort((a, b) => compareVersionStringsDesc(a, b));
  return sorted.map((ver) => ({
    version: ver,
    family: getFamilyForPurpurVersion(ver),
    isSnapshot: ver.toUpperCase().includes('SNAPSHOT'),
  }));
}

async function fetchPurpurBuild(
  version: string,
  build?: number
): Promise<PurpurBuildResponse | null> {
  const buildSeg = build !== undefined ? String(build) : 'latest';
  const data = await fetchJsonAllowlisted<PurpurBuildResponse>(
    `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/${encodeURIComponent(buildSeg)}`
  );
  if (!data?.build || !data.md5) return null;
  return data;
}

export async function checkOfficialSoftwareUpdates(params: {
  project: OfficialSoftwareProject | null;
  currentRaw: string;
  bridgeConnected: boolean;
  upgradeSupportedByBridge: boolean;
  detectedJarFileName: string | null;
  rootJars: string[];
}): Promise<SoftwareUpgradeStatus> {
  const checkedAt = Date.now();
  const parsed = parseServerSoftware(params.currentRaw);
  const project = params.project;

  if (!project) {
    return {
      supported: false,
      project: null,
      projectLabel: params.currentRaw.trim() || 'Unknown software',
      sourceName: null,
      sourceUrl: null,
      checksumAlgorithm: null,
      currentRaw: params.currentRaw,
      currentVersion: parsed.version,
      currentBuild: parsed.build,
      latestVersion: null,
      latestBuild: null,
      latestBuildChannel: null,
      latestBuildTime: null,
      latestFileName: null,
      latestFileSize: null,
      outdated: false,
      availableVersions: [],
      detectedJarFileName: params.detectedJarFileName,
      rootJars: params.rootJars,
      bridgeConnected: params.bridgeConnected,
      upgradeSupportedByBridge: params.upgradeSupportedByBridge,
      checkedAt,
      error: null,
    };
  }

  const projectLabel = getProjectLabel(project);
  const source = getProjectSourceInfo(project);

  try {
    let availableVersions: SoftwareVersionOption[] = [];
    let latestVersion: string | null = null;
    let latestBuild: number | null = null;
    let latestBuildChannel: string | null = null;
    let latestBuildTime: string | null = null;
    let latestFileName: string | null = null;
    let latestFileSize: number | null = null;

    if (PAPERMC_PROJECTS.has(project)) {
      availableVersions = await fetchPaperMcVersions(project);
      if (availableVersions.length === 0) {
        throw new Error(`No ${projectLabel} versions returned by PaperMC Fill API`);
      }

      const preferSnapshot = project === 'velocity' && parsed.isSnapshot;
      const defaultOption = preferSnapshot
        ? availableVersions[0]
        : availableVersions.find((v) => !v.isSnapshot) ?? availableVersions[0];

      latestVersion = defaultOption.version;
      const buildInfo = await fetchPaperMcLatestBuild(project, latestVersion, preferSnapshot);
      if (buildInfo) {
        const dl = buildInfo.downloads?.['server:default'];
        latestBuild = buildInfo.id;
        latestBuildChannel = buildInfo.channel || null;
        latestBuildTime = buildInfo.time || null;
        latestFileName = dl?.name || `${project}-${latestVersion}-${buildInfo.id}.jar`;
        latestFileSize = typeof dl?.size === 'number' ? dl.size : null;
      }
    } else {
      availableVersions = await fetchPurpurVersions();
      if (availableVersions.length === 0) {
        throw new Error('No Purpur versions returned by Purpur API');
      }
      latestVersion = availableVersions[0].version;
      const buildInfo = await fetchPurpurBuild(latestVersion);
      if (buildInfo && buildInfo.build) {
        latestBuild = Number(buildInfo.build);
        latestBuildChannel = buildInfo.result === 'SUCCESS' ? 'STABLE' : buildInfo.result || null;
        latestBuildTime =
          typeof buildInfo.timestamp === 'number'
            ? new Date(buildInfo.timestamp).toISOString()
            : null;
        latestFileName = `purpur-${latestVersion}-${buildInfo.build}.jar`;
        latestFileSize = null;
      }
    }

    let outdated = false;
    if (parsed.version && latestVersion) {
      const sameVersion = parsed.version.toLowerCase() === latestVersion.toLowerCase();
      if (sameVersion) {
        outdated =
          latestBuild !== null &&
          parsed.build !== null &&
          parsed.build < latestBuild;
      } else {
        const currentTuple = parseVersionTuple(parsed.version);
        const latestTuple = parseVersionTuple(latestVersion);
        if (currentTuple && latestTuple) {
          let cmp = 0;
          for (let i = 0; i < 3; i += 1) {
            if (currentTuple[i] !== latestTuple[i]) {
              cmp = currentTuple[i] - latestTuple[i];
              break;
            }
          }
          if (cmp < 0) {
            outdated = true;
          } else if (cmp === 0) {
            outdated = parsed.isSnapshot && !latestVersion.toUpperCase().includes('SNAPSHOT');
          }
        }
      }
    }

    return {
      supported: true,
      project,
      projectLabel,
      sourceName: source.sourceName,
      sourceUrl: source.sourceUrl,
      checksumAlgorithm: source.checksumAlgorithm,
      currentRaw: params.currentRaw,
      currentVersion: parsed.version,
      currentBuild: parsed.build,
      latestVersion,
      latestBuild,
      latestBuildChannel,
      latestBuildTime,
      latestFileName,
      latestFileSize,
      outdated,
      availableVersions,
      detectedJarFileName: params.detectedJarFileName,
      rootJars: params.rootJars,
      bridgeConnected: params.bridgeConnected,
      upgradeSupportedByBridge: params.upgradeSupportedByBridge,
      checkedAt,
      error: null,
    };
  } catch (err) {
    return {
      supported: true,
      project,
      projectLabel,
      sourceName: source.sourceName,
      sourceUrl: source.sourceUrl,
      checksumAlgorithm: source.checksumAlgorithm,
      currentRaw: params.currentRaw,
      currentVersion: parsed.version,
      currentBuild: parsed.build,
      latestVersion: null,
      latestBuild: null,
      latestBuildChannel: null,
      latestBuildTime: null,
      latestFileName: null,
      latestFileSize: null,
      outdated: false,
      availableVersions: [],
      detectedJarFileName: params.detectedJarFileName,
      rootJars: params.rootJars,
      bridgeConnected: params.bridgeConnected,
      upgradeSupportedByBridge: params.upgradeSupportedByBridge,
      checkedAt,
      error: err instanceof Error ? err.message : `Unable to reach ${source.sourceName}`,
    };
  }
}

export interface DownloadedSoftwareArtifact {
  project: OfficialSoftwareProject;
  version: string;
  build: number;
  fileName: string;
  sizeBytes: number;
  checksumAlgorithm: 'sha256' | 'md5';
  checksum: string;
  buffer: Buffer;
}

export async function downloadOfficialSoftwareJar(
  project: OfficialSoftwareProject,
  requestedVersion: string,
  requestedBuild?: number
): Promise<DownloadedSoftwareArtifact> {
  const version = requestedVersion.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(version) || version.includes('..') || version.length > 64) {
    throw new Error('Invalid target software version');
  }

  let downloadUrl: string;
  let expectedChecksum: string;
  let checksumAlgorithm: 'sha256' | 'md5';
  let fileName: string;
  let resolvedBuild: number;

  if (PAPERMC_PROJECTS.has(project)) {
    const builds = await fetchJsonAllowlisted<FillBuildResponse[]>(
      `https://fill.papermc.io/v3/projects/${encodeURIComponent(project)}/versions/${encodeURIComponent(version)}/builds`
    );
    if (!Array.isArray(builds) || builds.length === 0) {
      throw new Error(`No official builds found for ${getProjectLabel(project)} ${version}`);
    }

    const candidates = builds
      .filter((b) => typeof b?.id === 'number' && b.downloads?.['server:default']?.url)
      .sort((a, b) => b.id - a.id);

    const chosen =
      requestedBuild !== undefined
        ? candidates.find((b) => b.id === requestedBuild)
        : candidates.find((b) => String(b.channel || '').toUpperCase() === 'STABLE') ??
          candidates[0];

    if (!chosen) {
      throw new Error(`Requested build was not found for ${getProjectLabel(project)} ${version}`);
    }

    const dl = chosen.downloads!['server:default'];
    if (!dl?.url || !dl.checksums?.sha256) {
      throw new Error('Official build metadata is missing a download URL or SHA-256 checksum');
    }

    downloadUrl = dl.url;
    expectedChecksum = dl.checksums.sha256.toLowerCase();
    checksumAlgorithm = 'sha256';
    fileName = dl.name || `${project}-${version}-${chosen.id}.jar`;
    resolvedBuild = chosen.id;
  } else {
    const buildInfo = await fetchPurpurBuild(version, requestedBuild);
    if (!buildInfo || !buildInfo.build || !buildInfo.md5) {
      throw new Error(`No official Purpur build found for version ${version}`);
    }
    resolvedBuild = Number(buildInfo.build);
    if (!Number.isSafeInteger(resolvedBuild) || resolvedBuild <= 0) {
      throw new Error('Invalid Purpur build identifier');
    }
    downloadUrl = `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/${encodeURIComponent(String(resolvedBuild))}/download`;
    expectedChecksum = buildInfo.md5.toLowerCase();
    checksumAlgorithm = 'md5';
    fileName = `purpur-${version}-${resolvedBuild}.jar`;
  }

  // Allow up to 3 HTTPS redirects only across allowlisted official hosts
  let currentUrl = assertAllowedHttpsUrl(downloadUrl).toString();
  let response: Response | null = null;
  for (let hops = 0; hops < 4; hops += 1) {
    const res = await fetch(currentUrl, {
      headers: {
        Accept: 'application/java-archive, application/octet-stream, */*',
        'User-Agent': USER_AGENT,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Official download server returned a redirect without Location header');
      }
      currentUrl = assertAllowedHttpsUrl(new URL(location, currentUrl).toString()).toString();
      continue;
    }

    response = res;
    break;
  }

  if (!response) {
    throw new Error('Too many redirects while downloading official JAR');
  }
  if (!response.ok) {
    throw new Error(`Official JAR download failed with HTTP ${response.status}`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_JAR_BYTES) {
      throw new Error('Official JAR exceeds maximum allowed size (250 MB)');
    }
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Official download response body is empty');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_JAR_BYTES) {
      await reader.cancel();
      throw new Error('Official JAR exceeds maximum allowed size (250 MB)');
    }
    chunks.push(Buffer.from(value));
  }

  if (totalBytes < 4) {
    throw new Error('Downloaded software artifact is empty or truncated');
  }

  const buffer = Buffer.concat(chunks, totalBytes);

  // Verify ZIP/JAR magic bytes (PK\x03\x04)
  if (
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new Error('Downloaded file is not a valid JAR archive');
  }

  const actualChecksum = crypto.createHash(checksumAlgorithm).update(buffer).digest('hex');
  if (actualChecksum.toLowerCase() !== expectedChecksum) {
    throw new Error(
      `Checksum verification failed (${checksumAlgorithm.toUpperCase()} mismatch). Aborted upgrade.`
    );
  }

  return {
    project,
    version,
    build: resolvedBuild,
    fileName,
    sizeBytes: buffer.byteLength,
    checksumAlgorithm,
    checksum: actualChecksum,
    buffer,
  };
}
