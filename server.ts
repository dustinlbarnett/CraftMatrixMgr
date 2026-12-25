import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ArchivedVolume,
  AuthStatusResponse,
  BridgeRemotePlugin,
  ContainerHost,
  ContainerLifecycleState,
  ContainerServerType,
  CoreStackInfo,
  EmailAlertUpdatePayload,
  HostConnectionType,
  InstalledPlugin,
  MemoryPoint,
  PortalApiStatus,
  PortalMetadata,
  ProvisionProgressEvent,
  ServerConfigFileMeta,
  ServerMemorySnapshot,
  SetupTestResult,
  WsClientMessage,
  WsServerMessage,
} from './src/types/velocity.ts';
import {
  buildDefaultVelocityToml,
  DEFAULT_NETWORK_NAME,
  DEFAULT_PROXY_IMAGE,
  DEFAULT_PUBLIC_PORT,
  DEFAULT_SERVER_IMAGE,
  DockerOrchestrator,
  isLinkLocalOrMetadataHost,
  makeVolumeName,
  sanitizeContainerName,
  validateAdvertiseHost,
  validateEndpointUrl,
  validateHostId,
  validateImageRef,
  validateMcVersion,
  validateServerSlug,
  validateVolumeName,
} from './server/dockerOrchestrator.ts';
import {
  removeServerFromVelocityToml,
  upsertServerInVelocityToml,
} from './server/velocityTomlSync.ts';
import {
  findMatchingRemotePlugin,
  hasExactRemoteFileMatch,
  pluginVersionsMatch,
} from './src/utils/pluginRuntime.ts';
import {
  checkAllPluginUpdates,
  clearAllPendingPluginActions,
  deleteNodePluginsStorage,
  fetchHangarAvatar,
  getAllNodePluginManifests,
  getHangarProjectVersionsWithReleases,
  getInstalledPlugins,
  installHangarPlugin,
  readPluginBinaryForBridge,
  searchHangarProjects,
  setPluginPendingAction,
  togglePluginEnabled,
  uninstallPlugin,
} from './server/hangarService.ts';
import { checkVelocityVersion } from './server/velocityUpdateService.ts';
import {
  checkOfficialSoftwareUpdates,
  downloadOfficialSoftwareJar,
  getProjectLabel,
  isOfficialSoftwareProject,
  isValidTargetJarName,
  parseServerSoftware,
  type DownloadedSoftwareArtifact,
} from './server/softwareUpgradeService.ts';
import { VelocityTelemetryEngine } from './server/velocityEngine.ts';
import { RateLimitedTelemetryScheduler } from './server/telemetryScheduler.ts';
import {
  addArchivedVolume,
  buildConfigBackup,
  createInitialConfig,
  createWebhookEndpoint,
  DEFAULT_EMAIL_ALERT_CONFIG,
  DEFAULT_LOG_STORAGE,
  DEFAULT_PUSH_ALERTS_CONFIG,
  DEFAULT_TELEMETRY_STORAGE,
  DEFAULT_WEBHOOK_ALERTS_CONFIG,
  deleteWebhookEndpoint,
  generateForwardingSecret,
  getDefaultLocalHost,
  isValidEmailAddress,
  loadAppConfig,
  maskBridgeToken,
  normalizeEmailAlertConfig,
  normalizeHosts,
  normalizeLogStorage,
  normalizePushAlertsConfig,
  normalizeRecipientList,
  normalizeTelemetryStorage,
  normalizeWebhookAlertsConfig,
  type PersistedAppConfig,
  type PersistedContainerHostConfig,
  removeArchivedVolume,
  removeContainerHost,
  removePushSubscription,
  renamePushSubscription,
  rotateBridgeToken,
  rotateNodeBridgeToken,
  rotatePortalApiKey,
  SetupAlreadyCompletedError,
  toPublicEmailAlertConfig,
  toPublicPushAlertsConfig,
  toPublicWebhookAlertsConfig,
  updateBackendMeta,
  updateCoreStackConfig,
  updateEmailAlertConfig,
  updateLogStorageConfig,
  updatePersistedProxyAndBackends,
  updatePortalApiConfig,
  updatePushAlertsConfig,
  updateTelemetryStorageConfig,
  updateWebhookAlertsConfig,
  updateWebhookEndpoint,
  upsertContainerHost,
  upsertPushSubscription,
  validateAndNormalizeBackup,
} from './server/configStore.ts';
import { type ConsoleLogRecordInput, StatsDatabase } from './server/statsDb.ts';
import {
  EMAIL_HISTORY_MAX_ENTRIES,
  EmailAlertService,
} from './server/emailAlertService.ts';
import {
  NOTIFICATION_HISTORY_MAX_ENTRIES,
  NotificationService,
  validatePushEndpointUrl,
  validateWebhookUrl,
} from './server/notificationService.ts';
import { VelocityBridgeManager } from './server/bridgeManager.ts';
import { BackendNodeBridgeManager } from './server/nodeBridgeManager.ts';
import {
  readAppVersionFromPackageJson,
  stampNodePluginYmlVersion,
  stampPomVersion,
  stampVelocityPluginJavaVersion,
} from './server/bridgeVersion.ts';
import { createZipArchive } from './server/zipBuilder.ts';
import { parseVelocityToml } from './src/utils/velocityToml.ts';
import {
  getAllowedNodeConfigSpec,
  validateNodeConfigContent,
} from './src/utils/serverConfig.ts';
import {
  checkLoginRateLimit,
  extractBearerToken,
  extractCookieValue,
  hashPassword,
  issueSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  validatePassword,
  validateUsername,
  verifyPassword,
  verifySessionToken,
} from './server/authService.ts';
import { pingMinecraftServer, validateTargetHost } from './server/mcPing.ts';

const PORT = Number(process.env.PORT) || 3000;
const PREBUILT_BRIDGE_JAR_PATH = path.resolve(
  process.cwd(),
  'public-assets',
  'craftmatrix-proxy.jar'
);
const BRIDGE_PLUGIN_SRC_DIR = path.resolve(process.cwd(), 'bridge-plugin');
const PREBUILT_NODE_BRIDGE_JAR_PATH = path.resolve(
  process.cwd(),
  'public-assets',
  'craftmatrix-server.jar'
);
const NODE_BRIDGE_PLUGIN_SRC_DIR = path.resolve(process.cwd(), 'node-bridge-plugin');
const PREBUILT_LAUNCHER_JAR_PATH = path.resolve(
  process.cwd(),
  'public-assets',
  'craftmatrix-launcher.jar'
);

function resolveWebSocketEndpointUrl(req?: express.Request | http.IncomingMessage, suffix = '/bridge'): string {
  const hostHeader = req?.headers['x-forwarded-host'] || req?.headers.host;
  const rawHost = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  if (rawHost && typeof rawHost === 'string') {
    const cleanHost = rawHost
      .split(',')[0]
      .trim()
      .replace(/[^a-zA-Z0-9.:\-[\]]/g, '');
    if (cleanHost) {
      const protoHeader = req?.headers['x-forwarded-proto'];
      const proto = Array.isArray(protoHeader)
        ? protoHeader[0]
        : protoHeader || ((req as express.Request | undefined)?.secure ? 'https' : 'http');
      const wsProto = String(proto).toLowerCase().includes('https') ? 'wss' : 'ws';
      return `${wsProto}://${cleanHost}${suffix}`;
    }
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    return `${appUrl.replace(/^http/i, 'ws').replace(/\/+$/, '')}${suffix}`;
  }
  return `ws://127.0.0.1:${PORT}${suffix}`;
}

function resolveBridgeUrl(req?: express.Request | http.IncomingMessage): string {
  return resolveWebSocketEndpointUrl(req, '/bridge');
}

function resolveNodeBridgeUrl(req?: express.Request | http.IncomingMessage): string {
  return resolveWebSocketEndpointUrl(req, '/node-bridge');
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  const defaultJsonParser = express.json({ limit: '1mb' });
  const fileContentJsonParser = express.json({ limit: '2mb' });
  const fileUploadJsonParser = express.json({ limit: '12mb' });
  app.use((req, res, next) => {
    if (
      (req.path === '/api/proxy/files/upload' ||
        /^\/api\/nodes\/[^/]+\/files\/upload$/.test(req.path)) &&
      req.method === 'POST'
    ) {
      fileUploadJsonParser(req, res, next);
      return;
    }
    if (
      (req.path === '/api/proxy/files/content' ||
        /^\/api\/nodes\/[^/]+\/files\/content$/.test(req.path)) &&
      req.method === 'PUT'
    ) {
      fileContentJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  const hasPrebuiltJar = fsSync.existsSync(PREBUILT_BRIDGE_JAR_PATH);
  const hasPrebuiltNodeJar = fsSync.existsSync(PREBUILT_NODE_BRIDGE_JAR_PATH);
  const hasPrebuiltLauncherJar = fsSync.existsSync(PREBUILT_LAUNCHER_JAR_PATH);
  const appVersion = readAppVersionFromPackageJson(
    path.resolve(process.cwd(), 'package.json'),
    '0.1'
  );
  const latestBridgePluginVersion = appVersion;
  const latestNodeBridgeVersion = appVersion;

  const [initialPlugins, initialConfig, initialNodePlugins] = await Promise.all([
    getInstalledPlugins(),
    loadAppConfig(),
    getAllNodePluginManifests(),
  ]);

  let persistedConfig: PersistedAppConfig | null = initialConfig;
  let broadcast: (message: WsServerMessage) => void = () => undefined;

  const bridgeManager = new VelocityBridgeManager();
  const nodeBridgeManager = new BackendNodeBridgeManager();
  const statsDb = new StatsDatabase();
  statsDb.init();

  const engine = new VelocityTelemetryEngine(
    initialPlugins,
    persistedConfig,
    initialNodePlugins
  );
  engine.setAppVersion(appVersion);

  const getStorageConfig = () =>
    normalizeTelemetryStorage(persistedConfig?.telemetryStorage ?? DEFAULT_TELEMETRY_STORAGE);

  const getLogStorageConfig = () =>
    normalizeLogStorage(persistedConfig?.logStorage ?? DEFAULT_LOG_STORAGE);

  const pruneStatsIfEnabled = () => {
    const cfg = getStorageConfig();
    if (!cfg.sqliteEnabled) return;
    try {
      const cutoff = Date.now() - cfg.retentionHours * 3_600_000;
      statsDb.pruneOlderThan(cutoff);
    } catch (err) {
      console.error('SQLite stats prune error:', err);
    }
  };

  const MAX_LIVE_MEMORY_POINTS = 120;
  const liveMemoryBuffers = new Map<string, MemoryPoint[]>();

  const recordMemorySamplePoint = (
    serverId: string,
    serverType: 'proxy' | 'minecraft',
    memory: ServerMemorySnapshot | null | undefined
  ) => {
    if (!memory || !Number.isFinite(memory.maxMb) || memory.maxMb <= 0) return;
    const point: MemoryPoint = {
      timestamp: memory.timestamp,
      usedMb: memory.usedMb,
      allocatedMb: memory.allocatedMb,
      maxMb: memory.maxMb,
    };
    const buf = liveMemoryBuffers.get(serverId) ?? [];
    buf.push(point);
    if (buf.length > MAX_LIVE_MEMORY_POINTS) {
      buf.splice(0, buf.length - MAX_LIVE_MEMORY_POINTS);
    }
    liveMemoryBuffers.set(serverId, buf);

    if (getStorageConfig().sqliteEnabled) {
      try {
        statsDb.recordMemorySample({
          serverId,
          serverType,
          usedMb: memory.usedMb,
          allocatedMb: memory.allocatedMb,
          maxMb: memory.maxMb,
          timestamp: memory.timestamp,
        });
      } catch (err) {
        console.error('SQLite memory sample write error:', err);
      }
    }
  };

  let pendingLogInserts: ConsoleLogRecordInput[] = [];
  let logFlushTimer: NodeJS.Timeout | null = null;
  let logBytesSinceLastPrune = 0;

  const pruneLogsIfEnabled = () => {
    const cfg = getLogStorageConfig();
    if (!cfg.enabled) return;
    try {
      statsDb.pruneLogs(cfg);
      logBytesSinceLastPrune = 0;
    } catch (err) {
      console.error('SQLite log prune error:', err);
    }
  };

  const flushPendingLogs = () => {
    if (logFlushTimer) {
      clearTimeout(logFlushTimer);
      logFlushTimer = null;
    }
    if (pendingLogInserts.length === 0) return;
    const batch = pendingLogInserts;
    pendingLogInserts = [];
    if (!getLogStorageConfig().enabled) return;
    try {
      const insertedBytes = statsDb.recordConsoleLogBatch(batch);
      logBytesSinceLastPrune += insertedBytes;
      // Trigger early pruning when busy consoles push > 512 KB since last check
      if (logBytesSinceLastPrune >= 512 * 1024) {
        pruneLogsIfEnabled();
      }
    } catch (err) {
      console.error('SQLite log batch record error:', err);
    }
  };

  const enqueueLogForPersistence = (entry: ConsoleLogRecordInput) => {
    if (!persistedConfig || !getLogStorageConfig().enabled) return;
    pendingLogInserts.push(entry);
    if (pendingLogInserts.length >= 100) {
      flushPendingLogs();
      return;
    }
    if (!logFlushTimer) {
      logFlushTimer = setTimeout(() => {
        logFlushTimer = null;
        flushPendingLogs();
      }, 150);
      logFlushTimer.unref?.();
    }
  };

  if (persistedConfig && getStorageConfig().sqliteEnabled) {
    try {
      pruneStatsIfEnabled();
      const recentProxy = statsDb.getRecentProxyHistory(
        60,
        getStorageConfig().retentionHours * 3_600_000
      );
      if (recentProxy.length > 0) {
        engine.hydrateLatencyHistory(recentProxy);
      }
    } catch (err) {
      console.error('Failed to hydrate latency history from SQLite:', err);
    }
  }

  if (persistedConfig && getLogStorageConfig().enabled) {
    try {
      pruneLogsIfEnabled();
      const recentProxyLogs = statsDb.getRecentLogs('__proxy__', 250);
      if (recentProxyLogs.length > 0) {
        engine.hydrateLogs(recentProxyLogs);
      }
      for (const b of persistedConfig.backends) {
        const recentNodeLogs = statsDb.getRecentLogs(b.id, 250);
        if (recentNodeLogs.length > 0) {
          engine.hydrateNodeLogs(b.id, recentNodeLogs);
        }
      }
    } catch (err) {
      console.error('Failed to hydrate console logs from SQLite:', err);
    }
  }

  const notificationService = new NotificationService({
    getPushConfig: () => persistedConfig?.pushAlerts ?? DEFAULT_PUSH_ALERTS_CONFIG,
    getWebhookConfig: () => persistedConfig?.webhookAlerts ?? DEFAULT_WEBHOOK_ALERTS_CONFIG,
    statsDb,
    onConfigUpdated: (nextConfig) => {
      persistedConfig = nextConfig;
    },
  });

  const emailAlertService = new EmailAlertService({
    getConfig: () => persistedConfig?.emailAlerts ?? DEFAULT_EMAIL_ALERT_CONFIG,
    statsDb,
    resolveTargetLabel: (targetId) => {
      if (targetId === '__proxy__') return engine.getProxyName() || 'Velocity Proxy';
      const backend = engine.getBackendById(targetId);
      return backend ? backend.name : targetId;
    },
    onAlert: (payload) => notificationService.enqueueAlert(payload),
    hasExternalChannel: (category) => notificationService.hasAnyChannelForCategory(category),
  });

  const handleEngineLog = (entry: ConsoleLogRecordInput) => {
    enqueueLogForPersistence(entry);
    emailAlertService.observeConsoleLog(entry);
  };

  engine.setLogPersistenceListener(handleEngineLog);

  const buildCurrentBridgeStatus = (req?: express.Request) =>
    bridgeManager.getStatusSnapshot({
      bridgeUrl: resolveBridgeUrl(req),
      tokenMasked: maskBridgeToken(persistedConfig?.bridge?.token),
      hasPrebuiltJar,
      latestPluginVersion: latestBridgePluginVersion,
    });

  const syncAllNodeBridgeStatuses = () => {
    if (!persistedConfig) return;
    for (const b of persistedConfig.backends) {
      const status = nodeBridgeManager.getStatusSnapshot(
        b.id,
        maskBridgeToken(b.bridgeToken),
        latestNodeBridgeVersion
      );
      engine.setNodeBridgeStatus(b.id, status);
    }
  };

  const orchestratorsByHost = new Map<string, { fingerprint: string; instance: DockerOrchestrator }>();

  const getHostsConfigList = (): PersistedContainerHostConfig[] => {
    return normalizeHosts(persistedConfig?.hosts);
  };

  const getHostConfig = (hostId?: string | null): PersistedContainerHostConfig => {
    const clean = (hostId || 'local').trim().toLowerCase() || 'local';
    const list = getHostsConfigList();
    return list.find((h) => h.id === clean) ?? list.find((h) => h.id === 'local') ?? getDefaultLocalHost();
  };

  const hostFingerprint = (cfg: PersistedContainerHostConfig): string => {
    return crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          endpoint: cfg.endpoint,
          networkName: cfg.networkName,
          tlsCa: cfg.tlsCa || '',
          tlsCert: cfg.tlsCert || '',
          tlsKey: cfg.tlsKey || '',
          tlsInsecureSkipVerify: Boolean(cfg.tlsInsecureSkipVerify),
        })
      )
      .digest('hex');
  };

  const getOrchestrator = (hostId?: string | null): DockerOrchestrator => {
    const cfg = getHostConfig(hostId);
    const fp = hostFingerprint(cfg);
    const existing = orchestratorsByHost.get(cfg.id);
    if (existing && existing.fingerprint === fp) {
      return existing.instance;
    }
    const instance = new DockerOrchestrator({
      endpoint: cfg.endpoint,
      networkName: cfg.networkName,
      tlsCa: cfg.tlsCa,
      tlsCert: cfg.tlsCert,
      tlsKey: cfg.tlsKey,
      rejectUnauthorized: !cfg.tlsInsecureSkipVerify,
    });
    orchestratorsByHost.set(cfg.id, { fingerprint: fp, instance });
    return instance;
  };

  const toPublicHost = (cfg: PersistedContainerHostConfig): ContainerHost => {
    const backends = engine.getState().backends;
    const serverCount = backends.filter((b) => (b.container?.hostId || 'local') === cfg.id).length;
    return {
      id: cfg.id,
      name: cfg.name,
      isLocal: cfg.isLocal,
      connectionType: cfg.connectionType,
      endpoint: cfg.endpoint,
      advertiseHost: cfg.advertiseHost,
      networkName: cfg.networkName,
      portRangeStart: cfg.portRangeStart,
      portRangeEnd: cfg.portRangeEnd,
      craftmatrixUrl: cfg.craftmatrixUrl,
      hasTlsCa: Boolean(cfg.tlsCa && cfg.tlsCa.trim()),
      hasTlsCert: Boolean(cfg.tlsCert && cfg.tlsCert.trim()),
      hasTlsKey: Boolean(cfg.tlsKey && cfg.tlsKey.trim()),
      ...(cfg.tlsInsecureSkipVerify ? { tlsInsecureSkipVerify: true } : {}),
      status: getOrchestrator(cfg.id).getLastStatus(),
      serverCount,
      createdAt: cfg.createdAt,
      updatedAt: cfg.updatedAt,
    };
  };

  const getPublicHostsSnapshot = (): ContainerHost[] => {
    return getHostsConfigList().map((cfg) => toPublicHost(cfg));
  };

  const validateCraftmatrixCallbackUrl = (raw: string): string => {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error('CraftMatrix callback URL must be a valid http:// or https:// URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('CraftMatrix callback URL must start with http:// or https://');
    }
    if (url.username || url.password) {
      throw new Error('Do not embed credentials in the CraftMatrix callback URL');
    }
    if (isLinkLocalOrMetadataHost(url.hostname)) {
      throw new Error('Link-local and cloud metadata addresses are not allowed for callback URLs');
    }
    return trimmed;
  };

  const allocateHostPort = (hostCfg: PersistedContainerHostConfig, requestedPort?: number | null): number => {
    const usedPorts = new Set<number>();
    for (const b of engine.getState().backends) {
      const bHostId = b.container?.hostId || 'local';
      if (bHostId !== hostCfg.id) continue;
      if (typeof b.container?.hostPort === 'number') usedPorts.add(b.container.hostPort);
      if (b.port && b.port !== 25565) usedPorts.add(b.port);
    }
    if (requestedPort !== undefined && requestedPort !== null) {
      const p = Number(requestedPort);
      if (!Number.isInteger(p) || p < 1024 || p > 65535) {
        throw new Error('Host port must be an integer between 1024 and 65535');
      }
      if (usedPorts.has(p)) {
        throw new Error(`Port ${p} is already assigned to another server on ${hostCfg.name}`);
      }
      return p;
    }
    for (let p = hostCfg.portRangeStart; p <= hostCfg.portRangeEnd; p++) {
      if (!usedPorts.has(p)) return p;
    }
    throw new Error(
      `No free ports left in range ${hostCfg.portRangeStart}–${hostCfg.portRangeEnd} on ${hostCfg.name}. Expand the port range in Hosts.`
    );
  };

  const buildCoreStackInfo = (): CoreStackInfo => {
    const cs = persistedConfig?.coreStack;
    const coreHostId = cs?.hostId || 'local';
    const coreHostCfg = getHostConfig(coreHostId);
    const lobby = persistedConfig?.backends.find((b) => b.role === 'lobby' || b.id === (cs?.lobbyId || 'lobby'));
    return {
      initialized: Boolean(cs?.initialized),
      initializedAt: cs?.initializedAt ?? null,
      networkName: cs?.networkName || coreHostCfg.networkName || DEFAULT_NETWORK_NAME,
      proxyImage: cs?.proxyImage || DEFAULT_PROXY_IMAGE,
      serverImage: cs?.serverImage || DEFAULT_SERVER_IMAGE,
      publicPort: cs?.publicPort || DEFAULT_PUBLIC_PORT,
      lobbyId: cs?.lobbyId || 'lobby',
      lobbyName: lobby?.name || 'lobby',
      lobbyContainerState: lobby?.container?.state || (cs?.initialized ? 'stopped' : 'unavailable'),
      proxyContainerName: cs?.proxyContainerName || 'cm-velocity',
      proxyContainerState: cs?.initialized ? 'stopped' : 'unavailable',
      proxyContainerId: cs?.proxyContainerId ?? null,
      proxyVolumeName: cs?.proxyVolumeName || 'cm_vol_velocity',
      proxyMemoryMb: cs?.proxyMemoryMb || 1024,
      forwardingSecretMasked: cs?.forwardingSecret ? maskBridgeToken(cs.forwardingSecret) : 'Not initialized',
      hostId: coreHostCfg.id,
      hostName: coreHostCfg.name,
    };
  };

  let cachedProxyContainerState = buildCoreStackInfo().proxyContainerState;

  const getCurrentCoreStackInfo = (): CoreStackInfo => {
    const base = buildCoreStackInfo();
    const lobby = engine.getBackendById(base.lobbyId);
    return {
      ...base,
      proxyContainerState: cachedProxyContainerState,
      lobbyContainerState: lobby?.container?.state ?? base.lobbyContainerState,
    };
  };

  const buildPortalApiStatus = (): PortalApiStatus => {
    const pa = persistedConfig?.portalApi;
    return {
      enabled: pa?.enabled ?? true,
      hasKey: Boolean(pa?.apiKey),
      keyMasked: pa?.apiKey ? maskBridgeToken(pa.apiKey) : 'Not configured',
      endpointPath: '/api/portals',
    };
  };

  const resolveInternalWsUrl = (wsPath: string, hostCfg?: PersistedContainerHostConfig): string => {
    const hostOverride = (hostCfg?.craftmatrixUrl || '').trim().replace(/\/+$/, '');
    const envOverride = (process.env.CRAFTMATRIX_INTERNAL_URL || '').trim().replace(/\/+$/, '');
    const chosen = hostOverride || envOverride;
    if (chosen) {
      const wsBase = chosen
        .replace(/^https:\/\//i, 'wss://')
        .replace(/^http:\/\//i, 'ws://');
      return `${wsBase}${wsPath}`;
    }
    return `ws://craftmatrix:${PORT}${wsPath}`;
  };

  const readPrebuiltJarSafe = async (jarPath: string): Promise<Buffer | null> => {
    try {
      return await fs.readFile(jarPath);
    } catch {
      return null;
    }
  };

  const emitProvisionProgress = (
    operationId: string,
    target: string,
    step: string,
    status: ProvisionProgressEvent['status'],
    message: string
  ) => {
    broadcast({
      type: 'provision:progress',
      payload: {
        operationId,
        target,
        step,
        status,
        message,
        timestamp: Date.now(),
      },
    });
  };

  const syncVelocityTomlServer = async (serverName: string, address: string): Promise<boolean> => {
    if (!bridgeManager.isConnected()) return false;
    try {
      const readRes = await bridgeManager.callRpc('config.read', {}, 12_000);
      if (!readRes.ok || !readRes.data || typeof readRes.data.content !== 'string') {
        return false;
      }
      const nextToml = upsertServerInVelocityToml(readRes.data.content, serverName, address, true);
      const writeRes = await bridgeManager.callRpc('config.write', { content: nextToml }, 15_000);
      return Boolean(writeRes.ok);
    } catch {
      return false;
    }
  };

  const removeVelocityTomlServer = async (serverName: string): Promise<boolean> => {
    if (!bridgeManager.isConnected() || serverName === 'lobby') return false;
    try {
      const readRes = await bridgeManager.callRpc('config.read', {}, 12_000);
      if (!readRes.ok || !readRes.data || typeof readRes.data.content !== 'string') {
        return false;
      }
      const nextToml = removeServerFromVelocityToml(readRes.data.content, serverName);
      const writeRes = await bridgeManager.callRpc('config.write', { content: nextToml }, 15_000);
      return Boolean(writeRes.ok);
    } catch {
      return false;
    }
  };

  const refreshRuntimeAndContainerStates = async (broadcastUpdates = true) => {
    const hosts = getHostsConfigList();
    const coreHostId = persistedConfig?.coreStack?.hostId || 'local';
    const statesByHost = new Map<string, Map<string, ContainerLifecycleState>>();
    const runtimeByHost = new Map<string, Awaited<ReturnType<DockerOrchestrator['probeRuntime']>>>();

    await Promise.all(
      hosts.map(async (h) => {
        const orch = getOrchestrator(h.id);
        const rt = await orch.probeRuntime();
        runtimeByHost.set(h.id, rt);
        if (rt.available) {
          const stMap = await orch.listManagedContainerStates();
          statesByHost.set(h.id, stMap);
        }
      })
    );

    const primaryRuntime =
      runtimeByHost.get(coreHostId) ??
      runtimeByHost.get('local') ??
      getOrchestrator('local').getLastStatus();

    const msgs: WsServerMessage[] = [
      engine.setRuntimeStatus(primaryRuntime),
      engine.setHosts(getPublicHostsSnapshot()),
    ];

    const coreStates = statesByHost.get(coreHostId);
    if (primaryRuntime.available && coreStates) {
      cachedProxyContainerState =
        coreStates.get('velocity') ?? (persistedConfig?.coreStack?.initialized ? 'stopped' : 'unavailable');
    } else if (persistedConfig?.coreStack?.initialized) {
      cachedProxyContainerState = 'unavailable';
    }

    for (const b of engine.getState().backends) {
      if (!b.container) continue;
      const bHostId = b.container.hostId || 'local';
      const hostRt = runtimeByHost.get(bHostId);
      if (hostRt?.available) {
        const hostStates = statesByHost.get(bHostId);
        const st = hostStates?.get(b.id) ?? 'stopped';
        msgs.push(...engine.updateBackendContainerState(b.id, st));
      } else {
        msgs.push(...engine.updateBackendContainerState(b.id, 'unavailable'));
      }
    }

    msgs.push(engine.setCoreStackInfo(getCurrentCoreStackInfo()));
    msgs.push(engine.setPortalApiInfo(buildPortalApiStatus()));
    if (broadcastUpdates) {
      broadcastAll(msgs);
    }
    return primaryRuntime;
  };

  engine.setBridgeStatus(buildCurrentBridgeStatus());
  engine.setNodeBridgeMeta(resolveNodeBridgeUrl(), hasPrebuiltNodeJar, latestNodeBridgeVersion);
  engine.setHosts(getPublicHostsSnapshot());
  engine.setCoreStackInfo(getCurrentCoreStackInfo());
  engine.setPortalApiInfo(buildPortalApiStatus());
  syncAllNodeBridgeStatuses();
  void refreshRuntimeAndContainerStates(false);

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wssBridge = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 * 1024 });
  const wssNodeBridge = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    const reqPath = (request.url || '').split('?')[0];
    if (reqPath === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqPath === '/bridge') {
      wssBridge.handleUpgrade(request, socket, head, (ws) => {
        wssBridge.emit('connection', ws, request);
      });
    } else if (reqPath === '/node-bridge') {
      wssNodeBridge.handleUpgrade(request, socket, head, (ws) => {
        wssNodeBridge.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  interface HeartbeatSocket extends WebSocket {
    isAlive?: boolean;
    authenticated?: boolean;
    authTimer?: NodeJS.Timeout | null;
  }

  broadcast = (message: WsServerMessage): void => {
    let raw: string | null = null;
    for (const client of wss.clients) {
      const sock = client as HeartbeatSocket;
      if (sock.authenticated && sock.readyState === WebSocket.OPEN) {
        if (raw === null) raw = JSON.stringify(message);
        sock.send(raw);
      }
    }
  };

  function broadcastAll(messages: WsServerMessage[]): void {
    for (const message of messages) {
      broadcast(message);
    }
  }

  let bridgeRestartedSinceLastSnapshot = false;
  let lastBridgeConnectedAt: number | null = null;
  let reconcilingBridgePlugins = false;
  const reconciledMismatchKeys = new Set<string>();

  function collectSupersededPluginFiles(
    plugin: InstalledPlugin,
    prevPlugin: InstalledPlugin | undefined,
    remotePlugins: BridgeRemotePlugin[]
  ): string[] {
    const currentLower = plugin.fileName.toLowerCase();
    const seenLower = new Set<string>([currentLower]);
    const candidates: string[] = [];

    const addCandidate = (raw?: string | null) => {
      if (!raw) return;
      const base = path.basename(raw.trim()).replace(/\.disabled$/i, '');
      const lower = base.toLowerCase();
      if (!base || !lower.endsWith('.jar') || seenLower.has(lower)) return;
      if (lower.includes('craftmatrix-proxy')) return;
      seenLower.add(lower);
      candidates.push(base);
    };

    if (prevPlugin) {
      addCandidate(prevPlugin.fileName);
    }
    const matchedNew = findMatchingRemotePlugin(plugin, remotePlugins);
    if (matchedNew?.fileName) {
      addCandidate(matchedNew.fileName);
    }
    if (prevPlugin) {
      const matchedPrev = findMatchingRemotePlugin(prevPlugin, remotePlugins);
      if (matchedPrev?.fileName) {
        addCandidate(matchedPrev.fileName);
      }
    }
    return candidates;
  }

  async function removeRemotePluginFiles(fileNames: string[]): Promise<{
    removed: string[];
    disabled: string[];
    failed: Array<{ fileName: string; reason: string }>;
  }> {
    const removed: string[] = [];
    const disabled: string[] = [];
    const failed: Array<{ fileName: string; reason: string }> = [];

    for (const fileName of fileNames) {
      try {
        const res = await bridgeManager.callRpc('plugin.uninstall', { fileName });
        if (res.ok) {
          removed.push(fileName);
          continue;
        }
        throw new Error(res.message || 'Uninstall RPC returned failure');
      } catch (uninstallErr) {
        // Fallback: rename to .jar.disabled if deletion fails (e.g. locked file)
        try {
          const toggleRes = await bridgeManager.callRpc('plugin.toggle', {
            fileName,
            enabled: false,
          });
          if (toggleRes.ok) {
            disabled.push(fileName);
            continue;
          }
          throw new Error(toggleRes.message || 'Toggle fallback failed');
        } catch {
          const reason =
            uninstallErr instanceof Error ? uninstallErr.message : 'Unable to remove old JAR';
          failed.push({ fileName, reason });
          const warnEvt = engine.addEvent(
            'plugin',
            'warning',
            `Could not remove superseded plugin file ${fileName} on Velocity (${reason}). Delete or disable it in your proxy plugins/ folder before restarting.`
          );
          broadcast({ type: 'event:new', payload: warnEvt });
          const latestLog = engine.getLatestLog();
          if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
        }
      }
    }

    return { removed, disabled, failed };
  }

  async function reconcileStagedPluginsWithBridge(
    remotePlugins: BridgeRemotePlugin[],
    options?: { force?: boolean }
  ): Promise<void> {
    if (!bridgeManager.isConnected() || reconcilingBridgePlugins) return;
    reconcilingBridgePlugins = true;
    try {
      const stagedPlugins = engine.getState().plugins;
      let updatedManifestList: InstalledPlugin[] | null = null;

      for (const plugin of stagedPlugins) {
        const matched = findMatchingRemotePlugin(plugin, remotePlugins);

        if (!plugin.enabled) {
          if (matched?.fileName) {
            const key = `disable:${plugin.slug}:${matched.fileName}`;
            if (options?.force || !reconciledMismatchKeys.has(key)) {
              reconciledMismatchKeys.add(key);
              await bridgeManager
                .callRpc('plugin.toggle', { fileName: matched.fileName, enabled: false })
                .catch(() => undefined);
            }
          } else if (plugin.pendingAction === 'disable') {
            updatedManifestList = await setPluginPendingAction(plugin.slug, null, null).catch(
              () => updatedManifestList
            );
          }
          continue;
        }

        const exactFileMatch = hasExactRemoteFileMatch(plugin, matched);
        const remoteFileDiffers = Boolean(
          matched?.fileName && !exactFileMatch
        );
        const unexpectedVersionMismatch = Boolean(
          matched &&
            !exactFileMatch &&
            !plugin.pendingAction &&
            matched.version &&
            !pluginVersionsMatch(plugin.installedVersion, matched.version)
        );
        const missingFromProxy = !matched;

        // If the exact staged JAR is already loaded (or version matches), clear any lingering pending flag
        if (!remoteFileDiffers && !unexpectedVersionMismatch && !missingFromProxy) {
          if (plugin.pendingAction) {
            updatedManifestList = await setPluginPendingAction(plugin.slug, null, null).catch(
              () => updatedManifestList
            );
          }
          continue;
        }

        const key = `sync:${plugin.slug}:${plugin.installedVersion}:${plugin.fileName}:${matched?.fileName || 'none'}:${matched?.version || 'none'}`;
        if (!options?.force && reconciledMismatchKeys.has(key)) {
          continue;
        }
        reconciledMismatchKeys.add(key);

        const binary = await readPluginBinaryForBridge(plugin).catch(() => null);
        if (binary) {
          const installRes = await bridgeManager
            .callRpc('plugin.install', binary, 60_000)
            .catch(() => ({ ok: false }));
          if (installRes.ok) {
            if (!plugin.pendingAction) {
              updatedManifestList = await setPluginPendingAction(
                plugin.slug,
                matched ? 'update' : 'install',
                matched?.version && matched.version !== 'unknown' ? matched.version : null
              ).catch(() => updatedManifestList);
            }
          }
        }

        if (remoteFileDiffers && matched?.fileName) {
          const cleanup = await removeRemotePluginFiles([matched.fileName]);
          if (cleanup.removed.length > 0 || cleanup.disabled.length > 0) {
            const evt = engine.addEvent(
              'plugin',
              'info',
              `Cleaned up superseded ${plugin.name} JAR (${matched.fileName}) so Velocity loads ${plugin.fileName} on restart`
            );
            broadcast({ type: 'event:new', payload: evt });
            const latestLog = engine.getLatestLog();
            if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
          }
        }
      }

      if (updatedManifestList) {
        const delta = engine.setPlugins(updatedManifestList);
        if (delta) {
          broadcast({ type: 'plugins:delta', payload: delta });
        }
      }
    } finally {
      reconcilingBridgePlugins = false;
    }
  }

  bridgeManager.attachWebSocketServer(wssBridge, {
    getExpectedToken: () =>
      engine.isProxyConfigured() ? persistedConfig?.bridge?.token ?? null : null,
    getProxyName: () => engine.getProxyName(),
    onConnectionChanged: () => {
      const bridgeStatus = buildCurrentBridgeStatus();
      if (!bridgeStatus.connected) {
        bridgeRestartedSinceLastSnapshot = true;
        reconciledMismatchKeys.clear();
      }
      const { messages } = engine.setBridgeStatus(bridgeStatus);
      broadcastAll(messages);
      const proxyLabel = engine.getProxyName() || 'Velocity Proxy';
      emailAlertService.observeBridgeStatus(
        '__proxy__',
        proxyLabel,
        bridgeStatus.connected,
        bridgeStatus.connected
          ? `craftmatrix-proxy v${bridgeStatus.pluginVersion || 'unknown'} connected`
          : 'craftmatrix-proxy disconnected'
      );
      if (bridgeStatus.connected) {
        void (async () => {
          const allBackends = engine.getState().backends;
          for (const b of allBackends) {
            if (!b.container) continue;
            try {
              const regRes = await bridgeManager.callRpc('server.register', {
                name: b.name,
                host: b.host,
                port: b.port,
              });
              if (regRes.ok) {
                broadcastAll(
                  engine.updateBackendContainerState(b.id, b.container.state, {
                    velocityRegistered: true,
                  })
                );
              }
            } catch {
              // Bridge may disconnect mid-sync; next reconnect retries
            }
          }
        })();
      }
      if (bridgeStatus.connected && bridgeStatus.updateAvailable && bridgeStatus.latestPluginVersion) {
        emailAlertService.notifyUpdateAvailable({
          dedupeKey: 'bridge:velocity',
          targetId: '__proxy__',
          itemName: 'craftmatrix-proxy',
          currentVersion: bridgeStatus.pluginVersion || 'Unknown',
          latestVersion: bridgeStatus.latestPluginVersion,
          scopeLabel: proxyLabel,
        });
      }
    },
    onSnapshot: (snapshot) => {
      const prevVersion = engine.getCurrentVersion();
      if (snapshot.memory && 'usedMb' in snapshot.memory && typeof snapshot.memory.usedMb === 'number') {
        recordMemorySamplePoint('__proxy__', 'proxy', snapshot.memory as ServerMemorySnapshot);
      }
      const { messages, backendsChanged } = engine.applyBridgeSnapshot(snapshot);
      broadcastAll(messages);
      emailAlertService.observeBridgePlayers(
        engine.getState().players,
        engine.getProxyName() || 'Velocity Proxy'
      );
      const currentBridgeConnectedAt = buildCurrentBridgeStatus().connectedAt;
      const isNewBridgeSession =
        currentBridgeConnectedAt !== null &&
        lastBridgeConnectedAt !== null &&
        currentBridgeConnectedAt !== lastBridgeConnectedAt;
      if (currentBridgeConnectedAt !== null) {
        lastBridgeConnectedAt = currentBridgeConnectedAt;
      }

      if (bridgeRestartedSinceLastSnapshot || isNewBridgeSession) {
        bridgeRestartedSinceLastSnapshot = false;
        reconciledMismatchKeys.clear();
        const clearedRemovals = engine.clearPendingPluginRemovals();
        if (clearedRemovals.changed) {
          broadcast({
            type: 'pendingPluginRemovals:updated',
            payload: clearedRemovals.removals,
          });
        }
        void clearAllPendingPluginActions()
          .then(({ changed, plugins }) => {
            if (changed) {
              const delta = engine.setPlugins(plugins);
              if (delta) {
                broadcast({ type: 'plugins:delta', payload: delta });
              }
            }
          })
          .catch(() => undefined)
          .finally(() => {
            void reconcileStagedPluginsWithBridge(snapshot.plugins || []).catch(() => undefined);
          });
      } else {
        void reconcileStagedPluginsWithBridge(snapshot.plugins || []).catch(() => undefined);
      }
      const nextVersion = engine.getCurrentVersion();
      if (nextVersion && nextVersion !== prevVersion) {
        checkVelocityVersion(nextVersion)
          .then((velStatus) => {
            engine.setVelocityUpdate(velStatus);
            broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
          })
          .catch(() => undefined);
      }
      if (backendsChanged && persistedConfig) {
        void updatePersistedProxyAndBackends({
          backends: engine.getPersistedSnapshot().backends,
        }).then((updated) => {
          if (updated) {
            persistedConfig = updated;
            syncAllNodeBridgeStatuses();
            broadcast({ type: 'state:init', payload: engine.getState() });
          }
        });
      }
    },
    onPlayersUpdate: (payload) => {
      const messages = engine.applyBridgePlayers(payload);
      broadcastAll(messages);
      emailAlertService.observeBridgePlayers(
        engine.getState().players,
        engine.getProxyName() || 'Velocity Proxy'
      );
    },
    onLog: (log) => {
      const entry = engine.addLog(
        log.level || 'INFO',
        String(log.source || 'Velocity').slice(0, 32),
        String(log.message || '').slice(0, 2000),
        typeof log.timestamp === 'number' ? log.timestamp : undefined
      );
      broadcast({ type: 'log:new', payload: entry });
    },
  });

  const nodeRestartedSinceLastCheck = new Set<string>();
  const lastNodeConnectedAt = new Map<string, number>();
  const reconcilingNodePlugins = new Set<string>();
  const reconciledNodeMismatchKeys = new Map<string, Set<string>>();

  async function removeRemoteNodePluginFiles(
    nodeId: string,
    nodeName: string,
    fileNames: string[]
  ): Promise<{
    removed: string[];
    disabled: string[];
    failed: Array<{ fileName: string; reason: string }>;
  }> {
    const removed: string[] = [];
    const disabled: string[] = [];
    const failed: Array<{ fileName: string; reason: string }> = [];

    for (const fileName of fileNames) {
      try {
        const res = await nodeBridgeManager.callRpc(nodeId, 'plugin.uninstall', { fileName });
        if (res.ok) {
          removed.push(fileName);
          continue;
        }
        throw new Error(res.message || 'Uninstall RPC returned failure');
      } catch (uninstallErr) {
        try {
          const toggleRes = await nodeBridgeManager.callRpc(nodeId, 'plugin.toggle', {
            fileName,
            enabled: false,
          });
          if (toggleRes.ok) {
            disabled.push(fileName);
            continue;
          }
          throw new Error(toggleRes.message || 'Toggle fallback failed');
        } catch {
          const reason =
            uninstallErr instanceof Error ? uninstallErr.message : 'Unable to remove old JAR';
          failed.push({ fileName, reason });
          if (!reason.includes('Unsupported node bridge action')) {
            const warnEvt = engine.addEvent(
              'plugin',
              'warning',
              `Could not remove superseded plugin file ${fileName} on ${nodeName} (${reason}). Delete or disable it in plugins/ before restarting.`
            );
            broadcast({ type: 'event:new', payload: warnEvt });
            const latestLog = engine.getLatestLog();
            if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
          }
        }
      }
    }

    return { removed, disabled, failed };
  }

  async function reconcileStagedNodePluginsWithBridge(
    nodeId: string,
    remotePlugins: BridgeRemotePlugin[],
    options?: { force?: boolean }
  ): Promise<void> {
    if (!nodeBridgeManager.isConnected(nodeId) || reconcilingNodePlugins.has(nodeId)) return;
    const backend = engine.getBackendById(nodeId);
    if (!backend) return;

    reconcilingNodePlugins.add(nodeId);
    try {
      const stagedPlugins = engine.getNodePlugins(nodeId);
      if (stagedPlugins.length === 0) return;

      let mismatchSet = reconciledNodeMismatchKeys.get(nodeId);
      if (!mismatchSet) {
        mismatchSet = new Set<string>();
        reconciledNodeMismatchKeys.set(nodeId, mismatchSet);
      }

      let updatedManifestList: InstalledPlugin[] | null = null;
      const scope = { nodeId };

      for (const plugin of stagedPlugins) {
        const matched = findMatchingRemotePlugin(plugin, remotePlugins);

        if (!plugin.enabled) {
          if (matched?.fileName) {
            const key = `disable:${plugin.slug}:${matched.fileName}`;
            if (options?.force || !mismatchSet.has(key)) {
              mismatchSet.add(key);
              await nodeBridgeManager
                .callRpc(nodeId, 'plugin.toggle', { fileName: matched.fileName, enabled: false })
                .catch(() => undefined);
            }
          } else if (plugin.pendingAction === 'disable') {
            updatedManifestList = await setPluginPendingAction(
              plugin.slug,
              null,
              null,
              scope
            ).catch(() => updatedManifestList);
          }
          continue;
        }

        const exactFileMatch = hasExactRemoteFileMatch(plugin, matched);
        const remoteFileDiffers = Boolean(
          matched?.fileName && !exactFileMatch
        );
        const unexpectedVersionMismatch = Boolean(
          matched &&
            !exactFileMatch &&
            !plugin.pendingAction &&
            matched.version &&
            !pluginVersionsMatch(plugin.installedVersion, matched.version)
        );
        const missingFromServer = !matched;

        if (!remoteFileDiffers && !unexpectedVersionMismatch && !missingFromServer) {
          if (plugin.pendingAction) {
            updatedManifestList = await setPluginPendingAction(
              plugin.slug,
              null,
              null,
              scope
            ).catch(() => updatedManifestList);
          }
          continue;
        }

        const key = `sync:${plugin.slug}:${plugin.installedVersion}:${plugin.fileName}:${matched?.fileName || 'none'}:${matched?.version || 'none'}`;
        if (!options?.force && mismatchSet.has(key)) {
          continue;
        }
        mismatchSet.add(key);

        const binary = await readPluginBinaryForBridge(plugin, scope).catch(() => null);
        if (binary) {
          const installRes = await nodeBridgeManager
            .callRpc(nodeId, 'plugin.install', binary, 60_000)
            .catch(() => ({ ok: false, message: undefined }));
          if (installRes.ok) {
            if (!plugin.pendingAction) {
              updatedManifestList = await setPluginPendingAction(
                plugin.slug,
                matched ? 'update' : 'install',
                matched?.version && matched.version !== 'unknown' ? matched.version : null,
                scope
              ).catch(() => updatedManifestList);
            }
          } else if (
            typeof installRes.message === 'string' &&
            installRes.message.includes('Unsupported node bridge action')
          ) {
            break;
          }
        }

        if (remoteFileDiffers && matched?.fileName) {
          const cleanup = await removeRemoteNodePluginFiles(nodeId, backend.name, [
            matched.fileName,
          ]);
          if (cleanup.removed.length > 0 || cleanup.disabled.length > 0) {
            const evt = engine.addEvent(
              'plugin',
              'info',
              `Cleaned up superseded ${plugin.name} JAR (${matched.fileName}) on ${backend.name} so ${plugin.fileName} loads on restart`
            );
            broadcast({ type: 'event:new', payload: evt });
            const latestLog = engine.getLatestLog();
            if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
          }
        }
      }

      if (updatedManifestList) {
        const delta = engine.setNodePlugins(nodeId, updatedManifestList);
        if (delta) {
          broadcast({ type: 'node:plugins:delta', payload: { nodeId, delta } });
        }
      }
    } finally {
      reconcilingNodePlugins.delete(nodeId);
    }
  }

  nodeBridgeManager.attachWebSocketServer(wssNodeBridge, {
    resolveNodeByToken: (candidateToken) => {
      if (!persistedConfig?.backends?.length) return null;
      for (const b of persistedConfig.backends) {
        if (b.bridgeToken && BackendNodeBridgeManager.verifyToken(candidateToken, b.bridgeToken)) {
          return { id: b.id, name: b.name };
        }
      }
      return null;
    },
    onConnectionChanged: (nodeId) => {
      const backend = persistedConfig?.backends.find((b) => b.id === nodeId);
      const status = nodeBridgeManager.getStatusSnapshot(
        nodeId,
        maskBridgeToken(backend?.bridgeToken),
        latestNodeBridgeVersion
      );
      if (!status.connected) {
        nodeRestartedSinceLastCheck.add(nodeId);
        reconciledNodeMismatchKeys.delete(nodeId);
      }
      const { messages } = engine.setNodeBridgeStatus(nodeId, status);
      broadcastAll(messages);
      emailAlertService.observeBridgeStatus(
        nodeId,
        backend?.name || nodeId,
        status.connected,
        status.connected
          ? `craftmatrix-server v${status.pluginVersion || 'unknown'} connected`
          : 'craftmatrix-server disconnected'
      );
      if (status.connected && status.updateAvailable && status.latestPluginVersion) {
        emailAlertService.notifyUpdateAvailable({
          dedupeKey: `bridge:node:${nodeId}`,
          targetId: nodeId,
          itemName: 'craftmatrix-server',
          currentVersion: status.pluginVersion || 'Unknown',
          latestVersion: status.latestPluginVersion,
          scopeLabel: backend?.name || nodeId,
        });
      }

      if (status.connected) {
        const prevConnectedAt = lastNodeConnectedAt.get(nodeId) ?? null;
        const isNewNodeSession =
          status.connectedAt !== null &&
          prevConnectedAt !== null &&
          status.connectedAt !== prevConnectedAt;
        if (status.connectedAt !== null) {
          lastNodeConnectedAt.set(nodeId, status.connectedAt);
        }
        if (nodeRestartedSinceLastCheck.has(nodeId) || isNewNodeSession) {
          nodeRestartedSinceLastCheck.delete(nodeId);
          reconciledNodeMismatchKeys.delete(nodeId);
          const clearedRemovals = engine.clearPendingNodePluginRemovals(nodeId);
          if (clearedRemovals.changed) {
            broadcast({
              type: 'node:pendingPluginRemovals:updated',
              payload: { nodeId, removals: clearedRemovals.removals },
            });
          }
          void clearAllPendingPluginActions({ nodeId })
            .then(({ changed, plugins }) => {
              if (changed) {
                const delta = engine.setNodePlugins(nodeId, plugins);
                if (delta) {
                  broadcast({ type: 'node:plugins:delta', payload: { nodeId, delta } });
                }
              }
            })
            .catch(() => undefined)
            .finally(() => {
              void reconcileStagedNodePluginsWithBridge(
                nodeId,
                status.remotePlugins ?? []
              ).catch(() => undefined);
            });
        } else {
          void reconcileStagedNodePluginsWithBridge(
            nodeId,
            status.remotePlugins ?? []
          ).catch(() => undefined);
        }
      }
    },
    onHeartbeat: (nodeId, memory) => {
      if (memory) {
        recordMemorySamplePoint(nodeId, 'minecraft', memory);
      }
      const backend = persistedConfig?.backends.find((b) => b.id === nodeId);
      const status = nodeBridgeManager.getStatusSnapshot(
        nodeId,
        maskBridgeToken(backend?.bridgeToken),
        latestNodeBridgeVersion
      );
      const { messages } = engine.setNodeBridgeStatus(nodeId, status);
      broadcastAll(messages);
      if (status.connected) {
        void reconcileStagedNodePluginsWithBridge(
          nodeId,
          status.remotePlugins ?? []
        ).catch(() => undefined);
      }
    },
    onPlayersUpdate: (nodeId, players) => {
      const messages = engine.applyNodeBridgePlayers(nodeId, players);
      broadcastAll(messages);
      if (!bridgeManager.isConnected()) {
        const backend = persistedConfig?.backends.find((b) => b.id === nodeId);
        emailAlertService.observeBridgePlayers(
          engine.getState().players,
          backend?.name || 'Minecraft Server'
        );
      }
    },
    onLog: (nodeId, log) => {
      const entry = engine.addNodeLog(
        nodeId,
        log.level,
        log.source,
        log.message,
        log.timestamp
      );
      broadcast({ type: 'node:log:new', payload: { nodeId, entry } });
    },
  });

  const hasAuthenticatedClients = (excluding?: WebSocket): boolean => {
    for (const client of wss.clients) {
      const sock = client as HeartbeatSocket;
      if (
        sock !== excluding &&
        sock.authenticated &&
        (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING)
      ) {
        return true;
      }
    }
    return false;
  };

  // Rate-limited recursive scheduler collecting real TCP SLP telemetry, SQLite history,
  // and alert checks continuously in the background (even with no dashboard tabs open)
  // unless explicitly paused by an operator.
  let lastPruneAt = Date.now();
  const telemetryScheduler = new RateLimitedTelemetryScheduler({
    intervalMs: engine.getProbeIntervalMs(),
    minIntervalMs: 5_000,
    onTick: async () => {
      if (!engine.isConfigured()) return;
      const prevVersion = engine.getCurrentVersion();
      const tick = await engine.tick();

      if (tick.latencySamples.length > 0 && getStorageConfig().sqliteEnabled) {
        try {
          statsDb.recordLatencyBatch(tick.latencySamples);
        } catch (err) {
          console.error('SQLite latency record error:', err);
        }
      }

      // Evaluate server status & latency alert rules
      const currentState = engine.getState();
      if (currentState.proxyConfigured) {
        const proxyLabel = currentState.config.name || 'Velocity Proxy';
        emailAlertService.observeServerStatus('__proxy__', proxyLabel, currentState.status, {
          host: currentState.config.host,
          port: currentState.config.port,
          error: currentState.lastProbeError,
        });
        emailAlertService.observeLatency(
          '__proxy__',
          proxyLabel,
          currentState.metrics.avgLatencyMs,
          currentState.status === 'online'
        );
      }
      for (const backend of currentState.backends) {
        emailAlertService.observeServerStatus(backend.id, backend.name, backend.status, {
          host: backend.host,
          port: backend.port,
          error: backend.lastError,
        });
        emailAlertService.observeLatency(
          backend.id,
          backend.name,
          backend.latencyMs,
          backend.status === 'online' || backend.status === 'degraded'
        );
      }

      const now = Date.now();
      if (now - lastPruneAt >= 10 * 60_000) {
        lastPruneAt = now;
        pruneStatsIfEnabled();
        pruneLogsIfEnabled();
      }

      if (hasAuthenticatedClients()) {
        broadcast({
          type: 'telemetry:tick',
          payload: tick.tickDelta,
        });
        if (tick.newEvent) {
          broadcast({ type: 'event:new', payload: tick.newEvent });
        }
        if (tick.newLog) {
          broadcast({ type: 'log:new', payload: tick.newLog });
        }
      }
      const nextVersion = engine.getCurrentVersion();
      if (nextVersion && nextVersion !== prevVersion) {
        checkVelocityVersion(nextVersion)
          .then((velStatus) => {
            engine.setVelocityUpdate(velStatus);
            broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
          })
          .catch(() => undefined);
      }
    },
    onError: (err) => {
      console.error('Telemetry tick error:', err);
    },
  });

  telemetryScheduler.start({ paused: !engine.isConfigured() || engine.getStatus() === 'paused' });

  const runBackgroundUpdateChecks = () => {
    const velocityPromise = engine.isProxyConfigured()
      ? checkVelocityVersion(engine.getCurrentVersion())
      : Promise.resolve(null);
    const nodeIdsWithPlugins = Object.keys(engine.getState().nodePlugins);
    Promise.all([
      velocityPromise,
      checkAllPluginUpdates().catch(() => initialPlugins),
      Promise.all(
        nodeIdsWithPlugins.map(async (nodeId) => {
          const updated = await checkAllPluginUpdates({ platform: 'PAPER', nodeId }).catch(
            () => null
          );
          return { nodeId, updated };
        })
      ),
    ])
      .then(([velStatus, updatedPlugins, nodeUpdateResults]) => {
        if (velStatus) {
          engine.setVelocityUpdate(velStatus);
          broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
          if (velStatus.outdated && velStatus.latestVersion) {
            emailAlertService.notifyUpdateAvailable({
              dedupeKey: 'velocity:proxy',
              targetId: '__proxy__',
              itemName: 'Velocity Proxy',
              currentVersion: velStatus.currentVersion || engine.getCurrentVersion() || 'Unknown',
              latestVersion: velStatus.latestVersion,
              scopeLabel: engine.getProxyName() || 'Velocity Proxy',
            });
          }
        }
        const pluginsDelta = engine.setPlugins(updatedPlugins);
        if (pluginsDelta) {
          broadcast({ type: 'plugins:delta', payload: pluginsDelta });
        }
        for (const p of updatedPlugins) {
          if (p.updateAvailable && p.latestVersion) {
            emailAlertService.notifyUpdateAvailable({
              dedupeKey: `plugin:proxy:${p.slug.toLowerCase()}`,
              targetId: '__proxy__',
              itemName: p.name,
              currentVersion: p.installedVersion,
              latestVersion: p.latestVersion,
              scopeLabel: engine.getProxyName() || 'Velocity Proxy',
            });
          }
        }
        for (const { nodeId, updated } of nodeUpdateResults) {
          if (!updated) continue;
          const delta = engine.setNodePlugins(nodeId, updated);
          if (delta) {
            broadcast({ type: 'node:plugins:delta', payload: { nodeId, delta } });
          }
          const backendName = engine.getBackendById(nodeId)?.name || nodeId;
          for (const p of updated) {
            if (p.updateAvailable && p.latestVersion) {
              emailAlertService.notifyUpdateAvailable({
                dedupeKey: `plugin:${nodeId}:${p.slug.toLowerCase()}`,
                targetId: nodeId,
                itemName: p.name,
                currentVersion: p.installedVersion,
                latestVersion: p.latestVersion,
                scopeLabel: backendName,
              });
            }
          }
        }
      })
      .catch(() => undefined);
  };

  if (persistedConfig) {
    runBackgroundUpdateChecks();
  }

  const isHttpsRequest = (req: http.IncomingMessage): boolean => {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const rawProto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
    if (rawProto) {
      return rawProto.split(',')[0].trim().toLowerCase() === 'https';
    }
    return Boolean((req as express.Request).secure);
  };

  const isSameOriginRequest = (req: http.IncomingMessage): boolean => {
    const originHeader = req.headers.origin;
    if (!originHeader || typeof originHeader !== 'string') return false;
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      const forwardedHost = req.headers['x-forwarded-host'];
      const rawHost = Array.isArray(forwardedHost)
        ? forwardedHost[0]
        : forwardedHost || req.headers.host;
      if (!rawHost || typeof rawHost !== 'string') return false;
      const expectedHost = rawHost.split(',')[0].trim().toLowerCase();
      return originHost === expectedHost;
    } catch {
      return false;
    }
  };

  const setSessionCookie = (req: express.Request, res: express.Response, token: string): void => {
    const attrs = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      `Max-Age=${SESSION_TTL_SECONDS}`,
      'HttpOnly',
      ...(isHttpsRequest(req) ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
    ];
    res.setHeader('Set-Cookie', attrs.join('; '));
  };

  const clearSessionCookie = (req: express.Request, res: express.Response): void => {
    const attrs = [
      `${SESSION_COOKIE_NAME}=`,
      'Path=/',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
      ...(isHttpsRequest(req) ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
    ];
    res.setHeader('Set-Cookie', attrs.join('; '));
  };

  wss.on('connection', (ws: HeartbeatSocket, request: http.IncomingMessage) => {
    ws.isAlive = true;
    ws.authenticated = false;

    const cookieToken = extractCookieValue(request.headers.cookie, SESSION_COOKIE_NAME);
    const cookieOriginValid = !request.headers.origin || isSameOriginRequest(request);
    if (cookieToken && cookieOriginValid && persistedConfig) {
      const session = verifySessionToken(cookieToken);
      if (session && session.username === persistedConfig.auth.username) {
        const wasIdle = !hasAuthenticatedClients(ws);
        ws.authenticated = true;
        engine.setNodeBridgeMeta(resolveNodeBridgeUrl(request), hasPrebuiltNodeJar);
        ws.send(JSON.stringify({ type: 'auth:ok', username: session.username } satisfies WsServerMessage));
        ws.send(JSON.stringify({ type: 'state:init', payload: engine.getState() } satisfies WsServerMessage));
        if (wasIdle && engine.isConfigured() && engine.getStatus() !== 'paused') {
          void telemetryScheduler.resume(true);
        }
      }
    }

    if (!ws.authenticated) {
      ws.authTimer = setTimeout(() => {
        ws.authTimer = null;
        if (!ws.authenticated) {
          ws.send(JSON.stringify({ type: 'auth:error', error: 'Authentication timeout' }));
          ws.close(4001, 'Unauthorized');
        }
      }, 5_000);
    }

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data) => {
      if (ws.authenticated) return;
      try {
        const msg = JSON.parse(data.toString('utf8')) as Partial<WsClientMessage>;
        if (msg?.type !== 'auth' || typeof msg.token !== 'string') {
          ws.send(JSON.stringify({ type: 'auth:error', error: 'Authentication required' }));
          ws.close(4001, 'Unauthorized');
          return;
        }
        const session = verifySessionToken(msg.token);
        if (!session || !persistedConfig || session.username !== persistedConfig.auth.username) {
          ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid or expired session' }));
          ws.close(4001, 'Unauthorized');
          return;
        }

        const wasIdle = !hasAuthenticatedClients(ws);
        ws.authenticated = true;
        if (ws.authTimer) {
          clearTimeout(ws.authTimer);
          ws.authTimer = null;
        }

        ws.send(JSON.stringify({ type: 'auth:ok', username: session.username } satisfies WsServerMessage));
        ws.send(JSON.stringify({ type: 'state:init', payload: engine.getState() } satisfies WsServerMessage));

        if (wasIdle && engine.isConfigured() && engine.getStatus() !== 'paused') {
          void telemetryScheduler.resume(true);
        }
      } catch {
        ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid auth payload' }));
        ws.close(4001, 'Unauthorized');
      }
    });

    ws.on('close', () => {
      if (ws.authTimer) {
        clearTimeout(ws.authTimer);
        ws.authTimer = null;
      }
    });
  });

  // Reap stale/half-open WebSocket connections via recursive 30s timeout
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let heartbeatStopped = false;
  const scheduleHeartbeat = () => {
    if (heartbeatStopped) return;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (heartbeatStopped) return;
      for (const client of wss.clients) {
        const sock = client as HeartbeatSocket;
        if (sock.isAlive === false) {
          sock.terminate();
          continue;
        }
        sock.isAlive = false;
        if (sock.readyState === WebSocket.OPEN) {
          sock.ping();
        }
      }
      scheduleHeartbeat();
    }, 30_000);
  };
  scheduleHeartbeat();

  wss.on('close', () => {
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
  });

  const getAuthContext = (
    req: express.Request
  ): { username: string; viaCookie: boolean } | null => {
    if (!persistedConfig) return null;
    const bearerToken = extractBearerToken(req.headers.authorization);
    if (bearerToken) {
      const session = verifySessionToken(bearerToken);
      if (session && session.username === persistedConfig.auth.username) {
        return { username: session.username, viaCookie: false };
      }
      return null;
    }

    const cookieToken = extractCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    if (!cookieToken) return null;
    const session = verifySessionToken(cookieToken);
    if (!session || session.username !== persistedConfig.auth.username) {
      return null;
    }
    return { username: session.username, viaCookie: true };
  };

  const requireAuth: express.RequestHandler = (req, res, next) => {
    if (!persistedConfig) {
      res.status(409).json({ error: 'Initial setup required' });
      return;
    }
    const auth = getAuthContext(req);
    if (!auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (auth.viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const hasCustomHeader = req.headers['x-requested-with'] === 'CraftMatrix';
      if (!hasCustomHeader && !isSameOriginRequest(req)) {
        res.status(403).json({ error: 'Cross-site request validation failed' });
        return;
      }
    }
    res.locals.authUser = auth.username;
    next();
  };

  // Public health & auth/setup inspection
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: appVersion });
  });

  app.get('/api/auth/status', (req, res) => {
    const configured = Boolean(persistedConfig);
    const auth = configured ? getAuthContext(req) : null;
    const payload: AuthStatusResponse = {
      configured,
      authenticated: Boolean(auth),
      username: auth ? auth.username : null,
      appVersion,
    };
    res.json(payload);
  });

  // First-run setup routes (locked once initial setup completes)
  app.post('/api/setup/test-connection', async (req, res) => {
    if (persistedConfig) {
      res.status(409).json({ error: 'Initial setup has already been completed' });
      return;
    }
    try {
      const host = String(req.body?.host || '').trim();
      const port = Number(req.body?.port || 25577);
      await validateTargetHost(host, port);
      const probe = await pingMinecraftServer(host, port, 4000);
      const result: SetupTestResult = {
        reachable: probe.online,
        latencyMs: probe.latencyMs,
        version: probe.version,
        protocol: probe.protocol,
        onlinePlayers: probe.onlinePlayers,
        maxPlayers: probe.maxPlayers,
        motd: probe.motd,
        error: probe.error,
      };
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid Velocity target host or port',
      });
    }
  });

  app.post('/api/setup/complete', async (req, res) => {
    if (persistedConfig) {
      res.status(409).json({ error: 'Initial setup has already been completed' });
      return;
    }

    try {
      const username = validateUsername(req.body?.username);
      const password = validatePassword(req.body?.password);
      const passwordHash = await hashPassword(password);

      const newConfig: PersistedAppConfig = {
        auth: {
          username,
          passwordHash,
          createdAt: Date.now(),
        },
        proxy: null,
        backends: [],
        updatedAt: Date.now(),
      };

      persistedConfig = await createInitialConfig(newConfig);
      engine.applyInitialSetup(null, []);
      engine.setBridgeStatus(buildCurrentBridgeStatus(req));
      engine.setNodeBridgeMeta(resolveNodeBridgeUrl(req), hasPrebuiltNodeJar);
      syncAllNodeBridgeStatuses();
      telemetryScheduler.configure({
        intervalMs: 5_000,
        minIntervalMs: 5_000,
      });

      const token = issueSessionToken(username);
      setSessionCookie(req, res, token);
      res.status(201).json({
        ok: true,
        token,
        username,
        state: engine.getState(),
      });
    } catch (err) {
      if (err instanceof SetupAlreadyCompletedError) {
        res.status(409).json({ error: err.message });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to complete setup',
      });
    }
  });

  // Authenticated connectivity check for adding Velocity proxies or Minecraft servers
  app.post('/api/servers/test-connection', requireAuth, async (req, res) => {
    try {
      const host = String(req.body?.host || '').trim();
      const rawPort = Number(req.body?.port ?? 25577);
      const port = Number.isInteger(rawPort) ? rawPort : 25577;
      await validateTargetHost(host, port);
      const probe = await pingMinecraftServer(host, port, 4000);
      const result: SetupTestResult = {
        reachable: probe.online,
        latencyMs: probe.latencyMs,
        version: probe.version,
        protocol: probe.protocol,
        onlinePlayers: probe.onlinePlayers,
        maxPlayers: probe.maxPlayers,
        motd: probe.motd,
        error: probe.error,
      };
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid server host or port',
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!persistedConfig) {
      res.status(409).json({ error: 'Initial setup required' });
      return;
    }

    const clientKey = req.ip || 'unknown';
    if (!checkLoginRateLimit(clientKey)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.' });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required' });
      return;
    }

    const validPassword = await verifyPassword(password, persistedConfig.auth.passwordHash);
    if (username !== persistedConfig.auth.username || !validPassword) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    const token = issueSessionToken(persistedConfig.auth.username);
    setSessionCookie(req, res, token);
    res.json({
      ok: true,
      token,
      username: persistedConfig.auth.username,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Protected state & telemetry endpoints
  app.get('/api/state', requireAuth, (req, res) => {
    engine.setNodeBridgeMeta(resolveNodeBridgeUrl(req), hasPrebuiltNodeJar);
    res.json(engine.getState());
  });

  app.post('/api/proxy/probe', requireAuth, async (_req, res) => {
    try {
      await telemetryScheduler.triggerNow({ allowTargetSwitchBurst: true });
      res.json({ ok: true, state: engine.getState() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Probe execution failed',
      });
    }
  });

  app.post('/api/proxy/monitoring', requireAuth, async (req, res) => {
    const paused = Boolean(req.body?.paused);
    const { messages } = engine.setMonitoringPaused(paused);
    broadcastAll(messages);
    if (paused) {
      telemetryScheduler.pause();
    } else if (engine.isConfigured()) {
      await telemetryScheduler.resume(true);
    }
    res.json({ ok: true, state: engine.getState() });
  });

  app.post('/api/updates/check', requireAuth, async (_req, res) => {
    try {
      const currentVersion = engine.getCurrentVersion();
      const [velStatus, allPlugins] = await Promise.all([
        checkVelocityVersion(currentVersion),
        checkAllPluginUpdates(),
      ]);
      engine.setVelocityUpdate(velStatus);
      const pluginsDelta = engine.setPlugins(allPlugins);

      const outdatedPlugins = allPlugins.filter((p) => p.updateAvailable).length;
      const summary = `${
        !velStatus.currentVersion
          ? 'Latest Velocity build fetched from PaperMC'
          : velStatus.outdated
          ? 'Velocity update available'
          : 'Velocity up to date'
      } · ${outdatedPlugins} plugin update${outdatedPlugins === 1 ? '' : 's'} available`;
      const evt = engine.addEvent(
        'proxy',
        velStatus.outdated || outdatedPlugins > 0 ? 'warning' : 'success',
        summary
      );

      broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({ ok: true, velocityUpdate: velStatus, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to check updates',
      });
    }
  });

  app.put('/api/proxy/config', requireAuth, async (req, res) => {
    try {
      const { config: updated, targetChanged, messages } = await engine.updateConfig(req.body || {});
      persistedConfig =
        (await updatePersistedProxyAndBackends({ proxy: engine.getPersistedSnapshot().proxy })) ??
        persistedConfig;

      telemetryScheduler.configure({
        intervalMs: updated.probeIntervalMs,
        minIntervalMs: 5_000,
      });

      broadcastAll(messages);
      if (engine.getStatus() !== 'paused') {
        await telemetryScheduler.resume(targetChanged);
      } else if (targetChanged) {
        await telemetryScheduler.triggerNow({ allowTargetSwitchBurst: true });
      }
      res.json({ ok: true, config: updated, state: engine.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid proxy config' });
    }
  });

  app.delete('/api/proxy/config', requireAuth, async (_req, res) => {
    res.status(403).json({
      error:
        'The Velocity proxy is required by CraftMatrix and cannot be removed. Use Stop or Restart instead.',
    });
  });

  // Container runtime status, multi-host registry & mandatory Core Stack bootstrap (Velocity + Paper Lobby)
  app.get('/api/runtime/status', requireAuth, async (_req, res) => {
    try {
      const runtime = await refreshRuntimeAndContainerStates(true);
      res.json({
        ok: true,
        runtime,
        hosts: getPublicHostsSnapshot(),
        coreStack: getCurrentCoreStackInfo(),
        portalApi: buildPortalApiStatus(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to probe container runtime',
      });
    }
  });

  // Container Host Registry (multi-host Docker/Podman orchestration)
  app.get('/api/hosts', requireAuth, (_req, res) => {
    res.json({ ok: true, hosts: getPublicHostsSnapshot() });
  });

  app.post('/api/hosts', requireAuth, async (req, res) => {
    try {
      const rawName = String(req.body?.name || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 64);
      if (!rawName) {
        res.status(400).json({ error: 'Host display name is required' });
        return;
      }
      const slugCandidate = String(req.body?.id || rawName)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
      const id = validateHostId(slugCandidate || `host-${crypto.randomBytes(3).toString('hex')}`);
      if (id === 'local') {
        res.status(409).json({ error: 'Host ID "local" is reserved for the primary host' });
        return;
      }
      if (getHostsConfigList().some((h) => h.id === id)) {
        res.status(409).json({ error: `A container host with ID "${id}" already exists` });
        return;
      }
      const rawConn = String(req.body?.connectionType || 'tls');
      const connectionType: HostConnectionType =
        rawConn === 'http' || rawConn === 'unix' ? rawConn : 'tls';
      const endpoint = validateEndpointUrl(String(req.body?.endpoint || ''), connectionType);
      const advertiseHost = validateAdvertiseHost(String(req.body?.advertiseHost || ''));
      const networkName =
        String(req.body?.networkName || DEFAULT_NETWORK_NAME)
          .replace(/[^a-zA-Z0-9._-]/g, '')
          .slice(0, 64) || DEFAULT_NETWORK_NAME;
      const rawStart = Number(req.body?.portRangeStart ?? 25566);
      const rawEnd = Number(req.body?.portRangeEnd ?? 25665);
      const portRangeStart = Number.isInteger(rawStart) && rawStart >= 1024 && rawStart <= 65535 ? rawStart : 25566;
      const portRangeEnd =
        Number.isInteger(rawEnd) && rawEnd >= portRangeStart && rawEnd <= 65535 ? rawEnd : Math.min(portRangeStart + 99, 65535);
      const craftmatrixUrl = validateCraftmatrixCallbackUrl(String(req.body?.craftmatrixUrl || ''));
      const tlsCa = typeof req.body?.tlsCa === 'string' && req.body.tlsCa.trim() ? req.body.tlsCa.trim() : undefined;
      const tlsCert = typeof req.body?.tlsCert === 'string' && req.body.tlsCert.trim() ? req.body.tlsCert.trim() : undefined;
      const tlsKey = typeof req.body?.tlsKey === 'string' && req.body.tlsKey.trim() ? req.body.tlsKey.trim() : undefined;
      const tlsInsecureSkipVerify = Boolean(req.body?.tlsInsecureSkipVerify);

      if (connectionType === 'tls' && ((tlsCert && !tlsKey) || (!tlsCert && tlsKey))) {
        res.status(400).json({ error: 'Provide both client certificate and client key for mutual TLS' });
        return;
      }

      const now = Date.now();
      const hostCfg: PersistedContainerHostConfig = {
        id,
        name: rawName,
        isLocal: false,
        connectionType,
        endpoint,
        advertiseHost,
        networkName,
        portRangeStart,
        portRangeEnd,
        craftmatrixUrl,
        ...(tlsCa ? { tlsCa } : {}),
        ...(tlsCert ? { tlsCert } : {}),
        ...(tlsKey ? { tlsKey } : {}),
        ...(tlsInsecureSkipVerify ? { tlsInsecureSkipVerify: true } : {}),
        createdAt: now,
        updatedAt: now,
      };

      persistedConfig = (await upsertContainerHost(hostCfg)) ?? persistedConfig;
      await getOrchestrator(id).probeRuntime();
      const hosts = getPublicHostsSnapshot();
      broadcast(engine.setHosts(hosts));
      const created = hosts.find((h) => h.id === id);
      res.status(201).json({ ok: true, host: created, hosts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register container host' });
    }
  });

  app.put('/api/hosts/:id', requireAuth, async (req, res) => {
    try {
      const id = validateHostId(req.params.id);
      const existing = getHostsConfigList().find((h) => h.id === id);
      if (!existing) {
        res.status(404).json({ error: 'Container host not found' });
        return;
      }
      const rawName = req.body?.name !== undefined
        ? String(req.body.name).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 64)
        : existing.name;
      if (!rawName) {
        res.status(400).json({ error: 'Host display name is required' });
        return;
      }
      const connectionType: HostConnectionType = existing.isLocal
        ? 'unix'
        : req.body?.connectionType === 'http' || req.body?.connectionType === 'tls' || req.body?.connectionType === 'unix'
        ? req.body.connectionType
        : existing.connectionType;
      const endpoint =
        req.body?.endpoint !== undefined
          ? validateEndpointUrl(String(req.body.endpoint), connectionType)
          : existing.endpoint;
      const advertiseHost =
        req.body?.advertiseHost !== undefined
          ? validateAdvertiseHost(String(req.body.advertiseHost))
          : existing.advertiseHost;
      const networkName =
        req.body?.networkName !== undefined
          ? String(req.body.networkName).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64) || DEFAULT_NETWORK_NAME
          : existing.networkName;
      const rawStart = req.body?.portRangeStart !== undefined ? Number(req.body.portRangeStart) : existing.portRangeStart;
      const rawEnd = req.body?.portRangeEnd !== undefined ? Number(req.body.portRangeEnd) : existing.portRangeEnd;
      if (!Number.isInteger(rawStart) || rawStart < 1024 || rawStart > 65535) {
        res.status(400).json({ error: 'Port range start must be between 1024 and 65535' });
        return;
      }
      if (!Number.isInteger(rawEnd) || rawEnd < rawStart || rawEnd > 65535) {
        res.status(400).json({ error: 'Port range end must be >= start and <= 65535' });
        return;
      }
      const craftmatrixUrl =
        req.body?.craftmatrixUrl !== undefined
          ? validateCraftmatrixCallbackUrl(String(req.body.craftmatrixUrl))
          : existing.craftmatrixUrl;

      const clearTls = Boolean(req.body?.clearTls);
      const nextCa = clearTls
        ? undefined
        : typeof req.body?.tlsCa === 'string' && req.body.tlsCa.trim()
        ? req.body.tlsCa.trim()
        : existing.tlsCa;
      const nextCert = clearTls
        ? undefined
        : typeof req.body?.tlsCert === 'string' && req.body.tlsCert.trim()
        ? req.body.tlsCert.trim()
        : existing.tlsCert;
      const nextKey = clearTls
        ? undefined
        : typeof req.body?.tlsKey === 'string' && req.body.tlsKey.trim()
        ? req.body.tlsKey.trim()
        : existing.tlsKey;
      const tlsInsecureSkipVerify =
        req.body?.tlsInsecureSkipVerify !== undefined
          ? Boolean(req.body.tlsInsecureSkipVerify)
          : existing.tlsInsecureSkipVerify;

      if (connectionType === 'tls' && ((nextCert && !nextKey) || (!nextCert && nextKey))) {
        res.status(400).json({ error: 'Provide both client certificate and client key for mutual TLS' });
        return;
      }

      const updated: PersistedContainerHostConfig = {
        ...existing,
        name: rawName,
        connectionType,
        endpoint,
        advertiseHost,
        networkName,
        portRangeStart: rawStart,
        portRangeEnd: rawEnd,
        craftmatrixUrl,
        ...(nextCa ? { tlsCa: nextCa } : { tlsCa: undefined }),
        ...(nextCert ? { tlsCert: nextCert } : { tlsCert: undefined }),
        ...(nextKey ? { tlsKey: nextKey } : { tlsKey: undefined }),
        ...(tlsInsecureSkipVerify ? { tlsInsecureSkipVerify: true } : { tlsInsecureSkipVerify: undefined }),
        updatedAt: Date.now(),
      };

      persistedConfig = (await upsertContainerHost(updated)) ?? persistedConfig;
      await getOrchestrator(id).probeRuntime();
      const hosts = getPublicHostsSnapshot();
      const extraMsgs: WsServerMessage[] = [];
      if (
        !updated.isLocal &&
        persistedConfig?.coreStack?.initialized &&
        (persistedConfig.coreStack.hostId || 'local') === id &&
        updated.advertiseHost &&
        updated.advertiseHost !== existing.advertiseHost
      ) {
        const proxyPatch = {
          host: updated.advertiseHost,
          port: persistedConfig.coreStack.publicPort || DEFAULT_PUBLIC_PORT,
        };
        const updRes = await engine.updateConfig(proxyPatch).catch(() => null);
        if (updRes) {
          extraMsgs.push(...updRes.messages);
          persistedConfig =
            (await updatePersistedProxyAndBackends({
              proxy: engine.getPersistedSnapshot().proxy,
            })) ?? persistedConfig;
        }
      }
      broadcastAll([
        engine.setHosts(hosts),
        engine.setCoreStackInfo(getCurrentCoreStackInfo()),
        ...extraMsgs,
      ]);
      res.json({ ok: true, host: hosts.find((h) => h.id === id), hosts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update container host' });
    }
  });

  app.post('/api/hosts/:id/test', requireAuth, async (req, res) => {
    try {
      const id = validateHostId(req.params.id);
      const existing = getHostsConfigList().find((h) => h.id === id);
      if (!existing) {
        res.status(404).json({ error: 'Container host not found' });
        return;
      }
      const status = await getOrchestrator(id).probeRuntime();
      const hosts = getPublicHostsSnapshot();
      broadcast(engine.setHosts(hosts));
      res.json({ ok: status.available, status, hosts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to test container host' });
    }
  });

  app.delete('/api/hosts/:id', requireAuth, async (req, res) => {
    try {
      const id = validateHostId(req.params.id);
      if (id === 'local') {
        res.status(403).json({ error: 'The primary local host cannot be removed' });
        return;
      }
      if ((persistedConfig?.coreStack?.hostId || 'local') === id && persistedConfig?.coreStack?.initialized) {
        res.status(409).json({ error: 'Cannot remove the host running the core Velocity proxy and Lobby' });
        return;
      }
      const activeServers = engine.getState().backends.filter((b) => (b.container?.hostId || 'local') === id);
      if (activeServers.length > 0) {
        res.status(409).json({
          error: `Remove or migrate the ${activeServers.length} server(s) on this host before removing it`,
        });
        return;
      }
      const archivedOnHost = (persistedConfig?.archivedVolumes ?? []).filter((v) => (v.hostId || 'local') === id);
      if (archivedOnHost.length > 0) {
        res.status(409).json({
          error: `Delete or restore the ${archivedOnHost.length} archived volume(s) on this host before removing it`,
        });
        return;
      }
      persistedConfig = (await removeContainerHost(id)) ?? persistedConfig;
      orchestratorsByHost.delete(id);
      const hosts = getPublicHostsSnapshot();
      broadcast(engine.setHosts(hosts));
      res.json({ ok: true, hosts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove container host' });
    }
  });

  app.post('/api/core/bootstrap', requireAuth, async (req, res) => {
    const operationId = `core-${crypto.randomUUID()}`;
    try {
      const coreHostCfg = getHostConfig(typeof req.body?.hostId === 'string' ? req.body.hostId : 'local');
      if (!coreHostCfg.isLocal) {
        const hasCallbackUrl = Boolean(
          (coreHostCfg.craftmatrixUrl || '').trim() ||
            (process.env.CRAFTMATRIX_INTERNAL_URL || '').trim()
        );
        if (!hasCallbackUrl) {
          res.status(400).json({
            error: `Host "${coreHostCfg.name}" is remote, so it needs a CraftMatrix Callback URL (for example http://<app-ip>:3000 or https://panel.example.com) so Velocity and the Lobby can connect back. Edit "${coreHostCfg.name}" under Hosts to set it.`,
          });
          return;
        }
        if (!coreHostCfg.advertiseHost || coreHostCfg.advertiseHost === '127.0.0.1') {
          res.status(400).json({
            error: `Host "${coreHostCfg.name}" needs a reachable Advertise IP or hostname before provisioning Velocity.`,
          });
          return;
        }
      }
      const coreOrch = getOrchestrator(coreHostCfg.id);
      const runtime = await coreOrch.probeRuntime();
      broadcastAll([engine.setRuntimeStatus(runtime), engine.setHosts(getPublicHostsSnapshot())]);
      if (!runtime.available) {
        res.status(503).json({
          error:
            runtime.error ||
            (coreHostCfg.isLocal
              ? 'Docker or Podman socket is not mounted. Mount /var/run/docker.sock or register a remote host under Hosts.'
              : `Remote host "${coreHostCfg.name}" is unreachable. Verify its endpoint and TLS settings under Hosts.`),
        });
        return;
      }

      const publicPortRaw = Number(req.body?.publicPort ?? DEFAULT_PUBLIC_PORT);
      const publicPort =
        Number.isInteger(publicPortRaw) && publicPortRaw >= 1 && publicPortRaw <= 65535
          ? publicPortRaw
          : DEFAULT_PUBLIC_PORT;
      const proxyMemoryMb = Math.min(
        Math.max(Math.trunc(Number(req.body?.proxyMemoryMb ?? 1024) || 1024), 256),
        32768
      );
      const lobbyMemoryMb = Math.min(
        Math.max(Math.trunc(Number(req.body?.lobbyMemoryMb ?? 2048) || 2048), 512),
        65536
      );
      const lobbyMaxPlayers = Math.min(
        Math.max(Math.trunc(Number(req.body?.lobbyMaxPlayers ?? 100) || 100), 1),
        10000
      );
      const proxyImage = validateImageRef(String(req.body?.proxyImage || ''), DEFAULT_PROXY_IMAGE);
      const serverImage = validateImageRef(String(req.body?.serverImage || ''), DEFAULT_SERVER_IMAGE);
      const lobbyVersion = validateMcVersion(String(req.body?.lobbyVersion || 'LATEST'));
      const motd = String(req.body?.motd || 'CraftMatrix Minecraft Network').slice(0, 120);
      const networkName = coreHostCfg.networkName || DEFAULT_NETWORK_NAME;
      const forwardingSecret =
        persistedConfig?.coreStack?.forwardingSecret || generateForwardingSecret();

      const now = Date.now();
      const lobbyId = 'lobby';
      const proxyVolumeName = 'cm_vol_velocity';
      const lobbyVolumeName = makeVolumeName(lobbyId);

      emitProvisionProgress(operationId, 'core', 'network', 'running', `Ensuring network ${networkName}...`);
      await coreOrch.ensureNetwork(networkName);
      emitProvisionProgress(operationId, 'core', 'network', 'done', `Network ${networkName} ready`);

      emitProvisionProgress(operationId, 'core', 'pull_proxy', 'running', `Pulling ${proxyImage}...`);
      await coreOrch.pullImage(proxyImage, (msg) =>
        emitProvisionProgress(operationId, 'core', 'pull_proxy', 'running', msg)
      );
      emitProvisionProgress(operationId, 'core', 'pull_proxy', 'done', `Ready: ${proxyImage}`);

      emitProvisionProgress(operationId, 'core', 'pull_server', 'running', `Pulling ${serverImage}...`);
      await coreOrch.pullImage(serverImage, (msg) =>
        emitProvisionProgress(operationId, 'core', 'pull_server', 'running', msg)
      );
      emitProvisionProgress(operationId, 'core', 'pull_server', 'done', `Ready: ${serverImage}`);

      const bridgeToken = persistedConfig?.bridge?.token || '';
      const existingLobby = persistedConfig?.backends.find((b) => b.id === lobbyId);
      const lobbyBridgeToken = existingLobby?.bridgeToken || `vm_node_${crypto.randomBytes(24).toString('base64url')}`;

      const bridgeJar = await readPrebuiltJarSafe(PREBUILT_BRIDGE_JAR_PATH);
      const nodeBridgeJar = await readPrebuiltJarSafe(PREBUILT_NODE_BRIDGE_JAR_PATH);

      const bridgeConfigProperties = [
        `bridge.url=${resolveInternalWsUrl('/bridge', coreHostCfg)}`,
        `bridge.token=${bridgeToken}`,
        '',
      ].join('\n');

      const nodeBridgeConfigYml = [
        `bridge-url: "${resolveInternalWsUrl('/node-bridge', coreHostCfg)}"`,
        `bridge-token: "${lobbyBridgeToken}"`,
        '',
      ].join('\n');

      // Preserve any already-registered game servers inside velocity.toml
      const extraServers: Record<string, string> = {};
      for (const b of engine.getState().backends) {
        if (b.id !== lobbyId) {
          extraServers[b.name] = `${b.host}:${b.port}`;
        }
      }
      const velocityToml = buildDefaultVelocityToml({
        publicPort,
        motd,
        maxPlayers: lobbyMaxPlayers,
        lobbyHost: sanitizeContainerName(lobbyId),
        lobbyPort: 25565,
        servers: extraServers,
      });

      emitProvisionProgress(operationId, 'core', 'lobby', 'running', 'Creating and starting Paper lobby container...');
      const lobbyRes = await coreOrch.createAndStartMcServer({
        slug: lobbyId,
        role: 'lobby',
        image: serverImage,
        serverType: 'PAPER',
        version: lobbyVersion,
        memoryMb: lobbyMemoryMb,
        maxPlayers: lobbyMaxPlayers,
        motd: 'CraftMatrix Lobby',
        networkName,
        volumeName: lobbyVolumeName,
        forwardingSecret,
        autoStart: true,
        nodeBridgeJar,
        nodeBridgeConfigYml,
      });
      emitProvisionProgress(operationId, 'core', 'lobby', 'done', `Lobby started (${lobbyRes.containerName})`);

      emitProvisionProgress(operationId, 'core', 'proxy', 'running', 'Creating and starting Velocity proxy container...');
      const proxyRes = await coreOrch.createAndStartVelocity({
        image: proxyImage,
        publicPort,
        memoryMb: proxyMemoryMb,
        networkName,
        volumeName: proxyVolumeName,
        forwardingSecret,
        velocityToml,
        bridgeJar,
        bridgeConfigProperties,
      });
      emitProvisionProgress(operationId, 'core', 'proxy', 'done', `Velocity started (${proxyRes.containerName})`);

      cachedProxyContainerState = 'running';

      const proxyConfigUpdate = coreHostCfg.isLocal
        ? {
            name: 'velocity-proxy',
            host: proxyRes.containerName,
            port: 25577,
            probeIntervalMs: 5000,
          }
        : {
            name: 'velocity-proxy',
            host: coreHostCfg.advertiseHost,
            port: publicPort,
            probeIntervalMs: 5000,
          };
      const engineProxyRes = await engine.updateConfig(proxyConfigUpdate).catch(() => null);

      const lobbyContainerMeta = {
        role: 'lobby' as const,
        containerName: lobbyRes.containerName,
        containerId: lobbyRes.containerId,
        volumeName: lobbyVolumeName,
        image: serverImage,
        serverType: 'PAPER' as const,
        version: lobbyVersion,
        memoryMb: lobbyMemoryMb,
        autoStart: true,
        state: 'running' as const,
        velocityRegistered: true,
        lastError: null,
        createdAt: now,
        hostId: coreHostCfg.id,
        hostName: coreHostCfg.name,
        hostPort: null,
        advertiseAddress: `${lobbyRes.containerName}:25565`,
      };

      const { messages: lobbyMsgs } = engine.registerManagedBackend({
        id: lobbyId,
        name: lobbyId,
        host: lobbyRes.containerName,
        port: 25565,
        maxPlayers: lobbyMaxPlayers,
        role: 'lobby',
        container: lobbyContainerMeta,
      });

      const nextBackends = engine.getPersistedSnapshot().backends.map((b) =>
        b.id === lobbyId
          ? {
              ...b,
              bridgeToken: lobbyBridgeToken,
              bridgeTokenCreatedAt: existingLobby?.bridgeTokenCreatedAt ?? now,
            }
          : b
      );

      persistedConfig =
        (await updatePersistedProxyAndBackends({
          proxy: engine.getPersistedSnapshot().proxy ?? proxyConfigUpdate,
          backends: nextBackends,
        })) ?? persistedConfig;

      persistedConfig =
        (await updateCoreStackConfig({
          initialized: true,
          initializedAt: now,
          networkName,
          proxyImage,
          serverImage,
          publicPort,
          lobbyId,
          proxyContainerName: proxyRes.containerName,
          proxyContainerId: proxyRes.containerId,
          proxyVolumeName,
          proxyMemoryMb,
          forwardingSecret,
          hostId: coreHostCfg.id,
        })) ?? persistedConfig;

      const coreInfo = getCurrentCoreStackInfo();
      const msgs: WsServerMessage[] = [
        ...(engineProxyRes?.messages ?? []),
        ...lobbyMsgs,
        engine.setCoreStackInfo(coreInfo),
        engine.setHosts(getPublicHostsSnapshot()),
      ];
      broadcastAll(msgs);
      syncAllNodeBridgeStatuses();

      if (engine.isConfigured() && engine.getStatus() !== 'paused') {
        void telemetryScheduler.resume(true);
      }

      emitProvisionProgress(operationId, 'core', 'complete', 'done', 'Velocity proxy and Paper lobby are running');
      res.status(201).json({
        ok: true,
        coreStack: coreInfo,
        state: engine.getState(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to bootstrap Velocity and Lobby stack';
      emitProvisionProgress(operationId, 'core', 'error', 'error', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/proxy/container/:action', requireAuth, async (req, res) => {
    const action = req.params.action;
    if (action !== 'start' && action !== 'stop' && action !== 'restart') {
      res.status(400).json({ error: 'Invalid container action' });
      return;
    }
    const coreHostId = persistedConfig?.coreStack?.hostId || 'local';
    const coreOrch = getOrchestrator(coreHostId);
    const containerName = persistedConfig?.coreStack?.proxyContainerName || 'cm-velocity';
    try {
      cachedProxyContainerState = action === 'stop' ? 'stopping' : 'starting';
      broadcast(engine.setCoreStackInfo(getCurrentCoreStackInfo()));

      if (action === 'start') {
        await coreOrch.startContainer(containerName);
        cachedProxyContainerState = 'running';
      } else if (action === 'stop') {
        await coreOrch.stopContainer(containerName);
        cachedProxyContainerState = 'stopped';
      } else {
        await coreOrch.restartContainer(containerName);
        cachedProxyContainerState = 'running';
      }

      const evt = engine.addEvent(
        'proxy',
        action === 'stop' ? 'warning' : 'success',
        `Velocity container ${action === 'start' ? 'started' : action === 'stop' ? 'stopped' : 'restarted'}`
      );
      broadcastAll([
        engine.setCoreStackInfo(getCurrentCoreStackInfo()),
        { type: 'event:new', payload: evt },
      ]);
      res.json({ ok: true, coreStack: getCurrentCoreStackInfo() });
    } catch (err) {
      cachedProxyContainerState = await coreOrch.inspectContainerState(containerName);
      broadcast(engine.setCoreStackInfo(getCurrentCoreStackInfo()));
      res.status(500).json({
        error: err instanceof Error ? err.message : `Failed to ${action} Velocity container`,
      });
    }
  });

  // Create a new containerized Minecraft server on local or remote host and auto-register with Velocity
  app.post('/api/servers/create', requireAuth, async (req, res) => {
    const operationId = `srv-${crypto.randomUUID()}`;
    try {
      const coreStack = persistedConfig?.coreStack;
      if (!coreStack?.initialized) {
        res.status(409).json({
          error: 'Initialize the required Velocity proxy and Paper lobby before creating game servers.',
        });
        return;
      }

      const requestedHostId =
        typeof req.body?.hostId === 'string' && req.body.hostId.trim()
          ? validateHostId(req.body.hostId)
          : 'local';
      const targetHost = getHostsConfigList().find((h) => h.id === requestedHostId);
      if (!targetHost) {
        res.status(404).json({ error: `Target host "${requestedHostId}" not found` });
        return;
      }

      const hostOrch = getOrchestrator(targetHost.id);
      const runtime = await hostOrch.probeRuntime();
      if (targetHost.id === (coreStack.hostId || 'local')) {
        broadcast(engine.setRuntimeStatus(runtime));
      }
      broadcast(engine.setHosts(getPublicHostsSnapshot()));
      if (!runtime.available) {
        res.status(503).json({
          error:
            runtime.error ||
            `Container host "${targetHost.name}" is unreachable. Verify its socket or TLS endpoint under Hosts.`,
        });
        return;
      }

      const slug = validateServerSlug(String(req.body?.name || ''));
      if (slug === coreStack.lobbyId) {
        res.status(409).json({ error: 'The lobby server already exists as a protected core server.' });
        return;
      }
      if (engine.getBackendById(slug)) {
        res.status(409).json({ error: `A server named "${slug}" already exists.` });
        return;
      }

      const isRemoteFromVelocity = targetHost.id !== (coreStack.hostId || 'local');
      let publishedHostPort: number | null = null;
      if (isRemoteFromVelocity) {
        if (!targetHost.advertiseHost) {
          res.status(400).json({
            error: `Host "${targetHost.name}" is missing an advertise IP/hostname for Velocity routing.`,
          });
          return;
        }
        publishedHostPort = allocateHostPort(
          targetHost,
          req.body?.hostPort !== undefined && req.body?.hostPort !== null && req.body?.hostPort !== ''
            ? Number(req.body.hostPort)
            : null
        );
      }

      const allowedTypes: ContainerServerType[] = [
        'PAPER',
        'PURPUR',
        'FABRIC',
        'FORGE',
        'NEOFORGE',
        'VANILLA',
      ];
      const rawType = String(req.body?.serverType || 'PAPER').toUpperCase() as ContainerServerType;
      const serverType: ContainerServerType = allowedTypes.includes(rawType) ? rawType : 'PAPER';
      const version = validateMcVersion(String(req.body?.version || 'LATEST'));
      const memoryMb = Math.min(
        Math.max(Math.trunc(Number(req.body?.memoryMb ?? 2048) || 2048), 512),
        65536
      );
      const maxPlayers = Math.min(
        Math.max(Math.trunc(Number(req.body?.maxPlayers ?? 20) || 20), 1),
        10000
      );
      const autoStart = req.body?.autoStart !== false;
      const imageTag = String(req.body?.imageTag || '').trim();
      const imageRef = imageTag
        ? validateImageRef(
            imageTag.includes('/') ? imageTag : `itzg/minecraft-server:${imageTag}`,
            coreStack.serverImage
          )
        : coreStack.serverImage;
      const motd = String(req.body?.motd || req.body?.displayName || slug)
        .replace(/[\r\n\0]+/g, ' ')
        .slice(0, 120);

      const rawExistingVol = typeof req.body?.existingVolumeName === 'string'
        ? req.body.existingVolumeName.trim()
        : '';
      const volumeName = rawExistingVol
        ? validateVolumeName(rawExistingVol)
        : makeVolumeName(slug);

      const existingPortals = engine.buildPortalsList();
      const portalInput = (req.body?.portal || {}) as Partial<PortalMetadata>;
      const displayName = String(portalInput.displayName || req.body?.displayName || slug)
        .replace(/[\r\n\0]+/g, ' ')
        .trim()
        .slice(0, 48) || slug;
      const portalMeta: PortalMetadata = {
        enabled: portalInput.enabled !== false,
        displayName,
        description: String(portalInput.description || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 160),
        iconHint: String(portalInput.iconHint || 'GRASS_BLOCK').replace(/[^A-Z0-9_]/gi, '').toUpperCase().slice(0, 40) || 'GRASS_BLOCK',
        category: String(portalInput.category || 'Survival').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 32) || 'Survival',
        sortOrder:
          typeof portalInput.sortOrder === 'number' && Number.isFinite(portalInput.sortOrder)
            ? Math.trunc(portalInput.sortOrder)
            : existingPortals.length,
      };

      const nodeBridgeToken = `vm_node_${crypto.randomBytes(24).toString('base64url')}`;
      const nodeBridgeJar = await readPrebuiltJarSafe(PREBUILT_NODE_BRIDGE_JAR_PATH);
      const nodeBridgeConfigYml = [
        `bridge-url: "${resolveInternalWsUrl('/node-bridge', targetHost)}"`,
        `bridge-token: "${nodeBridgeToken}"`,
        '',
      ].join('\n');

      emitProvisionProgress(operationId, slug, 'image', 'running', `Pulling ${imageRef} on ${targetHost.name}...`);
      await hostOrch.pullImage(imageRef, (msg) =>
        emitProvisionProgress(operationId, slug, 'image', 'running', msg)
      );
      emitProvisionProgress(operationId, slug, 'image', 'done', `Image ready on ${targetHost.name}: ${imageRef}`);

      emitProvisionProgress(
        operationId,
        slug,
        'container',
        'running',
        `Provisioning container cm-${slug} on ${targetHost.name}${publishedHostPort ? ` (port ${publishedHostPort})` : ''}...`
      );
      const { containerId, containerName } = await hostOrch.createAndStartMcServer({
        slug,
        role: 'game',
        image: imageRef,
        serverType,
        version,
        memoryMb,
        maxPlayers,
        motd,
        networkName: targetHost.networkName || DEFAULT_NETWORK_NAME,
        volumeName,
        forwardingSecret: coreStack.forwardingSecret,
        autoStart,
        hostPort: publishedHostPort,
        nodeBridgeJar,
        nodeBridgeConfigYml,
      });
      emitProvisionProgress(operationId, slug, 'container', 'done', `Container ${containerName} ${autoStart ? 'started' : 'created'} on ${targetHost.name}`);

      const registerHost = isRemoteFromVelocity ? targetHost.advertiseHost : containerName;
      const registerPort = isRemoteFromVelocity && publishedHostPort ? publishedHostPort : 25565;
      const advertiseAddress = `${registerHost}:${registerPort}`;

      // Register live on Velocity and persist into velocity.toml
      let velocityRegistered = false;
      emitProvisionProgress(operationId, slug, 'velocity', 'running', `Registering ${slug} (${advertiseAddress}) on Velocity proxy...`);
      if (bridgeManager.isConnected()) {
        const regRes = await bridgeManager
          .callRpc('server.register', {
            name: slug,
            host: registerHost,
            port: registerPort,
          })
          .catch(() => null);
        velocityRegistered = Boolean(regRes?.ok);
        await syncVelocityTomlServer(slug, advertiseAddress);
      }
      emitProvisionProgress(
        operationId,
        slug,
        'velocity',
        velocityRegistered ? 'done' : 'pending',
        velocityRegistered
          ? `Registered ${slug} -> ${advertiseAddress} on Velocity`
          : `Queued ${slug} (${advertiseAddress}) for Velocity registration when bridge connects`
      );

      const now = Date.now();
      const { node, messages } = engine.registerManagedBackend({
        id: slug,
        name: slug,
        host: registerHost,
        port: registerPort,
        maxPlayers,
        role: 'game',
        container: {
          role: 'game',
          containerName,
          containerId,
          volumeName,
          image: imageRef,
          serverType,
          version,
          memoryMb,
          autoStart,
          state: autoStart ? 'running' : 'stopped',
          velocityRegistered,
          lastError: null,
          createdAt: now,
          hostId: targetHost.id,
          hostName: targetHost.name,
          hostPort: publishedHostPort,
          advertiseAddress,
        },
        portal: portalMeta,
      });

      const nextBackends = engine.getPersistedSnapshot().backends.map((b) =>
        b.id === slug
          ? { ...b, bridgeToken: nodeBridgeToken, bridgeTokenCreatedAt: now }
          : b
      );
      persistedConfig =
        (await updatePersistedProxyAndBackends({ backends: nextBackends })) ?? persistedConfig;

      // If created from an archived volume, remove it from the archived list now that it is active
      if (rawExistingVol) {
        persistedConfig = (await removeArchivedVolume(volumeName)) ?? persistedConfig;
        messages.push(engine.setArchivedVolumes(persistedConfig?.archivedVolumes ?? []));
      }

      const initialBridgeStatus = nodeBridgeManager.getStatusSnapshot(
        slug,
        maskBridgeToken(nodeBridgeToken),
        latestNodeBridgeVersion
      );
      messages.push(...engine.setNodeBridgeStatus(slug, initialBridgeStatus).messages);
      messages.push(engine.setHosts(getPublicHostsSnapshot()));
      broadcastAll(msgsOr(messages));
      emitProvisionProgress(operationId, slug, 'complete', 'done', `${displayName} is ready on ${targetHost.name}`);

      res.status(201).json({
        ok: true,
        node: engine.getBackendById(slug) ?? node,
        velocityRegistered,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create Minecraft server';
      emitProvisionProgress(operationId, 'server', 'error', 'error', message);
      res.status(400).json({ error: message });
    }
  });

  function msgsOr<T>(arr: T[]): T[] {
    return arr;
  }

  app.post('/api/servers/:id/container/:action', requireAuth, async (req, res) => {
    const id = req.params.id;
    const action = req.params.action;
    if (action !== 'start' && action !== 'stop' && action !== 'restart') {
      res.status(400).json({ error: 'Invalid container action' });
      return;
    }
    const target = engine.getBackendById(id);
    if (!target || !target.container) {
      res.status(404).json({ error: 'Managed server container not found' });
      return;
    }
    const hostOrch = getOrchestrator(target.container.hostId || 'local');
    try {
      const intermediate = action === 'stop' ? 'stopping' : 'starting';
      broadcastAll(engine.updateBackendContainerState(id, intermediate));

      if (action === 'start') {
        await hostOrch.startContainer(target.container.containerName);
      } else if (action === 'stop') {
        await hostOrch.stopContainer(target.container.containerName);
      } else {
        await hostOrch.restartContainer(target.container.containerName);
      }

      const nextState = action === 'stop' ? 'stopped' : 'running';
      const msgs = engine.updateBackendContainerState(id, nextState, { lastError: null });
      const updatedNode = engine.getBackendById(id);
      if (updatedNode?.container) {
        persistedConfig =
          (await updateBackendMeta(id, { container: updatedNode.container })) ?? persistedConfig;
      }
      const evt = engine.addEvent(
        'node',
        action === 'stop' ? 'warning' : 'success',
        `Container ${target.name} ${action === 'start' ? 'started' : action === 'stop' ? 'stopped' : 'restarted'}`
      );
      broadcastAll([...msgs, { type: 'event:new', payload: evt }]);
      res.json({ ok: true, node: updatedNode });
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to ${action} container`;
      const actualState = await hostOrch.inspectContainerState(target.container.containerName);
      broadcastAll(engine.updateBackendContainerState(id, actualState, { lastError: message }));
      res.status(500).json({ error: message });
    }
  });

  app.delete('/api/servers/:id', requireAuth, async (req, res) => {
    const id = req.params.id;
    const target = engine.getBackendById(id);
    if (!target) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (target.role === 'lobby' || id === (persistedConfig?.coreStack?.lobbyId || 'lobby')) {
      res.status(403).json({
        error: 'The Paper lobby server is required and cannot be removed. Use Stop or Restart instead.',
      });
      return;
    }

    const keepVolume = req.body?.keepVolume !== false;
    const evacuatePlayers = req.body?.evacuatePlayers !== false;
    const lobbyId = persistedConfig?.coreStack?.lobbyId || 'lobby';

    try {
      // Evacuate connected players to lobby before removing container
      if (evacuatePlayers && bridgeManager.isConnected()) {
        const playersOnServer = engine
          .getState()
          .players.filter((p) => p.server.toLowerCase() === target.name.toLowerCase());
        for (const p of playersOnServer) {
          await bridgeManager
            .callRpc('player.send', { uuid: p.uuid, username: p.username, server: lobbyId })
            .catch(() => undefined);
        }
      }

      // Unregister live on Velocity and remove from velocity.toml
      if (bridgeManager.isConnected()) {
        await bridgeManager
          .callRpc('server.unregister', { name: target.name })
          .catch(() => undefined);
        await removeVelocityTomlServer(target.name);
      }

      // Remove container (and either archive or delete its named volume) on the owning host
      if (target.container) {
        const ownerHost = getHostConfig(target.container.hostId || 'local');
        const ownerOrch = getOrchestrator(ownerHost.id);
        if (ownerOrch.getLastStatus().available) {
          await ownerOrch.removeContainer(target.container.containerName);
          if (!keepVolume) {
            await ownerOrch.removeVolume(target.container.volumeName);
          }
        }
        if (keepVolume && target.container.serverType !== 'VELOCITY') {
          const archived: ArchivedVolume = {
            volumeName: target.container.volumeName,
            serverId: target.id,
            displayName: target.portal?.displayName || target.name,
            serverType: target.container.serverType,
            version: target.container.version,
            archivedAt: Date.now(),
            hostId: ownerHost.id,
            hostName: ownerHost.name,
          };
          persistedConfig = (await addArchivedVolume(archived)) ?? persistedConfig;
        }
      }

      const { messages } = engine.removeBackendServer(id);
      nodeBridgeManager.disconnectNode(id, 'Managed server removed from CraftMatrix');
      nodeRestartedSinceLastCheck.delete(id);
      reconciledNodeMismatchKeys.delete(id);
      await deleteNodePluginsStorage(id);

      persistedConfig =
        (await updatePersistedProxyAndBackends({
          backends: engine.getPersistedSnapshot().backends,
        })) ?? persistedConfig;

      const finalMsgs: WsServerMessage[] = [
        ...messages,
        { type: 'portals:updated', payload: engine.buildPortalsList() },
        engine.setArchivedVolumes(persistedConfig?.archivedVolumes ?? []),
        engine.setHosts(getPublicHostsSnapshot()),
      ];
      broadcastAll(finalMsgs);
      res.json({ ok: true, keptVolume: keepVolume });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to remove managed server',
      });
    }
  });

  // Archived volumes management
  app.get('/api/volumes/archived', requireAuth, (_req, res) => {
    res.json({ volumes: persistedConfig?.archivedVolumes ?? [] });
  });

  app.delete('/api/volumes/archived/:volumeName', requireAuth, async (req, res) => {
    try {
      const volumeName = validateVolumeName(req.params.volumeName);
      const archived = (persistedConfig?.archivedVolumes ?? []).find((v) => v.volumeName === volumeName);
      const ownerOrch = getOrchestrator(archived?.hostId || 'local');
      if (ownerOrch.getLastStatus().available) {
        await ownerOrch.removeVolume(volumeName);
      }
      persistedConfig = (await removeArchivedVolume(volumeName)) ?? persistedConfig;
      const msg = engine.setArchivedVolumes(persistedConfig?.archivedVolumes ?? []);
      broadcast(msg);
      res.json({ ok: true, volumes: persistedConfig?.archivedVolumes ?? [] });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete archived volume',
      });
    }
  });

  // Portal Registry API (read-only least-privilege catalog for future lobby dynamic portals)
  const requirePortalReadAuth: express.RequestHandler = (req, res, next) => {
    const authCtx = getAuthContext(req);
    if (authCtx) {
      next();
      return;
    }
    const bearer = extractBearerToken(req.headers.authorization);
    const configuredKey = persistedConfig?.portalApi?.apiKey;
    const enabled = persistedConfig?.portalApi?.enabled ?? true;
    if (enabled && bearer && configuredKey) {
      const a = crypto.createHash('sha256').update(bearer, 'utf8').digest();
      const b = crypto.createHash('sha256').update(configuredKey, 'utf8').digest();
      if (crypto.timingSafeEqual(a, b)) {
        next();
        return;
      }
    }
    res.status(401).json({ error: 'Valid admin session or Portal API key required' });
  };

  app.get('/api/portals', requirePortalReadAuth, (req, res) => {
    const includeDisabled = req.query.includeDisabled === 'true';
    const allPortals = engine.buildPortalsList();
    const portals = includeDisabled ? allPortals : allPortals.filter((p) => p.enabled);
    res.json({
      schemaVersion: 1,
      lobbyId: persistedConfig?.coreStack?.lobbyId || 'lobby',
      updatedAt: Date.now(),
      portals,
    });
  });

  app.put('/api/portals/config', requireAuth, async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      persistedConfig = (await updatePortalApiConfig({ enabled })) ?? persistedConfig;
      const status = buildPortalApiStatus();
      broadcast(engine.setPortalApiInfo(status));
      res.json({ ok: true, portalApi: status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update Portal API config' });
    }
  });

  app.post('/api/portals/key/reveal', requireAuth, (_req, res) => {
    const key = persistedConfig?.portalApi?.apiKey;
    if (!key) {
      res.status(404).json({ error: 'Portal API key not configured' });
      return;
    }
    res.json({ apiKey: key, endpointPath: '/api/portals' });
  });

  app.post('/api/portals/key/rotate', requireAuth, async (_req, res) => {
    persistedConfig = (await rotatePortalApiKey()) ?? persistedConfig;
    const status = buildPortalApiStatus();
    broadcast(engine.setPortalApiInfo(status));
    res.json({
      ok: true,
      portalApi: status,
      apiKey: persistedConfig?.portalApi?.apiKey || '',
    });
  });

  app.put('/api/portals/:serverId', requireAuth, async (req, res) => {
    const serverId = req.params.serverId;
    const target = engine.getBackendById(serverId);
    if (!target || target.role === 'lobby') {
      res.status(404).json({ error: 'Portal server not found' });
      return;
    }
    const prev = target.portal ?? {
      enabled: true,
      displayName: target.name,
      description: '',
      iconHint: 'GRASS_BLOCK',
      category: 'Survival',
      sortOrder: 0,
    };
    const nextPortal: PortalMetadata = {
      enabled: req.body?.enabled !== undefined ? Boolean(req.body.enabled) : prev.enabled,
      displayName:
        req.body?.displayName !== undefined
          ? String(req.body.displayName).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 48) || prev.displayName
          : prev.displayName,
      description:
        req.body?.description !== undefined
          ? String(req.body.description).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 160)
          : prev.description,
      iconHint:
        req.body?.iconHint !== undefined
          ? String(req.body.iconHint).replace(/[^A-Z0-9_]/gi, '').toUpperCase().slice(0, 40) || prev.iconHint
          : prev.iconHint,
      category:
        req.body?.category !== undefined
          ? String(req.body.category).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 32) || prev.category
          : prev.category,
      sortOrder:
        req.body?.sortOrder !== undefined && Number.isFinite(Number(req.body.sortOrder))
          ? Math.trunc(Number(req.body.sortOrder))
          : prev.sortOrder,
    };
    const msgs = engine.updateBackendPortalMeta(serverId, nextPortal);
    persistedConfig = (await updateBackendMeta(serverId, { portal: nextPortal })) ?? persistedConfig;
    broadcastAll(msgs);
    res.json({ ok: true, portals: engine.buildPortalsList() });
  });

  app.get('/api/config/backup', requireAuth, (_req, res) => {
    if (!persistedConfig) {
      res.status(409).json({ error: 'Initial setup required' });
      return;
    }
    const backup = buildConfigBackup(persistedConfig);
    const dateSlug = new Date(backup.exportedAt).toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="craftmatrix-backup-${dateSlug}.json"`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(backup, null, 2));
  });

  app.post('/api/config/restore', requireAuth, async (req, res) => {
    try {
      const normalized = await validateAndNormalizeBackup(req.body, validateTargetHost);
      const updatedConfig = await updatePersistedProxyAndBackends({
        proxy: normalized.proxy,
        backends: normalized.backends,
      });
      if (!updatedConfig) {
        res.status(409).json({ error: 'Initial setup required' });
        return;
      }
      persistedConfig = updatedConfig;

      const { messages } = engine.applyRestoredConfig(normalized);
      syncAllNodeBridgeStatuses();
      telemetryScheduler.configure({
        intervalMs: normalized.proxy?.probeIntervalMs ?? 5_000,
        minIntervalMs: 5_000,
      });

      broadcastAll(messages);
      if (normalized.proxy || normalized.backends.length > 0) {
        if (engine.getStatus() !== 'paused') {
          await telemetryScheduler.resume(true);
        } else {
          await telemetryScheduler.triggerNow({ allowTargetSwitchBurst: true });
        }
      }

      res.json({
        ok: true,
        state: engine.getState(),
        restoredBackends: normalized.backends.length,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid configuration backup file',
      });
    }
  });

  // SQLite latency & statistics storage endpoints
  app.get('/api/stats/storage', requireAuth, (_req, res) => {
    try {
      const cfg = getStorageConfig();
      res.json(statsDb.getStorageStats(cfg));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect SQLite statistics database',
      });
    }
  });

  app.put('/api/stats/storage', requireAuth, async (req, res) => {
    try {
      const rawEnabled = req.body?.sqliteEnabled;
      const rawRetention = req.body?.retentionHours;
      const patch: { sqliteEnabled?: boolean; retentionHours?: number } = {};

      if (rawEnabled !== undefined) {
        if (typeof rawEnabled !== 'boolean') {
          res.status(400).json({ error: 'sqliteEnabled must be a boolean' });
          return;
        }
        patch.sqliteEnabled = rawEnabled;
      }

      if (rawRetention !== undefined) {
        const parsed = Number(rawRetention);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) {
          res.status(400).json({ error: 'retentionHours must be between 1 and 720 hours' });
          return;
        }
        patch.retentionHours = Math.trunc(parsed);
      }

      const updated = await updateTelemetryStorageConfig(patch);
      if (!updated) {
        res.status(409).json({ error: 'Initial setup required' });
        return;
      }
      persistedConfig = updated;
      const nextCfg = normalizeTelemetryStorage(updated.telemetryStorage);
      engine.setTelemetryStorageConfig(nextCfg);

      if (nextCfg.sqliteEnabled) {
        pruneStatsIfEnabled();
      }

      const evt = engine.addEvent(
        'proxy',
        'info',
        nextCfg.sqliteEnabled
          ? `SQLite telemetry storage enabled (${nextCfg.retentionHours}h retention)`
          : 'SQLite telemetry storage paused — using live 1-minute in-memory buffer only'
      );
      broadcast({ type: 'state:init', payload: engine.getState() });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        telemetryStorage: nextCfg,
        stats: statsDb.getStorageStats(nextCfg),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update SQLite storage settings',
      });
    }
  });

  app.get('/api/stats/latency', requireAuth, (req, res) => {
    try {
      const rawServerId = typeof req.query.serverId === 'string' ? req.query.serverId.trim() : 'all';
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawServerId)) {
        res.status(400).json({ error: 'Invalid serverId parameter' });
        return;
      }

      if (
        rawServerId !== 'all' &&
        rawServerId !== '__proxy__' &&
        !engine.hasBackend(rawServerId)
      ) {
        res.status(404).json({ error: 'Server not found' });
        return;
      }

      const rawRange = Number(req.query.rangeMinutes ?? 60);
      const rangeMinutes = Number.isFinite(rawRange)
        ? Math.min(Math.max(Math.trunc(rawRange), 1), 10_080)
        : 60;

      const cfg = getStorageConfig();
      if (!cfg.sqliteEnabled) {
        const sinceTs = Date.now() - rangeMinutes * 60_000;
        const points =
          rawServerId === 'all' || rawServerId === '__proxy__'
            ? engine.getLatencyHistory().filter((p) => p.timestamp >= sinceTs)
            : [];
        const avgMs =
          points.length > 0
            ? Math.round((points.reduce((sum, p) => sum + p.avgMs, 0) / points.length) * 10) / 10
            : 0;
        const minMs = points.length > 0 ? Math.min(...points.map((p) => p.avgMs)) : 0;
        const maxMs = points.length > 0 ? Math.max(...points.map((p) => p.avgMs)) : 0;
        const sorted = [...points].map((p) => p.avgMs).sort((a, b) => a - b);
        const p95Ms =
          sorted.length > 0 ? sorted[Math.floor((sorted.length - 1) * 0.95)] : 0;

        res.json({
          serverId: rawServerId,
          rangeMinutes,
          points,
          summary: {
            avgMs,
            minMs,
            maxMs,
            p95Ms,
            sampleCount: points.length,
          },
        });
        return;
      }

      const result = statsDb.queryLatencySeries({
        serverId: rawServerId,
        rangeMinutes,
        maxPoints: 120,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query latency history',
      });
    }
  });

  app.get('/api/stats/memory', requireAuth, (req, res) => {
    try {
      const rawServerId =
        typeof req.query.serverId === 'string' && req.query.serverId.trim()
          ? req.query.serverId.trim()
          : '';
      if (!rawServerId || !/^[a-zA-Z0-9_-]{1,64}$/.test(rawServerId)) {
        res.status(400).json({ error: 'Invalid serverId parameter' });
        return;
      }

      const rawRange = Number(req.query.rangeMinutes ?? 15);
      const rangeMinutes = Number.isFinite(rawRange)
        ? Math.min(Math.max(Math.trunc(rawRange), 1), 10_080)
        : 15;

      const storageCfg = getStorageConfig();
      if (!storageCfg.sqliteEnabled) {
        const sinceTs = Date.now() - rangeMinutes * 60_000;
        const points = (liveMemoryBuffers.get(rawServerId) ?? []).filter(
          (p) => p.timestamp >= sinceTs
        );
        const avgUsedMb =
          points.length > 0
            ? Math.round((points.reduce((sum, p) => sum + p.usedMb, 0) / points.length) * 10) / 10
            : 0;
        const minUsedMb = points.length > 0 ? Math.min(...points.map((p) => p.usedMb)) : 0;
        const peakUsedMb = points.length > 0 ? Math.max(...points.map((p) => p.usedMb)) : 0;
        const maxMb = points.length > 0 ? Math.max(...points.map((p) => p.maxMb)) : 0;
        const avgPercent =
          maxMb > 0 ? Math.min(100, Math.round((avgUsedMb / maxMb) * 1000) / 10) : 0;

        res.json({
          serverId: rawServerId,
          rangeMinutes,
          points,
          summary: {
            avgUsedMb,
            minUsedMb,
            peakUsedMb,
            maxMb,
            avgPercent,
            sampleCount: points.length,
          },
        });
        return;
      }

      const result = statsDb.queryMemorySeries({
        serverId: rawServerId,
        rangeMinutes,
        maxPoints: 120,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query memory history',
      });
    }
  });

  app.delete('/api/stats/latency', requireAuth, (req, res) => {
    try {
      const rawServerId =
        typeof req.query.serverId === 'string' && req.query.serverId.trim()
          ? req.query.serverId.trim()
          : 'all';
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawServerId)) {
        res.status(400).json({ error: 'Invalid serverId parameter' });
        return;
      }

      const deleted = statsDb.clearLatencyHistory(rawServerId);
      if (rawServerId === 'all' || rawServerId === '__proxy__') {
        engine.hydrateLatencyHistory([]);
        broadcast({ type: 'state:init', payload: engine.getState() });
      }
      const evt = engine.addEvent(
        'proxy',
        'warning',
        rawServerId === 'all'
          ? `Cleared all stored SQLite latency history (${deleted} sample${deleted === 1 ? '' : 's'})`
          : `Cleared SQLite latency history for "${rawServerId}" (${deleted} sample${deleted === 1 ? '' : 's'})`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        deleted,
        stats: statsDb.getStorageStats(getStorageConfig()),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear SQLite latency history',
      });
    }
  });

  // SQLite console log history & retention settings endpoints
  app.get('/api/stats/logs/storage', requireAuth, (_req, res) => {
    try {
      flushPendingLogs();
      res.json(statsDb.getLogStorageStats(getLogStorageConfig()));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect SQLite log storage',
      });
    }
  });

  app.put('/api/stats/logs/storage', requireAuth, async (req, res) => {
    try {
      flushPendingLogs();
      const patch: Partial<{
        enabled: boolean;
        mode: 'size' | 'age' | 'count';
        maxSizeMb: number;
        maxAgeHours: number;
        maxEntries: number;
      }> = {};

      if (req.body?.enabled !== undefined) {
        if (typeof req.body.enabled !== 'boolean') {
          res.status(400).json({ error: 'enabled must be a boolean' });
          return;
        }
        patch.enabled = req.body.enabled;
      }

      if (req.body?.mode !== undefined) {
        if (!['size', 'age', 'count'].includes(req.body.mode)) {
          res.status(400).json({ error: 'mode must be "size", "age", or "count"' });
          return;
        }
        patch.mode = req.body.mode;
      }

      if (req.body?.maxSizeMb !== undefined) {
        const parsed = Number(req.body.maxSizeMb);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 1024) {
          res.status(400).json({ error: 'maxSizeMb must be between 1 and 1024 MB' });
          return;
        }
        patch.maxSizeMb = Math.trunc(parsed);
      }

      if (req.body?.maxAgeHours !== undefined) {
        const parsed = Number(req.body.maxAgeHours);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 8760) {
          res.status(400).json({ error: 'maxAgeHours must be between 1 and 8760 hours' });
          return;
        }
        patch.maxAgeHours = Math.trunc(parsed);
      }

      if (req.body?.maxEntries !== undefined) {
        const parsed = Number(req.body.maxEntries);
        if (!Number.isFinite(parsed) || parsed < 500 || parsed > 1_000_000) {
          res.status(400).json({ error: 'maxEntries must be between 500 and 1,000,000 entries' });
          return;
        }
        patch.maxEntries = Math.trunc(parsed);
      }

      const updated = await updateLogStorageConfig(patch);
      if (!updated) {
        res.status(409).json({ error: 'Initial setup required' });
        return;
      }
      persistedConfig = updated;
      const nextCfg = normalizeLogStorage(updated.logStorage);
      engine.setLogStorageConfig(nextCfg);

      if (nextCfg.enabled) {
        pruneLogsIfEnabled();
      } else {
        pendingLogInserts = [];
      }

      const policyLabel =
        nextCfg.mode === 'size'
          ? `${nextCfg.maxSizeMb} MB max size`
          : nextCfg.mode === 'age'
          ? `${nextCfg.maxAgeHours}h max age`
          : `${nextCfg.maxEntries.toLocaleString()} max entries`;

      const evt = engine.addEvent(
        'proxy',
        'info',
        nextCfg.enabled
          ? `SQLite console log history enabled (${policyLabel})`
          : 'SQLite console log persistence paused — keeping 250 lines in memory only'
      );
      broadcast({ type: 'state:init', payload: engine.getState() });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        logStorage: nextCfg,
        stats: statsDb.getLogStorageStats(nextCfg),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update log storage settings',
      });
    }
  });

  app.get('/api/stats/logs', requireAuth, (req, res) => {
    try {
      flushPendingLogs();
      const targetId =
        typeof req.query.targetId === 'string' && req.query.targetId.trim()
          ? req.query.targetId.trim()
          : '__proxy__';
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(targetId)) {
        res.status(400).json({ error: 'Invalid targetId parameter' });
        return;
      }
      if (targetId !== '__proxy__' && !engine.hasBackend(targetId)) {
        res.status(404).json({ error: 'Server not found' });
        return;
      }
      const rawLimit = Number(req.query.limit ?? 250);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), 1000)
        : 250;
      const rawBeforeTs =
        typeof req.query.beforeTs === 'string' && req.query.beforeTs.trim()
          ? Number(req.query.beforeTs)
          : undefined;
      const beforeTs =
        rawBeforeTs !== undefined && Number.isFinite(rawBeforeTs) ? rawBeforeTs : undefined;

      res.json(statsDb.queryLogHistory({ targetId, beforeTs, limit }));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query persisted log history',
      });
    }
  });

  app.get('/api/alerts/email/config', requireAuth, (_req, res) => {
    const cfg = persistedConfig?.emailAlerts ?? DEFAULT_EMAIL_ALERT_CONFIG;
    res.json({
      config: toPublicEmailAlertConfig(cfg),
    });
  });

  app.put('/api/alerts/email/config', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as Omit<EmailAlertUpdatePayload, 'recipients'> & {
        recipients?: string | string[];
      };
      const { recipients: rawRecipients, ...restBody } = body;
      const recipientTokens = Array.isArray(rawRecipients)
        ? rawRecipients.map((r) => String(r ?? '').trim()).filter(Boolean)
        : typeof rawRecipients === 'string'
        ? rawRecipients
            .split(/[,;\n]+/)
            .map((r) => r.trim())
            .filter(Boolean)
        : null;

      if (recipientTokens !== null) {
        const invalid = recipientTokens.find((addr) => !isValidEmailAddress(addr));
        if (invalid) {
          res.status(400).json({ error: `Invalid recipient email address: "${invalid}"` });
          return;
        }
      }

      if (restBody.fromEmail !== undefined && String(restBody.fromEmail).trim() !== '') {
        if (!isValidEmailAddress(String(restBody.fromEmail))) {
          res.status(400).json({ error: 'Invalid "From" email address.' });
          return;
        }
      }

      if (restBody.port !== undefined) {
        const portNum = Number(restBody.port);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          res.status(400).json({ error: 'SMTP port must be an integer between 1 and 65535.' });
          return;
        }
      }

      const patch: EmailAlertUpdatePayload = {
        ...restBody,
        ...(rawRecipients !== undefined ? { recipients: normalizeRecipientList(rawRecipients) } : {}),
      };

      const currentAlerts = normalizeEmailAlertConfig(persistedConfig?.emailAlerts);
      const candidateAlerts = normalizeEmailAlertConfig({
        ...currentAlerts,
        ...patch,
        password: patch.clearPassword
          ? ''
          : typeof patch.password === 'string' && patch.password.length > 0
          ? patch.password
          : currentAlerts.password,
        categories: patch.categories
          ? {
              ...currentAlerts.categories,
              ...patch.categories,
            }
          : currentAlerts.categories,
      });

      if (candidateAlerts.enabled) {
        if (!candidateAlerts.host) {
          res.status(400).json({ error: 'SMTP host is required when email alerts are enabled.' });
          return;
        }
        if (!isValidEmailAddress(candidateAlerts.fromEmail)) {
          res.status(400).json({ error: 'A valid "From" email address is required when alerts are enabled.' });
          return;
        }
        if (candidateAlerts.recipients.length === 0) {
          res.status(400).json({ error: 'Add at least one recipient email address when alerts are enabled.' });
          return;
        }
      }

      const nextPersisted = await updateEmailAlertConfig(patch);
      if (!nextPersisted) {
        res.status(409).json({ error: 'Initial setup has not been completed yet.' });
        return;
      }

      persistedConfig = nextPersisted;
      const savedAlerts = normalizeEmailAlertConfig(nextPersisted.emailAlerts);

      const evt = engine.addEvent(
        'proxy',
        'info',
        savedAlerts.enabled
          ? `Updated SMTP email alert settings (relay: ${savedAlerts.host}:${savedAlerts.port}, ${savedAlerts.recipients.length} recipient${savedAlerts.recipients.length === 1 ? '' : 's'})`
          : 'Disabled SMTP email alerts'
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        config: toPublicEmailAlertConfig(savedAlerts),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update email alert settings',
      });
    }
  });

  app.post('/api/alerts/email/test', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as Omit<EmailAlertUpdatePayload, 'recipients'> & {
        recipients?: string | string[];
      };
      const { recipients: rawRecipients, ...restBody } = body;
      if (rawRecipients !== undefined) {
        const tokens = Array.isArray(rawRecipients)
          ? rawRecipients.map((r) => String(r ?? '').trim()).filter(Boolean)
          : typeof rawRecipients === 'string'
          ? rawRecipients
              .split(/[,;\n]+/)
              .map((r) => r.trim())
              .filter(Boolean)
          : [];
        const invalid = tokens.find((addr) => !isValidEmailAddress(addr));
        if (invalid) {
          res.status(400).json({ ok: false, message: `Invalid recipient email address: "${invalid}"` });
          return;
        }
      }

      const hasOverride = Object.keys(body).length > 0;
      const result = await emailAlertService.sendTestEmail(
        hasOverride
          ? {
              ...restBody,
              ...(rawRecipients !== undefined
                ? { recipients: normalizeRecipientList(rawRecipients) }
                : {}),
            }
          : undefined
      );

      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to send test email',
      });
    }
  });

  app.get('/api/alerts/email/history', requireAuth, (req, res) => {
    try {
      const rawLimit = Number(req.query.limit ?? EMAIL_HISTORY_MAX_ENTRIES);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), EMAIL_HISTORY_MAX_ENTRIES)
        : EMAIL_HISTORY_MAX_ENTRIES;
      res.json({
        entries: statsDb.getEmailAlertHistory(limit),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load email delivery history',
      });
    }
  });

  app.delete('/api/alerts/email/history', requireAuth, (_req, res) => {
    try {
      const deleted = statsDb.clearEmailAlertHistory();
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear email delivery history',
      });
    }
  });

  // ---- Web Push Notification Routes (iPhone Home Screen PWA & browsers) ----

  app.get('/api/alerts/push/config', requireAuth, async (_req, res) => {
    try {
      const cfg = await notificationService.ensureVapidKeys();
      res.json({
        config: toPublicPushAlertsConfig(cfg),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load push notification settings',
      });
    }
  });

  app.put('/api/alerts/push/config', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        enabled?: boolean;
        vapidSubject?: string;
        sendRecovery?: boolean;
        categories?: Record<string, boolean>;
      };
      if (body.vapidSubject !== undefined) {
        const subject = String(body.vapidSubject).trim();
        if (subject && !subject.startsWith('mailto:') && !subject.startsWith('https://')) {
          res.status(400).json({
            error: 'Contact subject must start with mailto: or https://.',
          });
          return;
        }
      }

      await notificationService.ensureVapidKeys();
      const nextPersisted = await updatePushAlertsConfig({
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(typeof body.sendRecovery === 'boolean' ? { sendRecovery: body.sendRecovery } : {}),
        ...(body.vapidSubject !== undefined ? { vapidSubject: String(body.vapidSubject) } : {}),
        ...(body.categories && typeof body.categories === 'object'
          ? { categories: body.categories }
          : {}),
      });
      if (!nextPersisted) {
        res.status(409).json({ error: 'Initial setup has not been completed yet.' });
        return;
      }
      persistedConfig = nextPersisted;
      const saved = normalizePushAlertsConfig(nextPersisted.pushAlerts);
      res.json({
        ok: true,
        config: toPublicPushAlertsConfig(saved),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update push notification settings',
      });
    }
  });

  app.post('/api/alerts/push/subscribe', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        deviceName?: string;
        subscription?: {
          endpoint?: string;
          keys?: {
            p256dh?: string;
            auth?: string;
          };
        };
      };
      const sub = body.subscription;
      const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
      const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
      const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

      if (!endpoint || !p256dh || !authKey) {
        res.status(400).json({ error: 'Invalid browser push subscription payload.' });
        return;
      }

      await validatePushEndpointUrl(endpoint);
      await notificationService.ensureVapidKeys();

      const deviceName =
        typeof body.deviceName === 'string' && body.deviceName.trim()
          ? body.deviceName.trim().slice(0, 64)
          : 'My Device';
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 200);

      const saved = await upsertPushSubscription({
        deviceName,
        endpoint,
        p256dh,
        auth: authKey,
        userAgent,
      });
      if (!saved) {
        res.status(409).json({ error: 'Initial setup has not been completed yet.' });
        return;
      }
      persistedConfig = saved.config;
      const nextCfg = normalizePushAlertsConfig(saved.config.pushAlerts);

      const evt = engine.addEvent(
        'proxy',
        'info',
        `Subscribed push notification device "${saved.subscription.deviceName}"`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        deviceId: saved.subscription.id,
        config: toPublicPushAlertsConfig(nextCfg),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to subscribe device for push notifications',
      });
    }
  });

  app.patch('/api/alerts/push/devices/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const deviceName = String((req.body as { deviceName?: string })?.deviceName || '').trim();
      if (!deviceName) {
        res.status(400).json({ error: 'Device name is required.' });
        return;
      }
      const nextPersisted = await renamePushSubscription(id, deviceName);
      if (!nextPersisted) {
        res.status(404).json({ error: 'Subscribed device not found.' });
        return;
      }
      persistedConfig = nextPersisted;
      res.json({
        ok: true,
        config: toPublicPushAlertsConfig(normalizePushAlertsConfig(nextPersisted.pushAlerts)),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to rename push device',
      });
    }
  });

  app.delete('/api/alerts/push/devices/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const nextPersisted = await removePushSubscription(id);
      if (!nextPersisted) {
        res.status(404).json({ error: 'Subscribed device not found.' });
        return;
      }
      persistedConfig = nextPersisted;
      res.json({
        ok: true,
        config: toPublicPushAlertsConfig(normalizePushAlertsConfig(nextPersisted.pushAlerts)),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to remove push device',
      });
    }
  });

  app.post('/api/alerts/push/devices/:id/test', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const result = await notificationService.sendTestPushToDevice(id);
      res.status(result.ok ? 200 : 400).json({
        ...result,
        config: toPublicPushAlertsConfig(
          normalizePushAlertsConfig(persistedConfig?.pushAlerts)
        ),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to send test push notification',
      });
    }
  });

  // ---- Webhook Alert Routes (Discord & Generic JSON) ----

  app.get('/api/alerts/webhooks/config', requireAuth, (_req, res) => {
    const cfg = persistedConfig?.webhookAlerts ?? DEFAULT_WEBHOOK_ALERTS_CONFIG;
    res.json({
      config: toPublicWebhookAlertsConfig(cfg),
    });
  });

  app.put('/api/alerts/webhooks/config', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        enabled?: boolean;
        sendRecovery?: boolean;
        categories?: Record<string, boolean>;
      };
      const nextPersisted = await updateWebhookAlertsConfig({
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(typeof body.sendRecovery === 'boolean' ? { sendRecovery: body.sendRecovery } : {}),
        ...(body.categories && typeof body.categories === 'object'
          ? { categories: body.categories }
          : {}),
      });
      if (!nextPersisted) {
        res.status(409).json({ error: 'Initial setup has not been completed yet.' });
        return;
      }
      persistedConfig = nextPersisted;
      const saved = normalizeWebhookAlertsConfig(nextPersisted.webhookAlerts);
      res.json({
        ok: true,
        config: toPublicWebhookAlertsConfig(saved),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update webhook settings',
      });
    }
  });

  app.post('/api/alerts/webhooks/endpoints', requireAuth, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        name?: string;
        url?: string;
        format?: 'discord' | 'json';
        enabled?: boolean;
        secret?: string;
      };
      const name = String(body.name || '').trim();
      const rawUrl = String(body.url || '').trim();
      const format: 'discord' | 'json' = body.format === 'discord' ? 'discord' : 'json';
      if (!name) {
        res.status(400).json({ error: 'Webhook name is required.' });
        return;
      }
      if (!rawUrl) {
        res.status(400).json({ error: 'Webhook URL is required.' });
        return;
      }
      const validated = await validateWebhookUrl(rawUrl, format);

      const created = await createWebhookEndpoint({
        name,
        url: validated.toString(),
        format,
        enabled: body.enabled !== false,
        secret: format === 'json' && typeof body.secret === 'string' ? body.secret : '',
      });
      if (!created) {
        res.status(409).json({ error: 'Initial setup has not been completed yet.' });
        return;
      }
      persistedConfig = created.config;
      const saved = normalizeWebhookAlertsConfig(created.config.webhookAlerts);
      res.status(201).json({
        ok: true,
        endpointId: created.endpoint.id,
        config: toPublicWebhookAlertsConfig(saved),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create webhook endpoint',
      });
    }
  });

  app.put('/api/alerts/webhooks/endpoints/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const body = (req.body || {}) as {
        name?: string;
        url?: string;
        format?: 'discord' | 'json';
        enabled?: boolean;
        secret?: string;
        clearSecret?: boolean;
      };
      const current = normalizeWebhookAlertsConfig(persistedConfig?.webhookAlerts);
      const existing = current.endpoints.find((e) => e.id === id);
      if (!existing) {
        res.status(404).json({ error: 'Webhook endpoint not found.' });
        return;
      }

      const nextFormat: 'discord' | 'json' =
        body.format === 'discord' ? 'discord' : body.format === 'json' ? 'json' : existing.format;
      let nextUrl: string | undefined;
      if (body.url !== undefined && body.url.trim() !== '') {
        const validated = await validateWebhookUrl(body.url.trim(), nextFormat);
        nextUrl = validated.toString();
      } else if (body.format !== undefined && body.format !== existing.format) {
        await validateWebhookUrl(existing.url, nextFormat);
      }

      const updated = await updateWebhookEndpoint(id, {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(nextUrl !== undefined ? { url: nextUrl } : {}),
        ...(body.format !== undefined ? { format: nextFormat } : {}),
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(nextFormat === 'discord'
          ? { clearSecret: true }
          : body.clearSecret
          ? { clearSecret: true }
          : typeof body.secret === 'string' && body.secret.length > 0
          ? { secret: body.secret }
          : {}),
      });
      if (!updated) {
        res.status(404).json({ error: 'Webhook endpoint not found.' });
        return;
      }
      persistedConfig = updated.config;
      res.json({
        ok: true,
        config: toPublicWebhookAlertsConfig(normalizeWebhookAlertsConfig(updated.config.webhookAlerts)),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update webhook endpoint',
      });
    }
  });

  app.delete('/api/alerts/webhooks/endpoints/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const nextPersisted = await deleteWebhookEndpoint(id);
      if (!nextPersisted) {
        res.status(404).json({ error: 'Webhook endpoint not found.' });
        return;
      }
      persistedConfig = nextPersisted;
      res.json({
        ok: true,
        config: toPublicWebhookAlertsConfig(normalizeWebhookAlertsConfig(nextPersisted.webhookAlerts)),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete webhook endpoint',
      });
    }
  });

  app.post('/api/alerts/webhooks/endpoints/:id/test', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const result = await notificationService.sendTestWebhook(id);
      res.status(result.ok ? 200 : 400).json({
        ...result,
        config: toPublicWebhookAlertsConfig(
          normalizeWebhookAlertsConfig(persistedConfig?.webhookAlerts)
        ),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to send test webhook',
      });
    }
  });

  // ---- Shared Push & Webhook Delivery History Routes ----

  app.get('/api/alerts/notifications/history', requireAuth, (req, res) => {
    try {
      const rawLimit = Number(req.query.limit ?? NOTIFICATION_HISTORY_MAX_ENTRIES);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), NOTIFICATION_HISTORY_MAX_ENTRIES)
        : NOTIFICATION_HISTORY_MAX_ENTRIES;
      res.json({
        entries: statsDb.getNotificationHistory(limit),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load notification history',
      });
    }
  });

  app.delete('/api/alerts/notifications/history', requireAuth, (_req, res) => {
    try {
      const deleted = statsDb.clearNotificationHistory();
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear notification history',
      });
    }
  });

  app.delete('/api/stats/logs', requireAuth, (req, res) => {
    try {
      flushPendingLogs();
      const targetId =
        typeof req.query.targetId === 'string' && req.query.targetId.trim()
          ? req.query.targetId.trim()
          : 'all';
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(targetId)) {
        res.status(400).json({ error: 'Invalid targetId parameter' });
        return;
      }
      const deleted = statsDb.clearLogHistory(targetId);
      const evt = engine.addEvent(
        'proxy',
        'warning',
        targetId === 'all'
          ? `Cleared all persisted SQLite console logs (${deleted} ${deleted === 1 ? 'entry' : 'entries'})`
          : `Cleared persisted SQLite console logs for "${targetId}" (${deleted} ${deleted === 1 ? 'entry' : 'entries'})`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        deleted,
        stats: statsDb.getLogStorageStats(getLogStorageConfig()),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear persisted console logs',
      });
    }
  });

  // craftmatrix-proxy companion plugin endpoints
  app.get('/api/bridge/status', requireAuth, (req, res) => {
    const status = buildCurrentBridgeStatus(req);
    engine.setBridgeStatus(status);
    res.json(status);
  });

  app.post('/api/bridge/token', requireAuth, (req, res) => {
    if (!persistedConfig?.bridge?.token) {
      res.status(404).json({ error: 'Bridge token is not initialized' });
      return;
    }
    res.json({
      token: persistedConfig.bridge.token,
      bridgeUrl: resolveBridgeUrl(req),
    });
  });

  app.post('/api/bridge/rotate-token', requireAuth, async (req, res) => {
    const updated = await rotateBridgeToken();
    if (!updated) {
      res.status(409).json({ error: 'Initial setup required' });
      return;
    }
    persistedConfig = updated;
    bridgeManager.disconnectActive('Bridge token rotated by administrator');
    const status = buildCurrentBridgeStatus(req);
    const { messages } = engine.setBridgeStatus(status);
    const evt = engine.addEvent('proxy', 'warning', 'Rotated craftmatrix-proxy secret token');
    broadcastAll(messages);
    broadcast({ type: 'event:new', payload: evt });
    const latestLog = engine.getLatestLog();
    if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
    res.json({
      ok: true,
      bridge: status,
      token: updated.bridge?.token,
      bridgeUrl: resolveBridgeUrl(req),
    });
  });

  app.get('/api/bridge/plugin/jar', requireAuth, async (_req, res) => {
    if (!hasPrebuiltJar) {
      res.status(404).json({
        error:
          'Prebuilt plugin JAR is not included in dev mode; use Download Maven Kit (.zip) instead.',
      });
      return;
    }
    res.download(PREBUILT_BRIDGE_JAR_PATH, 'craftmatrix-proxy.jar');
  });

  app.get('/api/launcher/download', requireAuth, (_req, res) => {
    if (!hasPrebuiltLauncherJar && !fsSync.existsSync(PREBUILT_LAUNCHER_JAR_PATH)) {
      res.status(404).json({
        error:
          'Prebuilt craftmatrix-launcher.jar is not bundled in this environment. Build it from launcher/ with Maven and Java 17 (mvn clean package), or use the official CraftMatrix Docker image.',
      });
      return;
    }
    res.download(PREBUILT_LAUNCHER_JAR_PATH, 'craftmatrix-launcher.jar');
  });

  const MAX_PLUGIN_SELF_UPDATE_BYTES = 16 * 1024 * 1024;
  const MAX_LEGACY_UPLOAD_BYTES = 8 * 1024 * 1024;
  let proxyPluginUpdateInFlight = false;
  const nodePluginUpdateInFlight = new Set<string>();

  async function readAndVerifyLocalPluginJar(jarPath: string, pluginLabel: string) {
    if (!fsSync.existsSync(jarPath)) {
      throw new Error(
        `No prebuilt ${pluginLabel}.jar is bundled on this server. Build the plugin kit and place ${pluginLabel}.jar in public-assets/ first.`
      );
    }
    const buf = await fs.readFile(jarPath);
    if (buf.byteLength < 4 || buf.byteLength > MAX_PLUGIN_SELF_UPDATE_BYTES) {
      throw new Error(`Bundled ${pluginLabel}.jar size is invalid or exceeds 16 MB limit`);
    }
    if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
      throw new Error(`Bundled ${pluginLabel}.jar is not a valid JAR archive`);
    }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      buffer: buf,
      base64: buf.toString('base64'),
      sizeBytes: buf.byteLength,
      sha256,
    };
  }

  async function pushPluginSelfUpdate(params: {
    pluginId: 'craftmatrix-proxy' | 'craftmatrix-server';
    defaultFileName: string;
    jarPath: string;
    action: 'bridge.self_update' | 'node.self_update';
    targetLabel: string;
    version: string;
    callRpc: (
      action: string,
      payload?: Record<string, unknown>,
      timeoutMs?: number
    ) => Promise<{ ok: boolean; message?: string; data?: Record<string, unknown> }>;
  }) {
    const jar = await readAndVerifyLocalPluginJar(params.jarPath, params.pluginId);
    const selfRes = await params.callRpc(
      params.action,
      { contentBase64: jar.base64, sha256: jar.sha256 },
      45_000
    );

    if (selfRes.ok) {
      const targetJar =
        typeof selfRes.data?.targetJar === 'string'
          ? selfRes.data.targetJar
          : params.defaultFileName;
      const backupJar =
        typeof selfRes.data?.backupJar === 'string' ? selfRes.data.backupJar : null;
      const stagedJar =
        typeof selfRes.data?.stagedJar === 'string' ? selfRes.data.stagedJar : null;
      return {
        ok: true as const,
        pluginId: params.pluginId,
        version: params.version,
        targetJar,
        backupJar,
        stagedJar,
        sizeBytes: jar.sizeBytes,
        sha256: jar.sha256,
        method: 'self_update' as const,
        restartRequired: true,
        message:
          selfRes.message ||
          `Updated plugins/${targetJar} to v${params.version}. Restart ${params.targetLabel} to load it.`,
      };
    }

    const rawMsg = selfRes.message || '';
    const isUnsupported =
      rawMsg.includes('Unsupported bridge action') ||
      rawMsg.includes('Unsupported node bridge action');

    if (isUnsupported) {
      if (jar.sizeBytes > MAX_LEGACY_UPLOAD_BYTES) {
        throw new Error(
          `${params.targetLabel} is running an older ${params.pluginId} JAR without self-update, and the new JAR exceeds the 8 MB File Manager upload limit. Replace plugins/${params.defaultFileName} manually and restart ${params.targetLabel}.`
        );
      }
      const uploadRes = await params.callRpc(
        'file.upload',
        {
          dir: 'plugins',
          name: params.defaultFileName,
          contentBase64: jar.base64,
        },
        45_000
      );
      if (!uploadRes.ok) {
        const uploadMsg = uploadRes.message || '';
        if (
          uploadMsg.includes('Unsupported bridge action') ||
          uploadMsg.includes('Unsupported node bridge action')
        ) {
          throw new Error(
            `${params.targetLabel} is running a very old ${params.pluginId} JAR that does not support remote uploads. Replace plugins/${params.defaultFileName} once on the host and restart ${params.targetLabel} to enable one-click updates.`
          );
        }
        throw new Error(uploadMsg || `Failed to upload ${params.defaultFileName}`);
      }
      return {
        ok: true as const,
        pluginId: params.pluginId,
        version: params.version,
        targetJar: params.defaultFileName,
        backupJar: null,
        stagedJar: null,
        sizeBytes: jar.sizeBytes,
        sha256: jar.sha256,
        method: 'file_upload' as const,
        restartRequired: true,
        message: `Uploaded plugins/${params.defaultFileName} (v${params.version}) via legacy file upload. Restart ${params.targetLabel} to load it and enable verified self-updates.`,
      };
    }

    throw new Error(rawMsg || `Failed to update ${params.pluginId}`);
  }

  app.post('/api/bridge/plugin/update', requireAuth, async (_req, res) => {
    if (proxyPluginUpdateInFlight) {
      res.status(409).json({ error: 'A craftmatrix-proxy plugin update is already in progress' });
      return;
    }
    if (!engine.getState().bridge.connected) {
      res.status(409).json({ error: 'Connect craftmatrix-proxy before pushing a plugin update' });
      return;
    }
    proxyPluginUpdateInFlight = true;
    try {
      const outcome = await pushPluginSelfUpdate({
        pluginId: 'craftmatrix-proxy',
        defaultFileName: 'craftmatrix-proxy.jar',
        jarPath: PREBUILT_BRIDGE_JAR_PATH,
        action: 'bridge.self_update',
        targetLabel: engine.getState().config.name || 'Velocity',
        version: latestBridgePluginVersion,
        callRpc: (action, payload, timeoutMs) =>
          bridgeManager.callRpc(action, payload, timeoutMs),
      });
      const evt = engine.addEvent(
        'proxy',
        outcome.stagedJar ? 'warning' : 'success',
        outcome.message
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update craftmatrix-proxy plugin',
      });
    } finally {
      proxyPluginUpdateInFlight = false;
    }
  });

  app.get('/api/bridge/plugin/config', requireAuth, (req, res) => {
    const token = persistedConfig?.bridge?.token || '';
    const bridgeUrl = resolveBridgeUrl(req);
    const content = [
      '# craftmatrix-proxy configuration',
      '# Place inside: plugins/craftmatrix-proxy/config.properties',
      `bridge-url=${bridgeUrl}`,
      `bridge-token=${token}`,
      '',
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="config.properties"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(content);
  });

  app.get('/api/bridge/plugin/bundle', requireAuth, async (req, res) => {
    try {
      const token = persistedConfig?.bridge?.token || '';
      const bridgeUrl = resolveBridgeUrl(req);
      const [pomXml, readmeMd, javaSource] = await Promise.all([
        fs.readFile(path.join(BRIDGE_PLUGIN_SRC_DIR, 'pom.xml'), 'utf8').catch(() => null),
        fs.readFile(path.join(BRIDGE_PLUGIN_SRC_DIR, 'README.md'), 'utf8').catch(() => ''),
        fs
          .readFile(
            path.join(
              BRIDGE_PLUGIN_SRC_DIR,
              'src/main/java/dev/craftmatrix/bridge/CraftMatrixBridgePlugin.java'
            ),
            'utf8'
          )
          .catch(() => null),
      ]);

      const configProps = [
        '# craftmatrix-proxy configuration',
        '# Copy to plugins/craftmatrix-proxy/config.properties on your Velocity host',
        `bridge-url=${bridgeUrl}`,
        `bridge-token=${token}`,
        '',
      ].join('\n');

      const entries: Array<{ name: string; content: string | Buffer }> = [
        ...(pomXml
          ? [{ name: 'craftmatrix-proxy/pom.xml', content: stampPomVersion(pomXml, appVersion) }]
          : []),
        ...(readmeMd ? [{ name: 'craftmatrix-proxy/README.md', content: readmeMd }] : []),
        ...(javaSource
          ? [
              {
                name: 'craftmatrix-proxy/src/main/java/dev/craftmatrix/bridge/CraftMatrixBridgePlugin.java',
                content: stampVelocityPluginJavaVersion(javaSource, appVersion),
              },
            ]
          : []),
        { name: 'craftmatrix-proxy/config.properties', content: configProps },
      ];

      if (!pomXml && !hasPrebuiltJar) {
        res.status(500).json({ error: 'craftmatrix-proxy source files are missing on the server' });
        return;
      }

      if (hasPrebuiltJar) {
        const jarBuf = await fs.readFile(PREBUILT_BRIDGE_JAR_PATH);
        entries.push({
          name: 'craftmatrix-proxy/craftmatrix-proxy.jar',
          content: jarBuf,
        });
      }

      const zipBuf = createZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="craftmatrix-proxy-kit.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to package craftmatrix-proxy bundle',
      });
    }
  });

  const translateBridgeTomlRpcError = (rawErr: string): string => {
    if (rawErr.includes('Unsupported bridge action')) {
      return `Your Velocity server is running an older craftmatrix-proxy plugin JAR. Download the updated plugin JAR / kit (v${latestBridgePluginVersion}+) from your Velocity server details in the Servers tab, replace plugins/craftmatrix-proxy.jar on Velocity, and restart Velocity.`;
    }
    return rawErr;
  };

  // Live Proxy Lifecycle & Player Management (via Velocity Bridge)
  app.get('/api/proxy/toml', requireAuth, async (_req, res) => {
    try {
      const result = await bridgeManager.callRpc('config.read', {}, 15_000);
      if (!result.ok || !result.data || typeof result.data.content !== 'string') {
        const rawErr = result.message || 'Unable to read velocity.toml from bridge';
        res.status(400).json({ error: translateBridgeTomlRpcError(rawErr) });
        return;
      }
      res.json({
        content: result.data.content,
        hasBackup: Boolean(result.data.hasBackup),
        backupUpdatedAt:
          typeof result.data.backupUpdatedAt === 'number' ? result.data.backupUpdatedAt : null,
        lastModifiedAt:
          typeof result.data.lastModifiedAt === 'number' ? result.data.lastModifiedAt : null,
        sizeBytes:
          typeof result.data.sizeBytes === 'number'
            ? result.data.sizeBytes
            : Buffer.byteLength(result.data.content, 'utf8'),
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to read velocity.toml',
      });
    }
  });

  app.put('/api/proxy/toml', requireAuth, async (req, res) => {
    try {
      const content = req.body?.content;
      if (typeof content !== 'string' || !content.trim()) {
        res.status(400).json({ error: 'velocity.toml content cannot be empty' });
        return;
      }
      const byteLength = Buffer.byteLength(content, 'utf8');
      if (byteLength > 512 * 1024) {
        res.status(400).json({ error: 'velocity.toml exceeds maximum allowed size (512 KB)' });
        return;
      }

      const parsed = parseVelocityToml(content);
      if (!parsed.ok) {
        const location =
          parsed.line !== undefined
            ? ` (line ${parsed.line}${parsed.column !== undefined ? `, column ${parsed.column}` : ''})`
            : '';
        res.status(400).json({ error: `Invalid TOML syntax${location}: ${parsed.error}` });
        return;
      }

      const result = await bridgeManager.callRpc('config.write', { content }, 20_000);
      const evt = engine.addEvent(
        'proxy',
        result.ok ? 'success' : 'error',
        result.message || 'Updated velocity.toml on Velocity server'
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      if (!result.ok) {
        res.status(400).json({
          error: translateBridgeTomlRpcError(result.message || 'Failed to save velocity.toml'),
          output: result.output,
        });
        return;
      }

      res.json({
        ok: true,
        message: result.message || 'Saved velocity.toml and reloaded Velocity',
        output: result.output,
        content:
          result.data && typeof result.data.content === 'string' ? result.data.content : content,
        hasBackup: result.data ? Boolean(result.data.hasBackup) : true,
        backupUpdatedAt:
          result.data && typeof result.data.backupUpdatedAt === 'number'
            ? result.data.backupUpdatedAt
            : Date.now(),
        lastModifiedAt:
          result.data && typeof result.data.lastModifiedAt === 'number'
            ? result.data.lastModifiedAt
            : Date.now(),
        sizeBytes:
          result.data && typeof result.data.sizeBytes === 'number'
            ? result.data.sizeBytes
            : byteLength,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to update velocity.toml',
      });
    }
  });

  app.post('/api/proxy/toml/restore', requireAuth, async (_req, res) => {
    try {
      const result = await bridgeManager.callRpc('config.restore', {}, 20_000);
      const evt = engine.addEvent(
        'proxy',
        result.ok ? 'warning' : 'error',
        result.message || 'Restored velocity.toml from backup'
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      if (!result.ok || !result.data || typeof result.data.content !== 'string') {
        res.status(400).json({
          error: translateBridgeTomlRpcError(
            result.message || 'Failed to restore velocity.toml backup'
          ),
          output: result.output,
        });
        return;
      }

      res.json({
        ok: true,
        message: result.message || 'Restored velocity.toml from backup and reloaded Velocity',
        output: result.output,
        content: result.data.content,
        hasBackup: Boolean(result.data.hasBackup),
        backupUpdatedAt:
          typeof result.data.backupUpdatedAt === 'number' ? result.data.backupUpdatedAt : null,
        lastModifiedAt:
          typeof result.data.lastModifiedAt === 'number'
            ? result.data.lastModifiedAt
            : Date.now(),
        sizeBytes:
          typeof result.data.sizeBytes === 'number'
            ? result.data.sizeBytes
            : Buffer.byteLength(result.data.content, 'utf8'),
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to restore velocity.toml backup',
      });
    }
  });

  app.post('/api/proxy/reload', requireAuth, async (_req, res) => {
    try {
      const result = await bridgeManager.callRpc('proxy.reload');
      const evt = engine.addEvent(
        'proxy',
        result.ok ? 'success' : 'error',
        result.message || 'Sent reload command to Velocity proxy'
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(result);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Failed to reload proxy' });
    }
  });

  app.post('/api/proxy/shutdown', requireAuth, async (req, res) => {
    try {
      const reason =
        typeof req.body?.reason === 'string'
          ? req.body.reason.replace(/[\r\n\0]/g, ' ').trim().slice(0, 200)
          : '';
      await reconcileStagedPluginsWithBridge(engine.getState().bridge.remotePlugins, {
        force: true,
      }).catch(() => undefined);
      const result = await bridgeManager.callRpc('proxy.shutdown', { reason });
      const evt = engine.addEvent(
        'proxy',
        'warning',
        result.message || 'Sent graceful shutdown command to Velocity proxy'
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(result);
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Failed to shut down Velocity proxy',
      });
    }
  });

  app.post('/api/proxy/restart', requireAuth, async (req, res) => {
    try {
      const reason =
        typeof req.body?.reason === 'string'
          ? req.body.reason.replace(/[\r\n\0]/g, ' ').trim().slice(0, 200)
          : '';
      await reconcileStagedPluginsWithBridge(engine.getState().bridge.remotePlugins, {
        force: true,
      }).catch(() => undefined);
      let result = await bridgeManager.callRpc('proxy.restart', { reason });
      let fallbackMessage: string | null = null;
      if (!result.ok && String(result.message || '').includes('Unsupported bridge action')) {
        result = await bridgeManager.callRpc('proxy.shutdown', {
          reason: reason || 'Proxy restarting via CraftMatrix',
        });
        fallbackMessage =
          'Sent graceful shutdown to Velocity for restart (requires host supervisor/auto-restart script).';
      }
      if (!result.ok) {
        res.status(400).json({ error: result.message || 'Failed to restart Velocity proxy' });
        return;
      }
      const message = fallbackMessage || result.message || 'Sent restart command to Velocity proxy';
      const evt = engine.addEvent('proxy', 'warning', message);
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, message });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Failed to restart Velocity proxy',
      });
    }
  });

  const UPGRADE_CHUNK_BYTES = 2 * 1024 * 1024;
  let proxyUpgradeInFlight = false;
  const nodeUpgradeInFlight = new Set<string>();

  async function streamOfficialArtifactOverBridge(params: {
    prefix: 'proxy' | 'server';
    artifact: DownloadedSoftwareArtifact;
    targetJar: string;
    callRpc: (
      action: string,
      payload?: Record<string, unknown>,
      timeoutMs?: number
    ) => Promise<{ ok: boolean; message?: string; data?: Record<string, unknown> }>;
  }): Promise<{
    backupJar: string | null;
    stagedJar: string | null;
    message: string;
  }> {
    const { prefix, artifact, targetJar, callRpc } = params;
    const beginRes = await callRpc(
      `${prefix}.upgrade.begin`,
      {
        targetJar,
        expectedSize: artifact.sizeBytes,
        checksumAlgorithm: artifact.checksumAlgorithm,
        checksum: artifact.checksum,
      },
      20_000
    );
    if (!beginRes.ok || typeof beginRes.data?.sessionId !== 'string') {
      throw new Error(beginRes.message || 'Bridge declined upgrade session');
    }

    const sessionId = beginRes.data.sessionId;
    try {
      for (let offset = 0; offset < artifact.buffer.byteLength; offset += UPGRADE_CHUNK_BYTES) {
        const slice = artifact.buffer.subarray(
          offset,
          Math.min(offset + UPGRADE_CHUNK_BYTES, artifact.buffer.byteLength)
        );
        const chunkRes = await callRpc(
          `${prefix}.upgrade.chunk`,
          {
            sessionId,
            data: slice.toString('base64'),
          },
          45_000
        );
        if (!chunkRes.ok) {
          throw new Error(chunkRes.message || 'Failed while transferring JAR chunk');
        }
      }

      const commitRes = await callRpc(`${prefix}.upgrade.commit`, { sessionId }, 60_000);
      if (!commitRes.ok) {
        throw new Error(commitRes.message || 'Bridge failed to verify and install upgraded JAR');
      }

      return {
        backupJar:
          typeof commitRes.data?.backupJar === 'string' ? commitRes.data.backupJar : null,
        stagedJar:
          typeof commitRes.data?.stagedJar === 'string' ? commitRes.data.stagedJar : null,
        message: commitRes.message || `Installed ${targetJar}`,
      };
    } catch (err) {
      await callRpc(`${prefix}.upgrade.abort`, { sessionId }, 10_000).catch(() => undefined);
      throw err;
    }
  }

  app.get('/api/proxy/software/updates', requireAuth, async (_req, res) => {
    const stateSnapshot = engine.getState();
    const currentRaw =
      stateSnapshot.bridge.connected && stateSnapshot.bridge.proxyVersion
        ? stateSnapshot.bridge.proxyVersion
        : stateSnapshot.velocityUpdate.currentVersion || '';

    let detectedJarFileName: string | null = null;
    let rootJars: string[] = [];
    let upgradeSupportedByBridge = false;

    if (stateSnapshot.bridge.connected) {
      try {
        const info = await bridgeManager.callRpc('proxy.upgrade.info', {}, 10_000);
        if (info.ok && info.data) {
          upgradeSupportedByBridge = true;
          if (typeof info.data.detectedJarFileName === 'string') {
            detectedJarFileName = info.data.detectedJarFileName;
          }
          if (Array.isArray(info.data.rootJars)) {
            rootJars = info.data.rootJars.filter(
              (item): item is string => typeof item === 'string' && isValidTargetJarName(item)
            );
          }
        }
      } catch {
        upgradeSupportedByBridge = false;
      }
    }

    const status = await checkOfficialSoftwareUpdates({
      project: 'velocity',
      currentRaw,
      bridgeConnected: stateSnapshot.bridge.connected,
      upgradeSupportedByBridge,
      detectedJarFileName,
      rootJars,
    });
    res.json(status);
  });

  app.post('/api/proxy/software/upgrade', requireAuth, async (req, res) => {
    if (proxyUpgradeInFlight) {
      res.status(409).json({ error: 'A Velocity proxy upgrade is already in progress' });
      return;
    }
    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
    const targetJar = typeof req.body?.targetJar === 'string' ? req.body.targetJar.trim() : '';
    const requestedBuild =
      req.body?.build !== undefined && req.body?.build !== null && req.body?.build !== ''
        ? Number(req.body.build)
        : undefined;

    if (!version) {
      res.status(400).json({ error: 'Target Velocity version is required' });
      return;
    }
    if (!isValidTargetJarName(targetJar)) {
      res.status(400).json({
        error: 'Target JAR must be a simple filename ending in .jar (for example: velocity.jar)',
      });
      return;
    }
    if (requestedBuild !== undefined && (!Number.isSafeInteger(requestedBuild) || requestedBuild <= 0)) {
      res.status(400).json({ error: 'Invalid Velocity build number' });
      return;
    }
    if (!engine.getState().bridge.connected) {
      res.status(409).json({ error: 'Connect craftmatrix-proxy before upgrading Velocity' });
      return;
    }

    proxyUpgradeInFlight = true;
    try {
      const artifact = await downloadOfficialSoftwareJar('velocity', version, requestedBuild);
      const outcome = await streamOfficialArtifactOverBridge({
        prefix: 'proxy',
        artifact,
        targetJar,
        callRpc: (action, payload, timeoutMs) =>
          bridgeManager.callRpc(action, payload, timeoutMs),
      });

      const evt = engine.addEvent(
        'proxy',
        outcome.stagedJar ? 'warning' : 'success',
        `Upgraded Velocity JAR (${targetJar}) to ${artifact.version} b${artifact.build} from PaperMC official source`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        project: 'velocity',
        version: artifact.version,
        build: artifact.build,
        targetJar,
        backupJar: outcome.backupJar,
        stagedJar: outcome.stagedJar,
        fileName: artifact.fileName,
        sizeBytes: artifact.sizeBytes,
        checksumAlgorithm: artifact.checksumAlgorithm,
        checksum: artifact.checksum,
        restartRequired: true,
        message: outcome.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Velocity upgrade failed';
      res.status(400).json({ error: translateBridgeTomlRpcError(msg) });
    } finally {
      proxyUpgradeInFlight = false;
    }
  });

  app.post('/api/players/:username/kick', requireAuth, async (req, res) => {
    const username = req.params.username.trim();
    if (!/^[a-zA-Z0-9_]{1,16}$/.test(username)) {
      res.status(400).json({ error: 'Invalid player username' });
      return;
    }
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.replace(/[\r\n\0]/g, ' ').trim().slice(0, 240)
        : '';
    const uuid = typeof req.body?.uuid === 'string' ? req.body.uuid.trim() : undefined;
    try {
      let result: { ok: boolean; message?: string };
      if (bridgeManager.isConnected()) {
        result = await bridgeManager.callRpc('player.kick', { username, uuid, reason });
      } else {
        const nodeId = engine.getNodeIdForPlayer(username, uuid);
        if (!nodeId || !nodeBridgeManager.isConnected(nodeId)) {
          res.status(409).json({
            error:
              'Connect craftmatrix-proxy or install craftmatrix-server on the player’s server to kick players.',
          });
          return;
        }
        result = await nodeBridgeManager.callRpc(nodeId, 'player.kick', {
          username,
          uuid,
          reason,
        });
      }
      if (!result.ok) {
        res.status(400).json({ error: result.message || `Unable to kick ${username}` });
        return;
      }
      const evt = engine.addEvent('player', 'warning', result.message || `Kicked ${username}`);
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(result);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Bridge unavailable' });
    }
  });

  app.post('/api/players/:username/send', requireAuth, async (req, res) => {
    const username = req.params.username.trim();
    const serverName = typeof req.body?.server === 'string' ? req.body.server.trim() : '';
    const uuid = typeof req.body?.uuid === 'string' ? req.body.uuid.trim() : undefined;
    if (!/^[a-zA-Z0-9_]{1,16}$/.test(username)) {
      res.status(400).json({ error: 'Invalid player username' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(serverName)) {
      res.status(400).json({ error: 'Invalid destination backend server name' });
      return;
    }
    if (!bridgeManager.isConnected()) {
      res.status(409).json({
        error: 'Transferring players between servers requires a connected craftmatrix-proxy plugin.',
      });
      return;
    }
    try {
      const result = await bridgeManager.callRpc('player.send', {
        username,
        uuid,
        server: serverName,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.message || `Unable to transfer ${username}` });
        return;
      }
      const evt = engine.addEvent(
        'player',
        'info',
        result.message || `Transferred ${username} to ${serverName}`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(result);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Bridge unavailable' });
    }
  });

  // Backend servers management
  app.post('/api/backends', requireAuth, async (req, res) => {
    try {
      const { node, messages, latencySample } = await engine.addBackendServer({
        name: String(req.body?.name || ''),
        host: String(req.body?.host || ''),
        port: Number(req.body?.port || 25565),
        maxPlayers: Number(req.body?.maxPlayers || 0),
      });
      if (latencySample && getStorageConfig().sqliteEnabled) {
        try {
          statsDb.recordLatencyBatch([latencySample]);
        } catch (err) {
          console.error('SQLite backend add sample error:', err);
        }
      }
      persistedConfig =
        (await updatePersistedProxyAndBackends({
          backends: engine.getPersistedSnapshot().backends,
        })) ?? persistedConfig;

      if (engine.isConfigured() && engine.getStatus() !== 'paused') {
        void telemetryScheduler.resume(false);
      }

      const savedBackend = persistedConfig?.backends.find((b) => b.id === node.id);
      const initialStatus = nodeBridgeManager.getStatusSnapshot(
        node.id,
        maskBridgeToken(savedBackend?.bridgeToken),
        latestNodeBridgeVersion
      );
      const statusMessages = engine.setNodeBridgeStatus(node.id, initialStatus).messages;

      if (bridgeManager.isConnected()) {
        await bridgeManager
          .callRpc('server.register', {
            name: node.name,
            host: node.host,
            port: node.port,
          })
          .catch(() => undefined);
      }

      broadcastAll([...messages, ...statusMessages]);
      const latestNode = engine.getBackendById(node.id) ?? node;
      res.status(201).json({ ok: true, node: latestNode });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add backend node' });
    }
  });

  app.post('/api/backends/:id/ping', requireAuth, async (req, res) => {
    try {
      const { node, messages, latencySample } = await engine.pingBackendServer(req.params.id);
      if (latencySample && getStorageConfig().sqliteEnabled) {
        try {
          statsDb.recordLatencyBatch([latencySample]);
        } catch (err) {
          console.error('SQLite backend ping sample error:', err);
        }
      }
      broadcastAll(messages);
      res.json({ ok: true, node });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backend node not found' });
    }
  });

  app.delete('/api/backends/:id', requireAuth, async (req, res) => {
    try {
      const target = engine.getBackendById(req.params.id);
      if (target && (target.role === 'lobby' || target.id === (persistedConfig?.coreStack?.lobbyId || 'lobby'))) {
        res.status(403).json({
          error: 'The Paper lobby server is required and cannot be removed.',
        });
        return;
      }
      const { messages } = engine.removeBackendServer(req.params.id);
      nodeBridgeManager.disconnectNode(req.params.id, 'Backend server removed from CraftMatrix');
      nodeRestartedSinceLastCheck.delete(req.params.id);
      reconciledNodeMismatchKeys.delete(req.params.id);
      await deleteNodePluginsStorage(req.params.id);
      persistedConfig =
        (await updatePersistedProxyAndBackends({
          backends: engine.getPersistedSnapshot().backends,
        })) ?? persistedConfig;

      if (target && bridgeManager.isConnected()) {
        await bridgeManager
          .callRpc('server.unregister', { name: target.name })
          .catch(() => undefined);
      }

      broadcastAll([...messages, { type: 'portals:updated', payload: engine.buildPortalsList() }]);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backend node not found' });
    }
  });

  // craftmatrix-server companion plugin pairing, console commands, and log management
  app.post('/api/nodes/:id/bridge/token', requireAuth, (req, res) => {
    const backend = persistedConfig?.backends.find((b) => b.id === req.params.id);
    if (!backend || !backend.bridgeToken) {
      res.status(404).json({ error: 'Backend server or craftmatrix-server token not found' });
      return;
    }
    res.json({
      token: backend.bridgeToken,
      nodeBridgeUrl: resolveNodeBridgeUrl(req),
      nodeName: backend.name,
    });
  });

  app.post('/api/nodes/:id/bridge/rotate-token', requireAuth, async (req, res) => {
    const updated = await rotateNodeBridgeToken(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    persistedConfig = updated;
    nodeBridgeManager.disconnectNode(req.params.id, 'craftmatrix-server token rotated by administrator');
    const saved = updated.backends.find((b) => b.id === req.params.id);
    const status = nodeBridgeManager.getStatusSnapshot(
      req.params.id,
      maskBridgeToken(saved?.bridgeToken),
      latestNodeBridgeVersion
    );
    const { messages } = engine.setNodeBridgeStatus(req.params.id, status);
    const evt = engine.addEvent(
      'node',
      'warning',
      `Rotated craftmatrix-server secret token for ${saved?.name || req.params.id}`
    );
    broadcastAll(messages);
    broadcast({ type: 'event:new', payload: evt });
    const latestLog = engine.getLatestLog();
    if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
    res.json({
      ok: true,
      status,
      token: saved?.bridgeToken,
      nodeBridgeUrl: resolveNodeBridgeUrl(req),
    });
  });

  app.get('/api/nodes/:id/bridge/plugin/jar', requireAuth, (req, res) => {
    const backend = persistedConfig?.backends.find((b) => b.id === req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    if (!hasPrebuiltNodeJar) {
      res.status(404).json({
        error:
          'Prebuilt craftmatrix-server JAR is not included in dev mode; use Download craftmatrix-server Kit (.zip) instead.',
      });
      return;
    }
    res.download(PREBUILT_NODE_BRIDGE_JAR_PATH, 'craftmatrix-server.jar');
  });

  app.post('/api/nodes/:id/bridge/plugin/update', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    if (nodePluginUpdateInFlight.has(backend.id)) {
      res.status(409).json({
        error: `A craftmatrix-server plugin update is already in progress for ${backend.name}`,
      });
      return;
    }
    if (!backend.nodeBridge?.connected) {
      res.status(409).json({
        error: `Connect craftmatrix-server on ${backend.name} before pushing a plugin update`,
      });
      return;
    }
    nodePluginUpdateInFlight.add(backend.id);
    try {
      const outcome = await pushPluginSelfUpdate({
        pluginId: 'craftmatrix-server',
        defaultFileName: 'craftmatrix-server.jar',
        jarPath: PREBUILT_NODE_BRIDGE_JAR_PATH,
        action: 'node.self_update',
        targetLabel: backend.name,
        version: latestNodeBridgeVersion,
        callRpc: (action, payload, timeoutMs) =>
          nodeBridgeManager.callRpc(backend.id, action, payload, timeoutMs),
      });
      const evt = engine.addEvent(
        'node',
        outcome.stagedJar ? 'warning' : 'success',
        `${backend.name}: ${outcome.message}`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update craftmatrix-server plugin',
      });
    } finally {
      nodePluginUpdateInFlight.delete(backend.id);
    }
  });

  app.get('/api/nodes/:id/bridge/plugin/config', requireAuth, (req, res) => {
    const backend = persistedConfig?.backends.find((b) => b.id === req.params.id);
    if (!backend || !backend.bridgeToken) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const nodeBridgeUrl = resolveNodeBridgeUrl(req);
    const safeUrl = nodeBridgeUrl.replace(/"/g, '');
    const safeToken = backend.bridgeToken.replace(/"/g, '');
    const content = [
      `# craftmatrix-server configuration for "${backend.name}"`,
      '# Place inside: plugins/craftmatrix-server/config.yml',
      `bridge-url: "${safeUrl}"`,
      `node-token: "${safeToken}"`,
      '',
    ].join('\n');
    res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="config-${backend.id}.yml"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(content);
  });

  app.get('/api/nodes/:id/bridge/plugin/bundle', requireAuth, async (req, res) => {
    const backend = persistedConfig?.backends.find((b) => b.id === req.params.id);
    if (!backend || !backend.bridgeToken) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const nodeBridgeUrl = resolveNodeBridgeUrl(req);
      const safeUrl = nodeBridgeUrl.replace(/"/g, '');
      const safeToken = backend.bridgeToken.replace(/"/g, '');
      const [pomXml, readmeMd, pluginYml, javaSource] = await Promise.all([
        fs.readFile(path.join(NODE_BRIDGE_PLUGIN_SRC_DIR, 'pom.xml'), 'utf8').catch(() => null),
        fs.readFile(path.join(NODE_BRIDGE_PLUGIN_SRC_DIR, 'README.md'), 'utf8').catch(() => ''),
        fs
          .readFile(path.join(NODE_BRIDGE_PLUGIN_SRC_DIR, 'src/main/resources/plugin.yml'), 'utf8')
          .catch(() => null),
        fs
          .readFile(
            path.join(
              NODE_BRIDGE_PLUGIN_SRC_DIR,
              'src/main/java/dev/craftmatrix/nodebridge/CraftMatrixNodeBridgePlugin.java'
            ),
            'utf8'
          )
          .catch(() => null),
      ]);

      const configYml = [
        `# craftmatrix-server configuration for "${backend.name}"`,
        '# Copy to plugins/craftmatrix-server/config.yml on this backend server',
        `bridge-url: "${safeUrl}"`,
        `node-token: "${safeToken}"`,
        '',
      ].join('\n');

      const entries: Array<{ name: string; content: string | Buffer }> = [
        ...(pomXml
          ? [
              {
                name: 'craftmatrix-server/pom.xml',
                content: stampPomVersion(pomXml, appVersion),
              },
            ]
          : []),
        ...(readmeMd ? [{ name: 'craftmatrix-server/README.md', content: readmeMd }] : []),
        ...(pluginYml
          ? [
              {
                name: 'craftmatrix-server/src/main/resources/plugin.yml',
                content: stampNodePluginYmlVersion(pluginYml, appVersion),
              },
            ]
          : []),
        ...(pomXml
          ? [{ name: 'craftmatrix-server/src/main/resources/config.yml', content: configYml }]
          : []),
        ...(javaSource
          ? [
              {
                name: 'craftmatrix-server/src/main/java/dev/craftmatrix/nodebridge/CraftMatrixNodeBridgePlugin.java',
                content: javaSource,
              },
            ]
          : []),
        { name: 'craftmatrix-server/config.yml', content: configYml },
      ];

      if (!pomXml && !hasPrebuiltNodeJar) {
        res.status(500).json({ error: 'craftmatrix-server source files are missing on the server' });
        return;
      }

      if (hasPrebuiltNodeJar) {
        const jarBuf = await fs.readFile(PREBUILT_NODE_BRIDGE_JAR_PATH);
        entries.push({
          name: 'craftmatrix-server/craftmatrix-server.jar',
          content: jarBuf,
        });
      }

      const zipBuf = createZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="craftmatrix-server-${backend.id}.zip"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to package craftmatrix-server bundle',
      });
    }
  });

  app.post('/api/nodes/:id/console/command', requireAuth, async (req, res) => {
    try {
      const command = String(req.body?.command || '');
      const result = await engine.executeNodeCommand(req.params.id, command, (cmd) =>
        nodeBridgeManager.callRpc(req.params.id, 'command.execute', { command: cmd })
      );
      broadcastAll(result.incrementalMessages);
      res.json({ ok: true, logs: result.outputLogs });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backend command execution failed';
      res.status(msg === 'Backend server not found' ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/nodes/:id/console/clear', requireAuth, (req, res) => {
    if (!engine.hasBackend(req.params.id)) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const initialLog = engine.clearNodeLogs(req.params.id);
    broadcast({ type: 'node:logs:cleared', payload: { nodeId: req.params.id, initialLog } });
    res.json({ ok: true });
  });

  const translateNodeConfigRpcError = (rawErr: string, nodeName: string): string => {
    if (rawErr.includes('Unsupported node bridge action')) {
      return `Server "${nodeName}" is running an older craftmatrix-server plugin JAR. Download the updated craftmatrix-server Kit (v${latestNodeBridgeVersion}+) by clicking ${nodeName} in Servers -> Overview & craftmatrix-server, update plugins/craftmatrix-server.jar on ${nodeName}, and restart it.`;
    }
    return rawErr;
  };

  const normalizeNodeConfigPayload = (
    specPath: string,
    data: Record<string, unknown>,
    fallbackContent?: string
  ) => {
    const spec = getAllowedNodeConfigSpec(specPath)!;
    const content = typeof data.content === 'string' ? data.content : fallbackContent ?? '';
    return {
      path: typeof data.path === 'string' ? data.path : spec.path,
      label: typeof data.label === 'string' ? data.label : spec.label,
      format: data.format === 'properties' || data.format === 'yaml' ? data.format : spec.format,
      description: typeof data.description === 'string' ? data.description : spec.description,
      content,
      hasBackup: Boolean(data.hasBackup),
      backupUpdatedAt: typeof data.backupUpdatedAt === 'number' ? data.backupUpdatedAt : null,
      lastModifiedAt: typeof data.lastModifiedAt === 'number' ? data.lastModifiedAt : Date.now(),
      sizeBytes:
        typeof data.sizeBytes === 'number' ? data.sizeBytes : Buffer.byteLength(content, 'utf8'),
    };
  };

  app.get('/api/nodes/:id/config/files', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const result = await nodeBridgeManager.callRpc(backend.id, 'config.list', {}, 15_000);
      if (!result.ok || !result.data || !Array.isArray(result.data.files)) {
        const rawErr = result.message || 'Unable to list server configuration files';
        res.status(400).json({ error: translateNodeConfigRpcError(rawErr, backend.name) });
        return;
      }
      const files: ServerConfigFileMeta[] = [];
      for (const item of result.data.files) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const rawPath = typeof record.path === 'string' ? record.path : '';
        const spec = getAllowedNodeConfigSpec(rawPath);
        if (!spec) continue;
        files.push({
          path: spec.path,
          label: typeof record.label === 'string' ? record.label : spec.label,
          format: record.format === 'properties' || record.format === 'yaml' ? record.format : spec.format,
          description:
            typeof record.description === 'string' ? record.description : spec.description,
          sizeBytes: typeof record.sizeBytes === 'number' ? record.sizeBytes : 0,
          lastModifiedAt:
            typeof record.lastModifiedAt === 'number' ? record.lastModifiedAt : null,
          hasBackup: Boolean(record.hasBackup),
          backupUpdatedAt:
            typeof record.backupUpdatedAt === 'number' ? record.backupUpdatedAt : null,
        });
      }
      res.json({
        nodeId: backend.id,
        nodeName: backend.name,
        serverSoftware:
          typeof result.data.serverSoftware === 'string'
            ? result.data.serverSoftware
            : backend.nodeBridge?.serverSoftware ?? null,
        files,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to reach craftmatrix-server on server',
      });
    }
  });

  app.get('/api/nodes/:id/config', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const rawFile = typeof req.query.file === 'string' ? req.query.file : 'server.properties';
    const spec = getAllowedNodeConfigSpec(rawFile);
    if (!spec) {
      res.status(400).json({ error: `Unsupported server config file "${rawFile}"` });
      return;
    }
    try {
      const result = await nodeBridgeManager.callRpc(
        backend.id,
        'config.read',
        { path: spec.path },
        15_000
      );
      if (!result.ok || !result.data || typeof result.data.content !== 'string') {
        const rawErr = result.message || `Unable to read ${spec.path} from ${backend.name}`;
        res.status(400).json({ error: translateNodeConfigRpcError(rawErr, backend.name) });
        return;
      }
      res.json(normalizeNodeConfigPayload(spec.path, result.data));
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : `Unable to read ${spec.path}`,
      });
    }
  });

  app.put('/api/nodes/:id/config', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const rawFile = typeof req.body?.file === 'string' ? req.body.file : '';
    const spec = getAllowedNodeConfigSpec(rawFile);
    if (!spec) {
      res.status(400).json({ error: `Unsupported server config file "${rawFile}"` });
      return;
    }
    const content = req.body?.content;
    if (typeof content !== 'string') {
      res.status(400).json({ error: `${spec.path} content must be a string` });
      return;
    }
    const validation = validateNodeConfigContent(spec.path, content);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error || `Invalid ${spec.path} content` });
      return;
    }
    try {
      const result = await nodeBridgeManager.callRpc(
        backend.id,
        'config.write',
        { path: spec.path, content },
        20_000
      );
      const evt = engine.addEvent(
        'node',
        result.ok ? 'success' : 'error',
        result.ok
          ? `Updated ${spec.path} on ${backend.name}`
          : `Failed updating ${spec.path} on ${backend.name}: ${result.message || 'Unknown error'}`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      if (!result.ok) {
        res.status(400).json({
          error: translateNodeConfigRpcError(
            result.message || `Failed to save ${spec.path}`,
            backend.name
          ),
        });
        return;
      }

      const payload = normalizeNodeConfigPayload(spec.path, result.data ?? {}, content);
      res.json({
        ok: true,
        message: result.message || `Saved ${spec.path} on ${backend.name}`,
        ...payload,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : `Failed to update ${spec.path}`,
      });
    }
  });

  app.post('/api/nodes/:id/config/restore', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const rawFile = typeof req.body?.file === 'string' ? req.body.file : '';
    const spec = getAllowedNodeConfigSpec(rawFile);
    if (!spec) {
      res.status(400).json({ error: `Unsupported server config file "${rawFile}"` });
      return;
    }
    try {
      const result = await nodeBridgeManager.callRpc(
        backend.id,
        'config.restore',
        { path: spec.path },
        20_000
      );
      const evt = engine.addEvent(
        'node',
        result.ok ? 'warning' : 'error',
        result.ok
          ? `Restored ${spec.path} backup on ${backend.name}`
          : `Failed restoring ${spec.path} on ${backend.name}: ${result.message || 'Unknown error'}`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      if (!result.ok || !result.data || typeof result.data.content !== 'string') {
        res.status(400).json({
          error: translateNodeConfigRpcError(
            result.message || `Failed to restore ${spec.path} backup`,
            backend.name
          ),
        });
        return;
      }

      const payload = normalizeNodeConfigPayload(spec.path, result.data);
      res.json({
        ok: true,
        message: result.message || `Restored ${spec.path} from backup`,
        ...payload,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : `Failed to restore ${spec.path} backup`,
      });
    }
  });

  // Velocity Console / Terminal commands & log management
  app.post('/api/console/command', requireAuth, async (req, res) => {
    try {
      const command = String(req.body?.command || '');
      const result = await engine.executeCommand(command, (cmd) =>
        bridgeManager.callRpc('command.execute', { command: cmd })
      );
      broadcastAll(result.incrementalMessages);
      res.json({ ok: true, logs: result.outputLogs });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Command execution failed',
      });
    }
  });

  app.post('/api/console/clear', requireAuth, (_req, res) => {
    const initialLog = engine.clearLogs();
    broadcast({ type: 'logs:cleared', payload: { initialLog } });
    res.json({ ok: true });
  });

  // Shared, path-confined file manager routes (craftmatrix-proxy & craftmatrix-server)
  const MAX_FILE_EDIT_BYTES = 1024 * 1024;
  const MAX_FILE_TRANSFER_BYTES = 8 * 1024 * 1024;

  const validateRelativeFilePath = (raw: unknown, allowEmpty: boolean): string => {
    if (typeof raw !== 'string') {
      if (allowEmpty && (raw === undefined || raw === null)) return '';
      throw new Error('Invalid file path');
    }
    let cleaned = raw.replace(/\\/g, '/').trim();
    if (cleaned.includes('\0') || /[\x00-\x1f]/.test(cleaned)) {
      throw new Error('Invalid characters in file path');
    }
    cleaned = cleaned.replace(/^\/+|\/+$/g, '');
    if (!cleaned) {
      if (allowEmpty) return '';
      throw new Error('File path is required');
    }
    if (cleaned.length > 512 || cleaned.includes(':')) {
      throw new Error('Invalid file path');
    }
    const parts = cleaned.split('/');
    for (const part of parts) {
      if (!part || part === '.' || part === '..' || part.length > 255) {
        throw new Error('Invalid path segment');
      }
    }
    return parts.join('/');
  };

  const validateSingleFilename = (raw: unknown): string => {
    if (typeof raw !== 'string') throw new Error('Filename is required');
    const name = raw.trim();
    if (
      !name ||
      name.length > 255 ||
      name === '.' ||
      name === '..' ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes(':') ||
      name.includes('\0') ||
      /[\x00-\x1f]/.test(name)
    ) {
      throw new Error('Invalid filename');
    }
    return name;
  };

  const sanitizeDownloadHeaderName = (name: string): string =>
    name.replace(/[^a-zA-Z0-9._+-]/g, '_').slice(0, 200) || 'download';

  const registerFileManagerRoutes = (
    basePath: string,
    resolveTarget: (req: express.Request) =>
      | {
          ok: true;
          label: string;
          eventScope: 'proxy' | 'node';
          pluginName: 'craftmatrix-proxy' | 'craftmatrix-server';
          callRpc: (
            action: string,
            params?: Record<string, unknown>,
            timeoutMs?: number
          ) => Promise<{ ok: boolean; message?: string; data?: Record<string, unknown> }>;
          translateError: (raw: string) => string;
        }
      | { ok: false; status: number; error: string }
  ) => {
    const isProtectedConfigForPlugin = (relPath: string, pluginName: string) => {
      const lower = relPath.toLowerCase();
      if (pluginName === 'craftmatrix-proxy') {
        return (
          lower === 'plugins/craftmatrix-proxy/config.properties' ||
          lower.startsWith('plugins/craftmatrix-proxy/config.properties.vm.tmp')
        );
      }
      return (
        lower === 'plugins/craftmatrix-server/config.yml' ||
        lower.startsWith('plugins/craftmatrix-server/config.yml.vm.tmp')
      );
    };

    const isProtectedPathForPlugin = (relPath: string, pluginName: string) => {
      const lower = relPath.toLowerCase();
      const dataDir = `plugins/${pluginName}`;
      return lower === 'plugins' || lower === dataDir || lower.startsWith(`${dataDir}/`);
    };

    const emitFileEvent = (
      scope: 'proxy' | 'node',
      severity: 'info' | 'warning',
      message: string
    ) => {
      const evt = engine.addEvent(scope, severity, message);
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
    };

    const translateFileError = (
      raw: string,
      pluginName: string,
      translateFallback: (r: string) => string
    ): string => {
      if (
        raw.includes('Unsupported bridge action') ||
        raw.includes('Unsupported node bridge action')
      ) {
        return `Your server is running an older ${pluginName} plugin JAR without File Manager support. Download and install the updated ${pluginName} JAR (v${appVersion}+) and restart the server.`;
      }
      return translateFallback(raw);
    };

    app.get(`${basePath}`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.query.path ?? '', true);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      try {
        const result = await target.callRpc('file.list', { path: relPath }, 15_000);
        if (!result.ok || !result.data) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to list directory',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        res.json({
          path: typeof result.data.path === 'string' ? result.data.path : relPath,
          parent: typeof result.data.parent === 'string' ? result.data.parent : null,
          truncated: Boolean(result.data.truncated),
          entries: Array.isArray(result.data.entries) ? result.data.entries : [],
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.get(`${basePath}/content`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.query.path, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      if (isProtectedConfigForPlugin(relPath, target.pluginName)) {
        res.status(403).json({ error: `Access to ${relPath} is protected.` });
        return;
      }
      try {
        const result = await target.callRpc('file.read', { path: relPath }, 20_000);
        if (!result.ok || !result.data) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to read file',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        res.json({
          path: typeof result.data.path === 'string' ? result.data.path : relPath,
          name:
            typeof result.data.name === 'string'
              ? result.data.name
              : path.posix.basename(relPath),
          size: typeof result.data.size === 'number' ? result.data.size : 0,
          modifiedAt:
            typeof result.data.modifiedAt === 'number'
              ? result.data.modifiedAt
              : Date.now(),
          isBinary: Boolean(result.data.isBinary),
          content: typeof result.data.content === 'string' ? result.data.content : '',
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.put(`${basePath}/content`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.body?.path, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      if (isProtectedConfigForPlugin(relPath, target.pluginName)) {
        res.status(403).json({ error: `Modifying ${relPath} is protected.` });
        return;
      }
      if (typeof req.body?.content !== 'string') {
        res.status(400).json({ error: 'File content must be a string' });
        return;
      }
      const content = req.body.content;
      if (content.includes('\0')) {
        res.status(400).json({ error: 'File content contains invalid null bytes' });
        return;
      }
      const byteLength = Buffer.byteLength(content, 'utf8');
      if (byteLength > MAX_FILE_EDIT_BYTES) {
        res.status(400).json({ error: 'File content exceeds 1 MB limit' });
        return;
      }
      try {
        const result = await target.callRpc('file.write', { path: relPath, content }, 25_000);
        if (!result.ok) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to save file',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        emitFileEvent(target.eventScope, 'info', `Saved ${relPath} on ${target.label}`);
        res.json({
          ok: true,
          path: relPath,
          name:
            result.data && typeof result.data.name === 'string'
              ? result.data.name
              : path.posix.basename(relPath),
          size:
            result.data && typeof result.data.size === 'number'
              ? result.data.size
              : byteLength,
          modifiedAt:
            result.data && typeof result.data.modifiedAt === 'number'
              ? result.data.modifiedAt
              : Date.now(),
          message: result.message || `Saved ${relPath}`,
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.get(`${basePath}/download`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.query.path, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      if (isProtectedConfigForPlugin(relPath, target.pluginName)) {
        res.status(403).json({ error: `Downloading ${relPath} is protected.` });
        return;
      }
      try {
        const result = await target.callRpc('file.download', { path: relPath }, 45_000);
        if (!result.ok || !result.data || typeof result.data.contentBase64 !== 'string') {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to download file',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        const buf = Buffer.from(result.data.contentBase64, 'base64');
        if (buf.length > MAX_FILE_TRANSFER_BYTES) {
          res.status(400).json({ error: 'File exceeds 8 MB download limit' });
          return;
        }
        const rawName =
          typeof result.data.name === 'string'
            ? result.data.name
            : path.posix.basename(relPath);
        const safeName = sanitizeDownloadHeaderName(rawName);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Length', String(buf.length));
        res.send(buf);
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.post(`${basePath}/upload`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let dirRel = '';
      let fileName = '';
      try {
        dirRel = validateRelativeFilePath(req.body?.dir ?? '', true);
        fileName = validateSingleFilename(req.body?.name);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid upload path' });
        return;
      }
      const relPath = dirRel ? `${dirRel}/${fileName}` : fileName;
      if (isProtectedConfigForPlugin(relPath, target.pluginName)) {
        res.status(403).json({ error: `Uploading over ${relPath} is protected.` });
        return;
      }
      if (typeof req.body?.contentBase64 !== 'string') {
        res.status(400).json({ error: 'Upload payload is required' });
        return;
      }
      const decoded = Buffer.from(req.body.contentBase64, 'base64');
      if (decoded.length > MAX_FILE_TRANSFER_BYTES) {
        res.status(400).json({ error: 'Uploaded file exceeds 8 MB limit' });
        return;
      }
      try {
        const result = await target.callRpc(
          'file.upload',
          { dir: dirRel, name: fileName, contentBase64: decoded.toString('base64') },
          60_000
        );
        if (!result.ok) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to upload file',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        emitFileEvent(
          target.eventScope,
          'info',
          `Uploaded ${relPath} (${decoded.length} B) to ${target.label}`
        );
        res.json({
          ok: true,
          path: relPath,
          name: fileName,
          size: decoded.length,
          modifiedAt:
            result.data && typeof result.data.modifiedAt === 'number'
              ? result.data.modifiedAt
              : Date.now(),
          message: result.message || `Uploaded ${relPath}`,
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.post(`${basePath}/mkdir`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.body?.path, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid folder path' });
        return;
      }
      try {
        const result = await target.callRpc('file.mkdir', { path: relPath }, 15_000);
        if (!result.ok) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to create folder',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        emitFileEvent(target.eventScope, 'info', `Created folder ${relPath} on ${target.label}`);
        res.json({
          ok: true,
          path: relPath,
          message: result.message || `Created folder ${relPath}`,
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.post(`${basePath}/rename`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let fromRel = '';
      let toRel = '';
      try {
        fromRel = validateRelativeFilePath(req.body?.from, false);
        toRel = validateRelativeFilePath(req.body?.to, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      if (
        isProtectedPathForPlugin(fromRel, target.pluginName) ||
        isProtectedPathForPlugin(toRel, target.pluginName)
      ) {
        res.status(403).json({ error: 'Renaming protected plugin files or folders is not allowed.' });
        return;
      }
      try {
        const result = await target.callRpc('file.rename', { from: fromRel, to: toRel }, 15_000);
        if (!result.ok) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to rename item',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        emitFileEvent(
          target.eventScope,
          'warning',
          `Renamed ${fromRel} to ${toRel} on ${target.label}`
        );
        res.json({
          ok: true,
          from: fromRel,
          to: toRel,
          message: result.message || `Renamed to ${toRel}`,
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });

    app.delete(`${basePath}`, requireAuth, async (req, res) => {
      const target = resolveTarget(req);
      if (!target.ok) {
        res.status(target.status).json({ error: target.error });
        return;
      }
      let relPath = '';
      try {
        relPath = validateRelativeFilePath(req.body?.path ?? req.query.path, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path' });
        return;
      }
      if (isProtectedPathForPlugin(relPath, target.pluginName)) {
        res.status(403).json({ error: 'Deleting protected plugin files or folders is not allowed.' });
        return;
      }
      const recursive = Boolean(req.body?.recursive);
      try {
        const result = await target.callRpc(
          'file.delete',
          { path: relPath, recursive },
          25_000
        );
        if (!result.ok) {
          res.status(400).json({
            error: translateFileError(
              result.message || 'Unable to delete item',
              target.pluginName,
              target.translateError
            ),
          });
          return;
        }
        emitFileEvent(target.eventScope, 'warning', `Deleted ${relPath} on ${target.label}`);
        res.json({
          ok: true,
          path: relPath,
          deletedCount:
            result.data && typeof result.data.deletedCount === 'number'
              ? result.data.deletedCount
              : 1,
          message: result.message || `Deleted ${relPath}`,
        });
      } catch (err) {
        res.status(503).json({
          error: translateFileError(
            err instanceof Error ? err.message : `Unable to reach ${target.pluginName}`,
            target.pluginName,
            target.translateError
          ),
        });
      }
    });
  };

  registerFileManagerRoutes('/api/proxy/files', () => {
    if (!engine.isProxyConfigured()) {
      return { ok: false, status: 404, error: 'Velocity proxy is not configured' };
    }
    return {
      ok: true,
      label: engine.getProxyName() || 'Velocity Proxy',
      eventScope: 'proxy',
      pluginName: 'craftmatrix-proxy',
      callRpc: (action, params, timeoutMs) => bridgeManager.callRpc(action, params, timeoutMs),
      translateError: (raw) => translateBridgeTomlRpcError(raw),
    };
  });

  registerFileManagerRoutes('/api/nodes/:id/files', (req) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      return { ok: false, status: 404, error: 'Backend server not found' };
    }
    return {
      ok: true,
      label: backend.name,
      eventScope: 'node',
      pluginName: 'craftmatrix-server',
      callRpc: (action, params, timeoutMs) =>
        nodeBridgeManager.callRpc(backend.id, action, params, timeoutMs),
      translateError: (raw) => translateNodeConfigRpcError(raw, backend.name),
    };
  });

  // Hangar API v1 live proxy endpoints (supports both VELOCITY and PAPER platforms)
  app.get('/api/hangar/projects', requireAuth, async (req, res) => {
    try {
      const platform =
        typeof req.query.platform === 'string' && req.query.platform.toUpperCase() === 'PAPER'
          ? 'PAPER'
          : 'VELOCITY';
      const data = await searchHangarProjects({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        platform,
        limit: req.query.limit ? Number(req.query.limit) : 18,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to query Hangar API',
      });
    }
  });

  app.get('/api/hangar/projects/:slug/versions', requireAuth, async (req, res) => {
    try {
      const platform =
        typeof req.query.platform === 'string' && req.query.platform.toUpperCase() === 'PAPER'
          ? 'PAPER'
          : 'VELOCITY';
      const versions = await getHangarProjectVersionsWithReleases(req.params.slug, 15, {
        platform,
      });
      res.json({ versions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to fetch versions from Hangar',
      });
    }
  });

  app.get('/api/hangar/avatar', requireAuth, async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).end();
      return;
    }
    try {
      const { contentType, data } = await fetchHangarAvatar(rawUrl);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(data.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.status(200).send(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch plugin avatar';
      const status =
        message.includes('Disallowed') || message.includes('Unsupported') ? 400 : 502;
      res.status(status).end();
    }
  });

  // Per-server Minecraft plugins lifecycle (local storage + live craftmatrix-server push to server plugins/)
  app.post('/api/nodes/:id/plugins/install', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const slug = String(req.body?.slug || '');
      const version = req.body?.version ? String(req.body.version) : undefined;
      const scope = { nodeId: backend.id };
      const prevPlugin = engine.getNodePluginBySlug(backend.id, slug);
      const remotePluginsSnapshot = backend.nodeBridge?.remotePlugins ?? [];
      const { plugin, allPlugins } = await installHangarPlugin(slug, version, {
        platform: 'PAPER',
        nodeId: backend.id,
      });
      let latestPlugins = allPlugins;

      let syncedToServer = false;
      let syncWarning: string | null = null;
      if (nodeBridgeManager.isConnected(backend.id)) {
        const binary = await readPluginBinaryForBridge(plugin, scope);
        if (binary) {
          try {
            const rpcRes = await nodeBridgeManager.callRpc(
              backend.id,
              'plugin.install',
              binary,
              60_000
            );
            syncedToServer = rpcRes.ok;
            if (rpcRes.ok) {
              const superseded = collectSupersededPluginFiles(
                plugin,
                prevPlugin,
                remotePluginsSnapshot
              );
              if (superseded.length > 0) {
                await removeRemoteNodePluginFiles(backend.id, backend.name, superseded);
              }
              if (!plugin.enabled) {
                await nodeBridgeManager
                  .callRpc(backend.id, 'plugin.toggle', {
                    fileName: plugin.fileName,
                    enabled: false,
                  })
                  .catch(() => undefined);
              }
            } else if (rpcRes.message) {
              syncWarning = translateNodeConfigRpcError(rpcRes.message, backend.name);
            }
          } catch (rpcErr) {
            const rawMsg = rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-server sync failed';
            syncWarning = translateNodeConfigRpcError(rawMsg, backend.name);
          }
        }
      }

      if (syncedToServer) {
        const removedClear = engine.removePendingNodePluginRemoval(backend.id, plugin.slug);
        if (removedClear.changed) {
          broadcast({
            type: 'node:pendingPluginRemovals:updated',
            payload: { nodeId: backend.id, removals: removedClear.removals },
          });
        }
        const pendingAction = prevPlugin ? 'update' : 'install';
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          pendingAction,
          prevPlugin ? prevPlugin.installedVersion : null,
          scope
        );
      }

      const delta = engine.setNodePlugins(backend.id, latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        syncWarning ? 'warning' : 'success',
        `Installed ${updatedPlugin.name} v${updatedPlugin.installedVersion} on ${backend.name} from Hangar (${updatedPlugin.fileName})${
          syncedToServer ? ' · synced to server (restart to apply)' : ''
        }`
      );
      if (delta) broadcast({ type: 'node:plugins:delta', payload: { nodeId: backend.id, delta } });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: backend.id,
        targetLabel: backend.name,
        action: 'installed',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.status(201).json({
        ok: true,
        nodeId: backend.id,
        plugin: updatedPlugin,
        plugins: latestPlugins,
        syncedToServer,
        syncWarning,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to install Hangar plugin',
      });
    }
  });

  app.post('/api/nodes/:id/plugins/:slug/toggle', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const enabled = Boolean(req.body?.enabled);
      const scope = { nodeId: backend.id };
      const { plugin, allPlugins } = await togglePluginEnabled(req.params.slug, enabled, scope);
      let latestPlugins = allPlugins;

      let syncedToServer = false;
      let syncWarning: string | null = null;
      if (nodeBridgeManager.isConnected(backend.id)) {
        try {
          const rpcRes = await nodeBridgeManager.callRpc(backend.id, 'plugin.toggle', {
            fileName: plugin.fileName,
            enabled,
          });
          syncedToServer = rpcRes.ok;
          if (!rpcRes.ok && rpcRes.message) {
            syncWarning = translateNodeConfigRpcError(rpcRes.message, backend.name);
          }
        } catch (rpcErr) {
          const rawMsg = rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-server sync failed';
          syncWarning = translateNodeConfigRpcError(rawMsg, backend.name);
        }
      }

      if (syncedToServer) {
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          enabled ? 'enable' : 'disable',
          null,
          scope
        );
      }

      const delta = engine.setNodePlugins(backend.id, latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        syncWarning ? 'warning' : 'info',
        `${enabled ? 'Enabled' : 'Disabled'} ${updatedPlugin.name} on ${backend.name} (${updatedPlugin.fileName}${
          enabled ? '' : '.disabled'
        })${syncedToServer ? ' · synced to server (restart to apply)' : ''}`
      );
      if (delta) broadcast({ type: 'node:plugins:delta', payload: { nodeId: backend.id, delta } });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: backend.id,
        targetLabel: backend.name,
        action: enabled ? 'enabled' : 'disabled',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.json({
        ok: true,
        nodeId: backend.id,
        plugin: updatedPlugin,
        plugins: latestPlugins,
        syncedToServer,
        syncWarning,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to toggle plugin',
      });
    }
  });

  app.post('/api/nodes/:id/plugins/:slug/update', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const scope = { nodeId: backend.id };
      const prevPlugin = engine.getNodePluginBySlug(backend.id, req.params.slug);
      const remotePluginsSnapshot = backend.nodeBridge?.remotePlugins ?? [];
      const { plugin, allPlugins } = await installHangarPlugin(req.params.slug, undefined, {
        preferredChannel: prevPlugin?.channel || 'Release',
        platform: 'PAPER',
        nodeId: backend.id,
      });
      let latestPlugins = allPlugins;

      let syncedToServer = false;
      let syncWarning: string | null = null;
      if (nodeBridgeManager.isConnected(backend.id)) {
        const binary = await readPluginBinaryForBridge(plugin, scope);
        if (binary) {
          try {
            const rpcRes = await nodeBridgeManager.callRpc(
              backend.id,
              'plugin.install',
              binary,
              60_000
            );
            syncedToServer = rpcRes.ok;
            if (rpcRes.ok) {
              const superseded = collectSupersededPluginFiles(
                plugin,
                prevPlugin,
                remotePluginsSnapshot
              );
              if (superseded.length > 0) {
                await removeRemoteNodePluginFiles(backend.id, backend.name, superseded);
              }
            } else if (rpcRes.message) {
              syncWarning = translateNodeConfigRpcError(rpcRes.message, backend.name);
            }
          } catch (rpcErr) {
            const rawMsg = rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-server sync failed';
            syncWarning = translateNodeConfigRpcError(rawMsg, backend.name);
          }
        }
      }

      if (syncedToServer) {
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          'update',
          prevPlugin?.installedVersion ?? null,
          scope
        );
      }

      const delta = engine.setNodePlugins(backend.id, latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        syncWarning ? 'warning' : 'success',
        `Updated ${updatedPlugin.name} to v${updatedPlugin.installedVersion} on ${backend.name} from Hangar${
          syncedToServer ? ' · synced to server (restart to apply)' : ''
        }`
      );
      if (delta) broadcast({ type: 'node:plugins:delta', payload: { nodeId: backend.id, delta } });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: backend.id,
        targetLabel: backend.name,
        action: 'updated',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.json({
        ok: true,
        nodeId: backend.id,
        plugin: updatedPlugin,
        plugins: latestPlugins,
        syncedToServer,
        syncWarning,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update plugin',
      });
    }
  });

  app.post('/api/nodes/:id/plugins/check-updates', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const allPlugins = await checkAllPluginUpdates({
        platform: 'PAPER',
        nodeId: backend.id,
      });
      const delta = engine.setNodePlugins(backend.id, allPlugins);
      const outdated = allPlugins.filter((p) => p.updateAvailable).length;
      const evt = engine.addEvent(
        'plugin',
        outdated > 0 ? 'warning' : 'info',
        `Checked Hangar for updates on ${backend.name} across ${allPlugins.length} plugins (${outdated} update${outdated === 1 ? '' : 's'} available)`
      );
      if (delta) broadcast({ type: 'node:plugins:delta', payload: { nodeId: backend.id, delta } });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      for (const p of allPlugins) {
        if (p.updateAvailable && p.latestVersion) {
          emailAlertService.notifyUpdateAvailable({
            dedupeKey: `plugin:${backend.id}:${p.slug.toLowerCase()}`,
            targetId: backend.id,
            itemName: p.name,
            currentVersion: p.installedVersion,
            latestVersion: p.latestVersion,
            scopeLabel: backend.name,
          });
        }
      }
      res.json({ ok: true, nodeId: backend.id, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to check Hangar updates',
      });
    }
  });

  app.delete('/api/nodes/:id/plugins/:slug', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    try {
      const scope = { nodeId: backend.id };
      const { removedPlugin, allPlugins } = await uninstallPlugin(req.params.slug, scope);
      const delta = engine.setNodePlugins(backend.id, allPlugins);

      let syncedToServer = false;
      let syncWarning: string | null = null;
      if (nodeBridgeManager.isConnected(backend.id)) {
        try {
          const rpcRes = await nodeBridgeManager.callRpc(backend.id, 'plugin.uninstall', {
            fileName: removedPlugin.fileName,
          });
          syncedToServer = rpcRes.ok;
          if (!rpcRes.ok && rpcRes.message) {
            syncWarning = translateNodeConfigRpcError(rpcRes.message, backend.name);
          }
        } catch (rpcErr) {
          const rawMsg = rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-server sync failed';
          syncWarning = translateNodeConfigRpcError(rawMsg, backend.name);
        }
      }

      if (syncedToServer && removedPlugin.enabled) {
        const removals = engine.addPendingNodePluginRemoval(backend.id, {
          slug: removedPlugin.slug,
          name: removedPlugin.name,
          fileName: removedPlugin.fileName,
          version: removedPlugin.installedVersion,
          removedAt: Date.now(),
        });
        broadcast({
          type: 'node:pendingPluginRemovals:updated',
          payload: { nodeId: backend.id, removals },
        });
      }

      const evt = engine.addEvent(
        'plugin',
        'warning',
        `Uninstalled ${removedPlugin.name} from ${backend.name}${
          syncedToServer ? ' · removed from server plugins/ (restart to unload)' : ''
        }`
      );
      if (delta) broadcast({ type: 'node:plugins:delta', payload: { nodeId: backend.id, delta } });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: backend.id,
        targetLabel: backend.name,
        action: 'removed',
        pluginName: removedPlugin.name,
        version: removedPlugin.installedVersion,
      });
      res.json({
        ok: true,
        nodeId: backend.id,
        plugins: allPlugins,
        syncedToServer,
        syncWarning,
      });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Plugin not found',
      });
    }
  });

  app.post('/api/nodes/:id/plugins/remote/remove', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    if (!nodeBridgeManager.isConnected(backend.id)) {
      res.status(409).json({
        error: `craftmatrix-server is not connected for ${backend.name}.`,
      });
      return;
    }
    const rawFileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!rawFileName) {
      res.status(400).json({ error: 'Plugin JAR filename is required.' });
      return;
    }
    if (
      rawFileName.includes('/') ||
      rawFileName.includes('\\') ||
      rawFileName.includes('..') ||
      path.basename(rawFileName) !== rawFileName ||
      !/\.jar(?:\.disabled)?$/i.test(rawFileName)
    ) {
      res.status(400).json({ error: 'Invalid plugin JAR filename.' });
      return;
    }

    const remoteList = backend.nodeBridge?.remotePlugins ?? [];
    const matched = remoteList.find(
      (rp) => rp.fileName && rp.fileName.toLowerCase() === rawFileName.toLowerCase()
    );
    if (!matched || !matched.fileName) {
      res.status(404).json({
        error: `Plugin "${rawFileName}" is not currently reported by ${backend.name}.`,
      });
      return;
    }

    const matchedIdLower = matched.id.toLowerCase();
    const matchedFileLower = matched.fileName.toLowerCase();
    if (
      matchedIdLower === 'craftmatrix-server' ||
      matchedFileLower.includes('craftmatrix-server')
    ) {
      res.status(400).json({
        error: 'The craftmatrix-server companion plugin cannot be removed from the dashboard.',
      });
      return;
    }

    if (!/^[a-zA-Z0-9._+-]+\.jar(?:\.disabled)?$/i.test(matched.fileName)) {
      res.status(400).json({
        error: `Cannot automatically remove "${matched.fileName}" because its filename contains unsupported characters. Remove it from plugins/ using the File Manager instead.`,
      });
      return;
    }

    try {
      const rpcRes = await nodeBridgeManager.callRpc(backend.id, 'plugin.uninstall', {
        fileName: matched.fileName,
      });
      if (!rpcRes.ok) {
        res.status(502).json({
          error: translateNodeConfigRpcError(
            rpcRes.message || 'Failed to remove plugin from server',
            backend.name
          ),
        });
        return;
      }

      const removals = engine.addPendingNodePluginRemoval(backend.id, {
        slug: `remote:${matched.fileName.toLowerCase()}`,
        name: matched.name || matched.id || matched.fileName,
        fileName: matched.fileName,
        version: matched.version && matched.version !== 'unknown' ? matched.version : 'unknown',
        removedAt: Date.now(),
      });
      broadcast({
        type: 'node:pendingPluginRemovals:updated',
        payload: { nodeId: backend.id, removals },
      });

      const evt = engine.addEvent(
        'plugin',
        'warning',
        `Removed ${matched.name || matched.fileName} (${matched.fileName}) from ${backend.name} · restart to unload`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: backend.id,
        targetLabel: backend.name,
        action: 'removed',
        pluginName: matched.name || matched.fileName,
        version: matched.version || 'unknown',
      });

      res.json({
        ok: true,
        nodeId: backend.id,
        syncedToServer: true,
        message: rpcRes.message,
        pendingNodePluginRemovals: removals,
      });
    } catch (rpcErr) {
      const rawMsg =
        rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-server sync failed';
      res.status(502).json({
        error: translateNodeConfigRpcError(rawMsg, backend.name),
      });
    }
  });

  app.post('/api/nodes/:id/shutdown', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.replace(/[\r\n\0]/g, ' ').trim().slice(0, 200)
        : '';
    try {
      const result = await nodeBridgeManager.callRpc(backend.id, 'server.shutdown', { reason });
      if (!result.ok) {
        res.status(400).json({
          error: translateNodeConfigRpcError(
            result.message || 'Server shutdown failed',
            backend.name
          ),
        });
        return;
      }
      const evt = engine.addEvent(
        'node',
        'warning',
        `Initiated graceful shutdown on ${backend.name} via craftmatrix-server`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, message: result.message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'craftmatrix-server is not connected';
      res.status(400).json({ error: translateNodeConfigRpcError(msg, backend.name) });
    }
  });

  app.post('/api/nodes/:id/restart', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.replace(/[\r\n\0]/g, ' ').trim().slice(0, 200)
        : '';
    try {
      let result = await nodeBridgeManager.callRpc(backend.id, 'server.restart', { reason });
      let fallbackMessage: string | null = null;
      if (!result.ok && String(result.message || '').includes('Unsupported node bridge action')) {
        result = await nodeBridgeManager.callRpc(backend.id, 'server.shutdown', {
          reason: reason || 'Server restarting via CraftMatrix',
        });
        fallbackMessage = `Sent graceful shutdown to ${backend.name} for restart (update craftmatrix-server for native Spigot/Paper restart support).`;
      }
      if (!result.ok) {
        res.status(400).json({
          error: translateNodeConfigRpcError(
            result.message || 'Server restart failed',
            backend.name
          ),
        });
        return;
      }
      const message =
        fallbackMessage || result.message || `Initiated restart on ${backend.name} via craftmatrix-server`;
      const evt = engine.addEvent('node', 'warning', message);
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'craftmatrix-server is not connected';
      res.status(400).json({ error: translateNodeConfigRpcError(msg, backend.name) });
    }
  });

  app.get('/api/nodes/:id/software/updates', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    const currentRaw = backend.nodeBridge?.serverSoftware || backend.version || '';
    const parsed = parseServerSoftware(currentRaw);
    const requestedProject = typeof req.query?.project === 'string' ? req.query.project.trim().toLowerCase() : '';
    const project =
      requestedProject && isOfficialSoftwareProject(requestedProject) && requestedProject !== 'velocity'
        ? requestedProject
        : parsed.project && parsed.project !== 'velocity'
        ? parsed.project
        : null;

    let detectedJarFileName: string | null = null;
    let rootJars: string[] = [];
    let upgradeSupportedByBridge = false;
    const bridgeConnected = Boolean(backend.nodeBridge?.connected);

    if (bridgeConnected) {
      try {
        const info = await nodeBridgeManager.callRpc(backend.id, 'server.upgrade.info', {}, 10_000);
        if (info.ok && info.data) {
          upgradeSupportedByBridge = true;
          if (typeof info.data.detectedJarFileName === 'string') {
            detectedJarFileName = info.data.detectedJarFileName;
          }
          if (Array.isArray(info.data.rootJars)) {
            rootJars = info.data.rootJars.filter(
              (item): item is string => typeof item === 'string' && isValidTargetJarName(item)
            );
          }
        }
      } catch {
        upgradeSupportedByBridge = false;
      }
    }

    const status = await checkOfficialSoftwareUpdates({
      project,
      currentRaw,
      bridgeConnected,
      upgradeSupportedByBridge,
      detectedJarFileName,
      rootJars,
    });
    res.json(status);
  });

  app.post('/api/nodes/:id/software/upgrade', requireAuth, async (req, res) => {
    const backend = engine.getBackendById(req.params.id);
    if (!backend) {
      res.status(404).json({ error: 'Backend server not found' });
      return;
    }
    if (nodeUpgradeInFlight.has(backend.id)) {
      res.status(409).json({ error: `An upgrade is already in progress for ${backend.name}` });
      return;
    }

    const currentRaw = backend.nodeBridge?.serverSoftware || backend.version || '';
    const parsed = parseServerSoftware(currentRaw);
    const bodyProject = typeof req.body?.project === 'string' ? req.body.project.trim().toLowerCase() : '';
    const project =
      bodyProject && isOfficialSoftwareProject(bodyProject) && bodyProject !== 'velocity'
        ? bodyProject
        : parsed.project && parsed.project !== 'velocity'
        ? parsed.project
        : null;

    if (!project) {
      res.status(400).json({
        error: 'Automated official upgrades are supported for Paper, Folia, and Purpur servers.',
      });
      return;
    }

    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
    const targetJar = typeof req.body?.targetJar === 'string' ? req.body.targetJar.trim() : '';
    const requestedBuild =
      req.body?.build !== undefined && req.body?.build !== null && req.body?.build !== ''
        ? Number(req.body.build)
        : undefined;

    if (!version) {
      res.status(400).json({ error: `Target ${getProjectLabel(project)} version is required` });
      return;
    }
    if (!isValidTargetJarName(targetJar)) {
      res.status(400).json({
        error: 'Target JAR must be a simple filename ending in .jar (for example: server.jar)',
      });
      return;
    }
    if (requestedBuild !== undefined && (!Number.isSafeInteger(requestedBuild) || requestedBuild <= 0)) {
      res.status(400).json({ error: 'Invalid build number' });
      return;
    }
    if (!backend.nodeBridge?.connected) {
      res.status(409).json({ error: `Connect craftmatrix-server on ${backend.name} before upgrading` });
      return;
    }

    nodeUpgradeInFlight.add(backend.id);
    try {
      const artifact = await downloadOfficialSoftwareJar(project, version, requestedBuild);
      const outcome = await streamOfficialArtifactOverBridge({
        prefix: 'server',
        artifact,
        targetJar,
        callRpc: (action, payload, timeoutMs) =>
          nodeBridgeManager.callRpc(backend.id, action, payload, timeoutMs),
      });

      const evt = engine.addEvent(
        'node',
        outcome.stagedJar ? 'warning' : 'success',
        `Upgraded ${backend.name} (${targetJar}) to ${getProjectLabel(project)} ${artifact.version} b${artifact.build} from official source`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({
        ok: true,
        project,
        version: artifact.version,
        build: artifact.build,
        targetJar,
        backupJar: outcome.backupJar,
        stagedJar: outcome.stagedJar,
        fileName: artifact.fileName,
        sizeBytes: artifact.sizeBytes,
        checksumAlgorithm: artifact.checksumAlgorithm,
        checksum: artifact.checksum,
        restartRequired: true,
        message: outcome.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server upgrade failed';
      res.status(400).json({ error: translateNodeConfigRpcError(msg, backend.name) });
    } finally {
      nodeUpgradeInFlight.delete(backend.id);
    }
  });

  // Installed plugins lifecycle (local storage + live bridge push to Velocity plugins/)
  app.post('/api/plugins/install', requireAuth, async (req, res) => {
    try {
      const slug = String(req.body?.slug || '');
      const version = req.body?.version ? String(req.body.version) : undefined;
      const prevPlugin = engine.getPluginBySlug(slug);
      const remotePluginsSnapshot = engine.getState().bridge.remotePlugins;
      const { plugin, allPlugins } = await installHangarPlugin(slug, version);
      let latestPlugins = allPlugins;

      let syncedToProxy = false;
      if (bridgeManager.isConnected()) {
        const binary = await readPluginBinaryForBridge(plugin);
        if (binary) {
          const rpcRes = await bridgeManager
            .callRpc('plugin.install', binary, 60_000)
            .catch(() => ({ ok: false }));
          syncedToProxy = rpcRes.ok;
          if (rpcRes.ok) {
            const superseded = collectSupersededPluginFiles(
              plugin,
              prevPlugin,
              remotePluginsSnapshot
            );
            if (superseded.length > 0) {
              await removeRemotePluginFiles(superseded);
            }
            if (!plugin.enabled) {
              await bridgeManager
                .callRpc('plugin.toggle', { fileName: plugin.fileName, enabled: false })
                .catch(() => undefined);
            }
          }
        }
      }

      if (syncedToProxy) {
        const removedClear = engine.removePendingPluginRemoval(plugin.slug);
        if (removedClear.changed) {
          broadcast({
            type: 'pendingPluginRemovals:updated',
            payload: removedClear.removals,
          });
        }
        const pendingAction = prevPlugin ? 'update' : 'install';
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          pendingAction,
          prevPlugin ? prevPlugin.installedVersion : null
        );
      }

      const pluginsDelta = engine.setPlugins(latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        'success',
        `Installed ${updatedPlugin.name} v${updatedPlugin.installedVersion} from Hangar (${updatedPlugin.fileName})${
          syncedToProxy ? ' · synced to Velocity proxy (restart to apply)' : ''
        }`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: '__proxy__',
        targetLabel: engine.getProxyName() || 'Velocity Proxy',
        action: 'installed',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.status(201).json({
        ok: true,
        plugin: updatedPlugin,
        plugins: latestPlugins,
        syncedToProxy,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to install Hangar plugin',
      });
    }
  });

  app.post('/api/plugins/:slug/toggle', requireAuth, async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      const { plugin, allPlugins } = await togglePluginEnabled(req.params.slug, enabled);
      let latestPlugins = allPlugins;

      let syncedToProxy = false;
      if (bridgeManager.isConnected()) {
        const rpcRes = await bridgeManager
          .callRpc('plugin.toggle', { fileName: plugin.fileName, enabled })
          .catch(() => ({ ok: false }));
        syncedToProxy = rpcRes.ok;
      }

      if (syncedToProxy) {
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          enabled ? 'enable' : 'disable'
        );
      }

      const pluginsDelta = engine.setPlugins(latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        'info',
        `${enabled ? 'Enabled' : 'Disabled'} plugin ${updatedPlugin.name} (${updatedPlugin.fileName}${
          enabled ? '' : '.disabled'
        })${syncedToProxy ? ' · synced to Velocity proxy (restart to apply)' : ''}`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: '__proxy__',
        targetLabel: engine.getProxyName() || 'Velocity Proxy',
        action: enabled ? 'enabled' : 'disabled',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.json({ ok: true, plugin: updatedPlugin, plugins: latestPlugins, syncedToProxy });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to toggle plugin',
      });
    }
  });

  app.post('/api/plugins/:slug/update', requireAuth, async (req, res) => {
    try {
      const prevPlugin = engine.getPluginBySlug(req.params.slug);
      const remotePluginsSnapshot = engine.getState().bridge.remotePlugins;
      const { plugin, allPlugins } = await installHangarPlugin(req.params.slug, undefined, {
        preferredChannel: prevPlugin?.channel || 'Release',
      });
      let latestPlugins = allPlugins;

      let syncedToProxy = false;
      if (bridgeManager.isConnected()) {
        const binary = await readPluginBinaryForBridge(plugin);
        if (binary) {
          const rpcRes = await bridgeManager
            .callRpc('plugin.install', binary, 60_000)
            .catch(() => ({ ok: false }));
          syncedToProxy = rpcRes.ok;
          if (rpcRes.ok) {
            const superseded = collectSupersededPluginFiles(
              plugin,
              prevPlugin,
              remotePluginsSnapshot
            );
            if (superseded.length > 0) {
              await removeRemotePluginFiles(superseded);
            }
          }
        }
      }

      if (syncedToProxy) {
        latestPlugins = await setPluginPendingAction(
          plugin.slug,
          'update',
          prevPlugin?.installedVersion ?? null
        );
      }

      const pluginsDelta = engine.setPlugins(latestPlugins);
      const updatedPlugin =
        latestPlugins.find((p) => p.slug.toLowerCase() === plugin.slug.toLowerCase()) ?? plugin;

      const evt = engine.addEvent(
        'plugin',
        'success',
        `Updated ${updatedPlugin.name} to v${updatedPlugin.installedVersion} from Hangar${
          syncedToProxy ? ' · synced to Velocity proxy (restart to apply)' : ''
        }`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: '__proxy__',
        targetLabel: engine.getProxyName() || 'Velocity Proxy',
        action: 'updated',
        pluginName: updatedPlugin.name,
        version: updatedPlugin.installedVersion,
      });
      res.json({ ok: true, plugin: updatedPlugin, plugins: latestPlugins, syncedToProxy });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update plugin',
      });
    }
  });

  app.post('/api/plugins/check-updates', requireAuth, async (_req, res) => {
    try {
      const allPlugins = await checkAllPluginUpdates();
      const pluginsDelta = engine.setPlugins(allPlugins);
      const outdated = allPlugins.filter((p) => p.updateAvailable).length;
      const evt = engine.addEvent(
        'plugin',
        outdated > 0 ? 'warning' : 'info',
        `Checked Hangar for updates across ${allPlugins.length} plugins (${outdated} update${outdated === 1 ? '' : 's'} available)`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      for (const p of allPlugins) {
        if (p.updateAvailable && p.latestVersion) {
          emailAlertService.notifyUpdateAvailable({
            dedupeKey: `plugin:proxy:${p.slug.toLowerCase()}`,
            targetId: '__proxy__',
            itemName: p.name,
            currentVersion: p.installedVersion,
            latestVersion: p.latestVersion,
            scopeLabel: engine.getProxyName() || 'Velocity Proxy',
          });
        }
      }
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to check Hangar updates',
      });
    }
  });

  app.delete('/api/plugins/:slug', requireAuth, async (req, res) => {
    try {
      const { removedPlugin, allPlugins } = await uninstallPlugin(req.params.slug);
      const pluginsDelta = engine.setPlugins(allPlugins);

      let syncedToProxy = false;
      if (bridgeManager.isConnected()) {
        const rpcRes = await bridgeManager
          .callRpc('plugin.uninstall', { fileName: removedPlugin.fileName })
          .catch(() => ({ ok: false }));
        syncedToProxy = rpcRes.ok;
      }

      if (syncedToProxy && removedPlugin.enabled) {
        const removals = engine.addPendingPluginRemoval({
          slug: removedPlugin.slug,
          name: removedPlugin.name,
          fileName: removedPlugin.fileName,
          version: removedPlugin.installedVersion,
          removedAt: Date.now(),
        });
        broadcast({ type: 'pendingPluginRemovals:updated', payload: removals });
      }

      const evt = engine.addEvent(
        'plugin',
        'warning',
        `Uninstalled plugin ${removedPlugin.name}${
          syncedToProxy ? ' · removed from Velocity proxy (restart to unload)' : ''
        }`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: '__proxy__',
        targetLabel: engine.getProxyName() || 'Velocity Proxy',
        action: 'removed',
        pluginName: removedPlugin.name,
        version: removedPlugin.installedVersion,
      });
      res.json({ ok: true, plugins: allPlugins, syncedToProxy });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Plugin not found',
      });
    }
  });

  app.post('/api/plugins/remote/remove', requireAuth, async (req, res) => {
    if (!bridgeManager.isConnected()) {
      res.status(409).json({
        error: 'craftmatrix-proxy is not connected to the Velocity proxy.',
      });
      return;
    }
    const rawFileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!rawFileName) {
      res.status(400).json({ error: 'Plugin JAR filename is required.' });
      return;
    }
    if (
      rawFileName.includes('/') ||
      rawFileName.includes('\\') ||
      rawFileName.includes('..') ||
      path.basename(rawFileName) !== rawFileName ||
      !/\.jar(?:\.disabled)?$/i.test(rawFileName)
    ) {
      res.status(400).json({ error: 'Invalid plugin JAR filename.' });
      return;
    }

    const remoteList = engine.getState().bridge.remotePlugins;
    const matched = remoteList.find(
      (rp) => rp.fileName && rp.fileName.toLowerCase() === rawFileName.toLowerCase()
    );
    if (!matched || !matched.fileName) {
      res.status(404).json({
        error: `Plugin "${rawFileName}" is not currently reported by Velocity.`,
      });
      return;
    }

    const matchedIdLower = matched.id.toLowerCase();
    const matchedFileLower = matched.fileName.toLowerCase();
    if (
      matchedIdLower === 'craftmatrix-proxy' ||
      matchedFileLower.includes('craftmatrix-proxy')
    ) {
      res.status(400).json({
        error: 'The craftmatrix-proxy companion plugin cannot be removed from the dashboard.',
      });
      return;
    }

    if (!/^[a-zA-Z0-9._+-]+\.jar(?:\.disabled)?$/i.test(matched.fileName)) {
      res.status(400).json({
        error: `Cannot automatically remove "${matched.fileName}" because its filename contains unsupported characters. Remove it from plugins/ using the File Manager instead.`,
      });
      return;
    }

    try {
      const rpcRes = await bridgeManager.callRpc('plugin.uninstall', {
        fileName: matched.fileName,
      });
      if (!rpcRes.ok) {
        res.status(502).json({
          error: translateBridgeTomlRpcError(
            rpcRes.message || 'Failed to remove plugin from Velocity proxy'
          ),
        });
        return;
      }

      const removals = engine.addPendingPluginRemoval({
        slug: `remote:${matched.fileName.toLowerCase()}`,
        name: matched.name || matched.id || matched.fileName,
        fileName: matched.fileName,
        version: matched.version && matched.version !== 'unknown' ? matched.version : 'unknown',
        removedAt: Date.now(),
      });
      broadcast({ type: 'pendingPluginRemovals:updated', payload: removals });

      const evt = engine.addEvent(
        'plugin',
        'warning',
        `Removed ${matched.name || matched.fileName} (${matched.fileName}) from Velocity proxy · restart to unload`
      );
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      emailAlertService.notifyPluginChange({
        targetId: '__proxy__',
        targetLabel: engine.getProxyName() || 'Velocity Proxy',
        action: 'removed',
        pluginName: matched.name || matched.fileName,
        version: matched.version || 'unknown',
      });

      res.json({
        ok: true,
        syncedToProxy: true,
        message: rpcRes.message,
        pendingPluginRemovals: removals,
      });
    } catch (rpcErr) {
      res.status(502).json({
        error: translateBridgeTomlRpcError(
          rpcErr instanceof Error ? rpcErr.message : 'craftmatrix-proxy sync failed'
        ),
      });
    }
  });

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CraftMatrix server listening on http://0.0.0.0:${PORT}`);
  });

  const runtimeRefreshInterval = setInterval(() => {
    if (persistedConfig && wss.clients.size > 0) {
      void refreshRuntimeAndContainerStates(true).catch(() => undefined);
    }
  }, 15_000);
  runtimeRefreshInterval.unref();

  const shutdown = () => {
    clearInterval(runtimeRefreshInterval);
    telemetryScheduler.stop();
    bridgeManager.dispose();
    nodeBridgeManager.dispose();
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    engine.setLogPersistenceListener(null);
    emailAlertService.dispose();
    notificationService.dispose();
    flushPendingLogs();
    engine.dispose();
    statsDb.close();
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close();
    wssBridge.close();
    wssNodeBridge.close();
    const forceTimer = setTimeout(() => process.exit(0), 3000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
