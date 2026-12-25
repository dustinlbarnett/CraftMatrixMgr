import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  ArchivedVolume,
  ConfigBackupPayload,
  EmailAlertCategories,
  EmailAlertConfig,
  EmailAlertUpdatePayload,
  EmailSmtpSecurity,
  HostConnectionType,
  LogRetentionMode,
  ManagedContainerMeta,
  PortalMetadata,
  PushAlertsConfig,
  PushAlertsUpdatePayload,
  PushSubscriptionPublic,
  WebhookAlertsConfig,
  WebhookAlertsUpdatePayload,
  WebhookEndpointPublic,
  WebhookFormat,
} from '../src/types/velocity.ts';

export interface PersistedBackendConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  maxPlayers: number;
  bridgeToken?: string;
  bridgeTokenCreatedAt?: number;
  bridgeTokenRotatedAt?: number;
  role?: 'lobby' | 'game';
  container?: ManagedContainerMeta;
  portal?: PortalMetadata;
}

export interface PersistedCoreStackConfig {
  initialized: boolean;
  initializedAt: number | null;
  networkName: string;
  proxyImage: string;
  serverImage: string;
  publicPort: number;
  lobbyId: string;
  proxyContainerName: string;
  proxyContainerId: string | null;
  proxyVolumeName: string;
  proxyMemoryMb: number;
  forwardingSecret: string;
  hostId?: string;
}

export interface PersistedContainerHostConfig {
  id: string;
  name: string;
  isLocal: boolean;
  connectionType: HostConnectionType;
  endpoint: string;
  advertiseHost: string;
  networkName: string;
  portRangeStart: number;
  portRangeEnd: number;
  craftmatrixUrl: string;
  tlsCa?: string;
  tlsCert?: string;
  tlsKey?: string;
  tlsInsecureSkipVerify?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PersistedPortalApiConfig {
  enabled: boolean;
  apiKey: string;
  createdAt: number;
  rotatedAt?: number;
}

export interface PersistedAuthConfig {
  username: string;
  passwordHash: string;
  createdAt: number;
}

export interface PersistedProxyConfig {
  name: string;
  host: string;
  port: number;
  probeIntervalMs: number;
}

export interface PersistedBridgeConfig {
  token: string;
  createdAt: number;
  rotatedAt?: number;
}

export interface PersistedTelemetryStorageConfig {
  sqliteEnabled: boolean;
  retentionHours: number;
}

export interface PersistedLogStorageConfig {
  enabled: boolean;
  mode: LogRetentionMode;
  maxSizeMb: number;
  maxAgeHours: number;
  maxEntries: number;
}

export interface PersistedEmailAlertConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: EmailSmtpSecurity;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  recipients: string[];
  cooldownMinutes: number;
  sendRecoveryEmails: boolean;
  highLatencyThresholdMs: number;
  highLatencyConsecutiveChecks: number;
  suspiciousLogonThreshold: number;
  suspiciousLogonWindowMinutes: number;
  suspiciousWatchedUsernames: string[];
  categories: EmailAlertCategories;
}

export interface PersistedPushSubscription {
  id: string;
  deviceName: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
  createdAt: number;
  lastSentAt: number | null;
  lastError: string | null;
}

export interface PersistedPushAlertsConfig {
  enabled: boolean;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  sendRecovery: boolean;
  categories: EmailAlertCategories;
  subscriptions: PersistedPushSubscription[];
}

export interface PersistedWebhookEndpoint {
  id: string;
  name: string;
  url: string;
  format: WebhookFormat;
  enabled: boolean;
  secret: string;
  createdAt: number;
  lastSentAt: number | null;
  lastError: string | null;
}

export interface PersistedWebhookAlertsConfig {
  enabled: boolean;
  sendRecovery: boolean;
  categories: EmailAlertCategories;
  endpoints: PersistedWebhookEndpoint[];
}

export interface PersistedAppConfig {
  auth: PersistedAuthConfig;
  proxy: PersistedProxyConfig | null;
  backends: PersistedBackendConfig[];
  bridge?: PersistedBridgeConfig;
  telemetryStorage?: PersistedTelemetryStorageConfig;
  logStorage?: PersistedLogStorageConfig;
  emailAlerts?: PersistedEmailAlertConfig;
  pushAlerts?: PersistedPushAlertsConfig;
  webhookAlerts?: PersistedWebhookAlertsConfig;
  coreStack?: PersistedCoreStackConfig;
  portalApi?: PersistedPortalApiConfig;
  archivedVolumes?: ArchivedVolume[];
  hosts?: PersistedContainerHostConfig[];
  updatedAt: number;
}

export const DEFAULT_TELEMETRY_STORAGE: PersistedTelemetryStorageConfig = {
  sqliteEnabled: true,
  retentionHours: 24,
};

export const DEFAULT_LOG_STORAGE: PersistedLogStorageConfig = {
  enabled: true,
  mode: 'size',
  maxSizeMb: 10,
  maxAgeHours: 168,
  maxEntries: 50_000,
};

export const DEFAULT_EMAIL_ALERT_CATEGORIES: EmailAlertCategories = {
  server_status: true,
  bridge_status: true,
  updates_available: true,
  high_latency: true,
  plugin_changes: true,
  console_errors: true,
  suspicious_logons: true,
};

export const DEFAULT_EMAIL_ALERT_CONFIG: PersistedEmailAlertConfig = {
  enabled: false,
  host: '',
  port: 587,
  security: 'starttls',
  username: '',
  password: '',
  fromEmail: '',
  fromName: 'CraftMatrix',
  recipients: [],
  cooldownMinutes: 15,
  sendRecoveryEmails: true,
  highLatencyThresholdMs: 250,
  highLatencyConsecutiveChecks: 3,
  suspiciousLogonThreshold: 5,
  suspiciousLogonWindowMinutes: 2,
  suspiciousWatchedUsernames: [],
  categories: { ...DEFAULT_EMAIL_ALERT_CATEGORIES },
};

export const DEFAULT_PUSH_ALERTS_CONFIG: PersistedPushAlertsConfig = {
  enabled: false,
  vapidPublicKey: '',
  vapidPrivateKey: '',
  vapidSubject: 'mailto:alerts@craftmatrix.local',
  sendRecovery: true,
  categories: { ...DEFAULT_EMAIL_ALERT_CATEGORIES },
  subscriptions: [],
};

export const DEFAULT_WEBHOOK_ALERTS_CONFIG: PersistedWebhookAlertsConfig = {
  enabled: false,
  sendRecovery: true,
  categories: { ...DEFAULT_EMAIL_ALERT_CATEGORIES },
  endpoints: [],
};

export function generateBridgeToken(): string {
  return `vm_br_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateNodeBridgeToken(): string {
  return `vm_node_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateForwardingSecret(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function generatePortalApiKey(): string {
  return `cm_portal_${crypto.randomBytes(24).toString('base64url')}`;
}

export function maskBridgeToken(token?: string | null): string {
  if (!token || token.length < 10) return 'Not configured';
  return `${token.slice(0, 8)}••••••••${token.slice(-4)}`;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.resolve(DATA_DIR, 'config.json');

// Verify CONFIG_PATH stays strictly confined inside DATA_DIR
if (!CONFIG_PATH.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Configuration path escapes confined data directory');
}

export class SetupAlreadyCompletedError extends Error {
  constructor() {
    super('Initial setup has already been completed');
    this.name = 'SetupAlreadyCompletedError';
  }
}

let writeQueue: Promise<void> = Promise.resolve();

function serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function isValidPersistedConfig(raw: unknown): raw is PersistedAppConfig {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<PersistedAppConfig>;
  if (
    !obj.auth ||
    typeof obj.auth.username !== 'string' ||
    !obj.auth.username.trim() ||
    typeof obj.auth.passwordHash !== 'string' ||
    !obj.auth.passwordHash.includes(':')
  ) {
    return false;
  }
  if (obj.proxy !== null && obj.proxy !== undefined) {
    if (
      typeof obj.proxy !== 'object' ||
      typeof obj.proxy.host !== 'string' ||
      !obj.proxy.host.trim() ||
      !Number.isInteger(obj.proxy.port)
    ) {
      return false;
    }
  }
  return true;
}

async function writeAtomicConfig(config: PersistedAppConfig): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${CONFIG_PATH}.tmp-${crypto.randomUUID()}`;
  const content = JSON.stringify(config, null, 2);
  await fs.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tempPath, CONFIG_PATH);
}

export async function loadAppConfig(): Promise<PersistedAppConfig | null> {
  try {
    const raw = await fs.readFile(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!isValidPersistedConfig(parsed)) {
      return null;
    }
    let mutated = false;
    const rawBackends = Array.isArray(parsed.backends) ? parsed.backends : [];
    const now = Date.now();
    const backendsWithTokens = rawBackends.map((b) => {
      if (b.bridgeToken && b.bridgeToken.trim()) {
        return b;
      }
      mutated = true;
      return {
        ...b,
        bridgeToken: generateNodeBridgeToken(),
        bridgeTokenCreatedAt: now,
      };
    });

    const normalized: PersistedAppConfig = {
      ...parsed,
      proxy: parsed.proxy ?? null,
      backends: backendsWithTokens,
      telemetryStorage: normalizeTelemetryStorage(parsed.telemetryStorage),
      logStorage: normalizeLogStorage(parsed.logStorage),
      emailAlerts: normalizeEmailAlertConfig(parsed.emailAlerts),
      pushAlerts: normalizePushAlertsConfig(parsed.pushAlerts),
      webhookAlerts: normalizeWebhookAlertsConfig(parsed.webhookAlerts),
    };
    if (
      !parsed.telemetryStorage ||
      !parsed.logStorage ||
      !parsed.emailAlerts ||
      !parsed.pushAlerts ||
      !parsed.webhookAlerts
    ) {
      mutated = true;
    }
    if (!normalized.bridge?.token) {
      normalized.bridge = {
        token: generateBridgeToken(),
        createdAt: now,
      };
      mutated = true;
    }
    if (!normalized.portalApi?.apiKey) {
      normalized.portalApi = {
        enabled: true,
        apiKey: generatePortalApiKey(),
        createdAt: now,
      };
      mutated = true;
    }
    if (!Array.isArray(normalized.archivedVolumes)) {
      normalized.archivedVolumes = [];
      mutated = true;
    }
    const normalizedHosts = normalizeHosts(parsed.hosts, now);
    normalized.hosts = normalizedHosts;
    if (!Array.isArray(parsed.hosts) || parsed.hosts.length === 0) {
      mutated = true;
    }
    if (mutated) {
      normalized.updatedAt = now;
      await writeAtomicConfig(normalized);
    }
    return normalized;
  } catch {
    return null;
  }
}

export function normalizeTelemetryStorage(
  raw?: Partial<PersistedTelemetryStorageConfig> | null
): PersistedTelemetryStorageConfig {
  const sqliteEnabled =
    raw && typeof raw.sqliteEnabled === 'boolean'
      ? raw.sqliteEnabled
      : DEFAULT_TELEMETRY_STORAGE.sqliteEnabled;
  const rawHours = Number(raw?.retentionHours ?? DEFAULT_TELEMETRY_STORAGE.retentionHours);
  const retentionHours = Number.isFinite(rawHours)
    ? Math.min(Math.max(Math.trunc(rawHours), 1), 720)
    : DEFAULT_TELEMETRY_STORAGE.retentionHours;
  return {
    sqliteEnabled,
    retentionHours,
  };
}

export function normalizeLogStorage(
  raw?: Partial<PersistedLogStorageConfig> | null
): PersistedLogStorageConfig {
  const enabled =
    raw && typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_LOG_STORAGE.enabled;
  const mode: LogRetentionMode =
    raw?.mode === 'size' || raw?.mode === 'age' || raw?.mode === 'count'
      ? raw.mode
      : DEFAULT_LOG_STORAGE.mode;
  const rawSizeMb = Number(raw?.maxSizeMb ?? DEFAULT_LOG_STORAGE.maxSizeMb);
  const maxSizeMb = Number.isFinite(rawSizeMb)
    ? Math.min(Math.max(Math.trunc(rawSizeMb), 1), 1024)
    : DEFAULT_LOG_STORAGE.maxSizeMb;
  const rawAgeHours = Number(raw?.maxAgeHours ?? DEFAULT_LOG_STORAGE.maxAgeHours);
  const maxAgeHours = Number.isFinite(rawAgeHours)
    ? Math.min(Math.max(Math.trunc(rawAgeHours), 1), 8760)
    : DEFAULT_LOG_STORAGE.maxAgeHours;
  const rawMaxEntries = Number(raw?.maxEntries ?? DEFAULT_LOG_STORAGE.maxEntries);
  const maxEntries = Number.isFinite(rawMaxEntries)
    ? Math.min(Math.max(Math.trunc(rawMaxEntries), 500), 1_000_000)
    : DEFAULT_LOG_STORAGE.maxEntries;

  return {
    enabled,
    mode,
    maxSizeMb,
    maxAgeHours,
    maxEntries,
  };
}

const SIMPLE_EMAIL_REGEX = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/;

function stripHeaderControls(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function isValidEmailAddress(value: string): boolean {
  const clean = value.trim();
  return clean.length >= 5 && clean.length <= 254 && SIMPLE_EMAIL_REGEX.test(clean);
}

export function normalizeRecipientList(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((v) => String(v ?? ''))
    : typeof raw === 'string'
    ? raw.split(/[,;\n]+/)
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = stripHeaderControls(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!isValidEmailAddress(clean) || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 25) break;
  }
  return out;
}

export function normalizeWatchedUsernames(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((v) => String(v ?? ''))
    : typeof raw === 'string'
    ? raw.split(/[,;\n]+/)
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = stripHeaderControls(item).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

export function normalizeEmailAlertConfig(
  raw?: Partial<PersistedEmailAlertConfig> | null
): PersistedEmailAlertConfig {
  const enabled = Boolean(raw?.enabled);
  const host = stripHeaderControls(String(raw?.host ?? '')).slice(0, 253);
  const rawPort = Number(raw?.port ?? DEFAULT_EMAIL_ALERT_CONFIG.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
    ? rawPort
    : DEFAULT_EMAIL_ALERT_CONFIG.port;
  const security: EmailSmtpSecurity =
    raw?.security === 'starttls' || raw?.security === 'tls' || raw?.security === 'none'
      ? raw.security
      : DEFAULT_EMAIL_ALERT_CONFIG.security;
  const username = stripHeaderControls(String(raw?.username ?? '')).slice(0, 254);
  const password = typeof raw?.password === 'string' ? raw.password.slice(0, 512) : '';
  const fromEmail = stripHeaderControls(String(raw?.fromEmail ?? '')).slice(0, 254);
  const fromName =
    stripHeaderControls(String(raw?.fromName ?? DEFAULT_EMAIL_ALERT_CONFIG.fromName)).slice(0, 80) ||
    DEFAULT_EMAIL_ALERT_CONFIG.fromName;
  const recipients = normalizeRecipientList(raw?.recipients);
  const rawCooldown = Number(raw?.cooldownMinutes ?? DEFAULT_EMAIL_ALERT_CONFIG.cooldownMinutes);
  const cooldownMinutes = Number.isFinite(rawCooldown)
    ? Math.min(Math.max(Math.trunc(rawCooldown), 1), 1440)
    : DEFAULT_EMAIL_ALERT_CONFIG.cooldownMinutes;
  const sendRecoveryEmails =
    typeof raw?.sendRecoveryEmails === 'boolean'
      ? raw.sendRecoveryEmails
      : DEFAULT_EMAIL_ALERT_CONFIG.sendRecoveryEmails;
  const rawLatency = Number(
    raw?.highLatencyThresholdMs ?? DEFAULT_EMAIL_ALERT_CONFIG.highLatencyThresholdMs
  );
  const highLatencyThresholdMs = Number.isFinite(rawLatency)
    ? Math.min(Math.max(Math.trunc(rawLatency), 50), 5000)
    : DEFAULT_EMAIL_ALERT_CONFIG.highLatencyThresholdMs;
  const rawChecks = Number(
    raw?.highLatencyConsecutiveChecks ?? DEFAULT_EMAIL_ALERT_CONFIG.highLatencyConsecutiveChecks
  );
  const highLatencyConsecutiveChecks = Number.isFinite(rawChecks)
    ? Math.min(Math.max(Math.trunc(rawChecks), 1), 20)
    : DEFAULT_EMAIL_ALERT_CONFIG.highLatencyConsecutiveChecks;
  const rawSuspThreshold = Number(
    raw?.suspiciousLogonThreshold ?? DEFAULT_EMAIL_ALERT_CONFIG.suspiciousLogonThreshold
  );
  const suspiciousLogonThreshold = Number.isFinite(rawSuspThreshold)
    ? Math.min(Math.max(Math.trunc(rawSuspThreshold), 2), 100)
    : DEFAULT_EMAIL_ALERT_CONFIG.suspiciousLogonThreshold;
  const rawSuspWindow = Number(
    raw?.suspiciousLogonWindowMinutes ?? DEFAULT_EMAIL_ALERT_CONFIG.suspiciousLogonWindowMinutes
  );
  const suspiciousLogonWindowMinutes = Number.isFinite(rawSuspWindow)
    ? Math.min(Math.max(Math.trunc(rawSuspWindow), 1), 60)
    : DEFAULT_EMAIL_ALERT_CONFIG.suspiciousLogonWindowMinutes;
  const suspiciousWatchedUsernames = normalizeWatchedUsernames(raw?.suspiciousWatchedUsernames);

  const rawCats = raw?.categories ?? ({} as Partial<EmailAlertCategories>);
  const categories: EmailAlertCategories = {
    server_status:
      typeof rawCats.server_status === 'boolean'
        ? rawCats.server_status
        : DEFAULT_EMAIL_ALERT_CATEGORIES.server_status,
    bridge_status:
      typeof rawCats.bridge_status === 'boolean'
        ? rawCats.bridge_status
        : DEFAULT_EMAIL_ALERT_CATEGORIES.bridge_status,
    updates_available:
      typeof rawCats.updates_available === 'boolean'
        ? rawCats.updates_available
        : DEFAULT_EMAIL_ALERT_CATEGORIES.updates_available,
    high_latency:
      typeof rawCats.high_latency === 'boolean'
        ? rawCats.high_latency
        : DEFAULT_EMAIL_ALERT_CATEGORIES.high_latency,
    plugin_changes:
      typeof rawCats.plugin_changes === 'boolean'
        ? rawCats.plugin_changes
        : DEFAULT_EMAIL_ALERT_CATEGORIES.plugin_changes,
    console_errors:
      typeof rawCats.console_errors === 'boolean'
        ? rawCats.console_errors
        : DEFAULT_EMAIL_ALERT_CATEGORIES.console_errors,
    suspicious_logons:
      typeof rawCats.suspicious_logons === 'boolean'
        ? rawCats.suspicious_logons
        : DEFAULT_EMAIL_ALERT_CATEGORIES.suspicious_logons,
  };

  return {
    enabled,
    host,
    port,
    security,
    username,
    password,
    fromEmail,
    fromName,
    recipients,
    cooldownMinutes,
    sendRecoveryEmails,
    highLatencyThresholdMs,
    highLatencyConsecutiveChecks,
    suspiciousLogonThreshold,
    suspiciousLogonWindowMinutes,
    suspiciousWatchedUsernames,
    categories,
  };
}

export function toPublicEmailAlertConfig(config: PersistedEmailAlertConfig): EmailAlertConfig {
  const normalized = normalizeEmailAlertConfig(config);
  const { password, ...rest } = normalized;
  return {
    ...rest,
    hasPassword: password.length > 0,
  };
}

export function mergeEmailAlertConfig(
  current: PersistedEmailAlertConfig,
  patch: EmailAlertUpdatePayload
): PersistedEmailAlertConfig {
  const nextPassword = patch.clearPassword
    ? ''
    : typeof patch.password === 'string' && patch.password.length > 0
    ? patch.password
    : current.password;

  return normalizeEmailAlertConfig({
    ...current,
    ...patch,
    password: nextPassword,
    categories: patch.categories
      ? {
          ...current.categories,
          ...patch.categories,
        }
      : current.categories,
  });
}

function normalizeCategories(raw?: Partial<EmailAlertCategories> | null): EmailAlertCategories {
  const src = raw ?? {};
  return {
    server_status:
      typeof src.server_status === 'boolean'
        ? src.server_status
        : DEFAULT_EMAIL_ALERT_CATEGORIES.server_status,
    bridge_status:
      typeof src.bridge_status === 'boolean'
        ? src.bridge_status
        : DEFAULT_EMAIL_ALERT_CATEGORIES.bridge_status,
    updates_available:
      typeof src.updates_available === 'boolean'
        ? src.updates_available
        : DEFAULT_EMAIL_ALERT_CATEGORIES.updates_available,
    high_latency:
      typeof src.high_latency === 'boolean'
        ? src.high_latency
        : DEFAULT_EMAIL_ALERT_CATEGORIES.high_latency,
    plugin_changes:
      typeof src.plugin_changes === 'boolean'
        ? src.plugin_changes
        : DEFAULT_EMAIL_ALERT_CATEGORIES.plugin_changes,
    console_errors:
      typeof src.console_errors === 'boolean'
        ? src.console_errors
        : DEFAULT_EMAIL_ALERT_CATEGORIES.console_errors,
    suspicious_logons:
      typeof src.suspicious_logons === 'boolean'
        ? src.suspicious_logons
        : DEFAULT_EMAIL_ALERT_CATEGORIES.suspicious_logons,
  };
}

function extractUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return 'unknown';
  }
}

export function maskWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length === 0) return `${parsed.protocol}//${parsed.host}`;
    if (segments.length === 1) return `${parsed.protocol}//${parsed.host}/${segments[0].slice(0, 8)}...`;
    const last = segments[segments.length - 1];
    const maskedLast = last.length > 6 ? `${last.slice(0, 3)}••••${last.slice(-3)}` : '••••';
    return `${parsed.protocol}//${parsed.host}/${segments.slice(0, -1).join('/')}/${maskedLast}`;
  } catch {
    return 'Invalid URL';
  }
}

export function normalizePushAlertsConfig(
  raw?: Partial<PersistedPushAlertsConfig> | null
): PersistedPushAlertsConfig {
  const subs = Array.isArray(raw?.subscriptions)
    ? raw.subscriptions
        .filter(
          (s): s is PersistedPushSubscription =>
            Boolean(s) &&
            typeof s.id === 'string' &&
            typeof s.endpoint === 'string' &&
            typeof s.p256dh === 'string' &&
            typeof s.auth === 'string'
        )
        .slice(0, 50)
        .map((s) => ({
          id: s.id.slice(0, 64),
          deviceName: stripHeaderControls(String(s.deviceName || 'Device')).slice(0, 64) || 'Device',
          endpoint: String(s.endpoint).slice(0, 2048),
          p256dh: String(s.p256dh).slice(0, 512),
          auth: String(s.auth).slice(0, 256),
          userAgent: stripHeaderControls(String(s.userAgent || '')).slice(0, 200),
          createdAt: Number.isFinite(Number(s.createdAt)) ? Math.trunc(Number(s.createdAt)) : Date.now(),
          lastSentAt: Number.isFinite(Number(s.lastSentAt)) && Number(s.lastSentAt) > 0 ? Math.trunc(Number(s.lastSentAt)) : null,
          lastError: s.lastError ? String(s.lastError).slice(0, 300) : null,
        }))
    : [];

  const subjectRaw = stripHeaderControls(String(raw?.vapidSubject ?? DEFAULT_PUSH_ALERTS_CONFIG.vapidSubject)).slice(0, 200);
  const vapidSubject =
    subjectRaw.startsWith('mailto:') || subjectRaw.startsWith('https://')
      ? subjectRaw
      : DEFAULT_PUSH_ALERTS_CONFIG.vapidSubject;

  return {
    enabled: Boolean(raw?.enabled),
    vapidPublicKey: typeof raw?.vapidPublicKey === 'string' ? raw.vapidPublicKey.trim().slice(0, 512) : '',
    vapidPrivateKey: typeof raw?.vapidPrivateKey === 'string' ? raw.vapidPrivateKey.trim().slice(0, 512) : '',
    vapidSubject,
    sendRecovery: typeof raw?.sendRecovery === 'boolean' ? raw.sendRecovery : true,
    categories: normalizeCategories(raw?.categories),
    subscriptions: subs,
  };
}

export function toPublicPushAlertsConfig(config: PersistedPushAlertsConfig): PushAlertsConfig {
  const normalized = normalizePushAlertsConfig(config);
  const devices: PushSubscriptionPublic[] = normalized.subscriptions.map((s) => ({
    id: s.id,
    deviceName: s.deviceName,
    endpointHost: extractUrlHost(s.endpoint),
    userAgent: s.userAgent,
    createdAt: s.createdAt,
    lastSentAt: s.lastSentAt,
    lastError: s.lastError,
  }));
  return {
    enabled: normalized.enabled,
    hasVapidKeys: Boolean(normalized.vapidPublicKey && normalized.vapidPrivateKey),
    vapidPublicKey: normalized.vapidPublicKey,
    vapidSubject: normalized.vapidSubject,
    sendRecovery: normalized.sendRecovery,
    categories: normalized.categories,
    devices,
  };
}

export function normalizeWebhookAlertsConfig(
  raw?: Partial<PersistedWebhookAlertsConfig> | null
): PersistedWebhookAlertsConfig {
  const endpoints = Array.isArray(raw?.endpoints)
    ? raw.endpoints
        .filter(
          (e): e is PersistedWebhookEndpoint =>
            Boolean(e) && typeof e.id === 'string' && typeof e.url === 'string'
        )
        .slice(0, 25)
        .map((e) => ({
          id: e.id.slice(0, 64),
          name: stripHeaderControls(String(e.name || 'Webhook')).slice(0, 64) || 'Webhook',
          url: String(e.url).trim().slice(0, 2048),
          format: (e.format === 'discord' ? 'discord' : 'json') as WebhookFormat,
          enabled: typeof e.enabled === 'boolean' ? e.enabled : true,
          secret: typeof e.secret === 'string' ? e.secret.slice(0, 256) : '',
          createdAt: Number.isFinite(Number(e.createdAt)) ? Math.trunc(Number(e.createdAt)) : Date.now(),
          lastSentAt: Number.isFinite(Number(e.lastSentAt)) && Number(e.lastSentAt) > 0 ? Math.trunc(Number(e.lastSentAt)) : null,
          lastError: e.lastError ? String(e.lastError).slice(0, 300) : null,
        }))
    : [];

  return {
    enabled: Boolean(raw?.enabled),
    sendRecovery: typeof raw?.sendRecovery === 'boolean' ? raw.sendRecovery : true,
    categories: normalizeCategories(raw?.categories),
    endpoints,
  };
}

export function toPublicWebhookAlertsConfig(config: PersistedWebhookAlertsConfig): WebhookAlertsConfig {
  const normalized = normalizeWebhookAlertsConfig(config);
  const endpoints: WebhookEndpointPublic[] = normalized.endpoints.map((e) => ({
    id: e.id,
    name: e.name,
    urlHost: extractUrlHost(e.url),
    urlMasked: maskWebhookUrl(e.url),
    format: e.format,
    enabled: e.enabled,
    hasSecret: e.secret.length > 0,
    createdAt: e.createdAt,
    lastSentAt: e.lastSentAt,
    lastError: e.lastError,
  }));
  return {
    enabled: normalized.enabled,
    sendRecovery: normalized.sendRecovery,
    categories: normalized.categories,
    endpoints,
  };
}

function ensureBackendTokens(
  backends: PersistedBackendConfig[],
  previousBackends: PersistedBackendConfig[] = []
): PersistedBackendConfig[] {
  const prevById = new Map(previousBackends.map((b) => [b.id, b]));
  const now = Date.now();
  return backends.map((b) => {
    const prev = prevById.get(b.id);
    const token = b.bridgeToken || prev?.bridgeToken || generateNodeBridgeToken();
    const createdAt = b.bridgeTokenCreatedAt ?? prev?.bridgeTokenCreatedAt ?? now;
    const rotatedAt = b.bridgeTokenRotatedAt ?? prev?.bridgeTokenRotatedAt;
    return {
      ...b,
      bridgeToken: token,
      bridgeTokenCreatedAt: createdAt,
      ...(rotatedAt !== undefined ? { bridgeTokenRotatedAt: rotatedAt } : {}),
    };
  });
}

export function createInitialConfig(config: PersistedAppConfig): Promise<PersistedAppConfig> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (existing) {
      throw new SetupAlreadyCompletedError();
    }
    const withBridge: PersistedAppConfig = {
      ...config,
      backends: ensureBackendTokens(config.backends || []),
      telemetryStorage: normalizeTelemetryStorage(config.telemetryStorage),
      logStorage: normalizeLogStorage(config.logStorage),
      emailAlerts: normalizeEmailAlertConfig(config.emailAlerts),
      pushAlerts: normalizePushAlertsConfig(config.pushAlerts),
      webhookAlerts: normalizeWebhookAlertsConfig(config.webhookAlerts),
      hosts: normalizeHosts(config.hosts, Date.now()),
      bridge: config.bridge?.token
        ? config.bridge
        : {
            token: generateBridgeToken(),
            createdAt: Date.now(),
          },
    };
    await writeAtomicConfig(withBridge);
    return withBridge;
  });
}

export function updateTelemetryStorageConfig(
  patch: Partial<PersistedTelemetryStorageConfig>
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeTelemetryStorage(existing.telemetryStorage);
    const nextStorage = normalizeTelemetryStorage({
      ...current,
      ...patch,
    });
    const next: PersistedAppConfig = {
      ...existing,
      telemetryStorage: nextStorage,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updateLogStorageConfig(
  patch: Partial<PersistedLogStorageConfig>
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeLogStorage(existing.logStorage);
    const nextStorage = normalizeLogStorage({
      ...current,
      ...patch,
    });
    const next: PersistedAppConfig = {
      ...existing,
      logStorage: nextStorage,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updateEmailAlertConfig(
  patch: EmailAlertUpdatePayload
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeEmailAlertConfig(existing.emailAlerts);
    const nextEmailAlerts = mergeEmailAlertConfig(current, patch);
    const next: PersistedAppConfig = {
      ...existing,
      emailAlerts: nextEmailAlerts,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updatePushAlertsConfig(
  patch: PushAlertsUpdatePayload & { vapidPublicKey?: string; vapidPrivateKey?: string }
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizePushAlertsConfig(existing.pushAlerts);
    const nextPush = normalizePushAlertsConfig({
      ...current,
      ...patch,
      vapidPublicKey: patch.vapidPublicKey ?? current.vapidPublicKey,
      vapidPrivateKey: patch.vapidPrivateKey ?? current.vapidPrivateKey,
      categories: patch.categories
        ? { ...current.categories, ...patch.categories }
        : current.categories,
    });
    const next: PersistedAppConfig = {
      ...existing,
      pushAlerts: nextPush,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function upsertPushSubscription(
  sub: Omit<PersistedPushSubscription, 'id' | 'createdAt' | 'lastSentAt' | 'lastError'>
): Promise<{ config: PersistedAppConfig; subscription: PersistedPushSubscription } | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizePushAlertsConfig(existing.pushAlerts);
    const now = Date.now();
    const existingIdx = current.subscriptions.findIndex((s) => s.endpoint === sub.endpoint);
    let saved: PersistedPushSubscription;
    let nextSubs: PersistedPushSubscription[];

    if (existingIdx >= 0) {
      const prev = current.subscriptions[existingIdx];
      saved = {
        ...prev,
        deviceName: stripHeaderControls(sub.deviceName).slice(0, 64) || prev.deviceName,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: stripHeaderControls(sub.userAgent).slice(0, 200),
        lastError: null,
      };
      nextSubs = [...current.subscriptions];
      nextSubs[existingIdx] = saved;
    } else {
      saved = {
        id: `push_${crypto.randomBytes(8).toString('hex')}`,
        deviceName: stripHeaderControls(sub.deviceName).slice(0, 64) || 'Device',
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: stripHeaderControls(sub.userAgent).slice(0, 200),
        createdAt: now,
        lastSentAt: null,
        lastError: null,
      };
      nextSubs = [...current.subscriptions.slice(-49), saved];
    }

    const next: PersistedAppConfig = {
      ...existing,
      pushAlerts: {
        ...current,
        subscriptions: nextSubs,
      },
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return { config: next, subscription: saved };
  });
}

export function renamePushSubscription(
  id: string,
  deviceName: string
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizePushAlertsConfig(existing.pushAlerts);
    const idx = current.subscriptions.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    const nextSubs = [...current.subscriptions];
    nextSubs[idx] = {
      ...nextSubs[idx],
      deviceName: stripHeaderControls(deviceName).slice(0, 64) || nextSubs[idx].deviceName,
    };
    const next: PersistedAppConfig = {
      ...existing,
      pushAlerts: {
        ...current,
        subscriptions: nextSubs,
      },
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function removePushSubscription(id: string): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizePushAlertsConfig(existing.pushAlerts);
    const nextSubs = current.subscriptions.filter((s) => s.id !== id);
    if (nextSubs.length === current.subscriptions.length) return null;
    const next: PersistedAppConfig = {
      ...existing,
      pushAlerts: {
        ...current,
        subscriptions: nextSubs,
      },
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updatePushSubscriptionStatus(
  id: string,
  patch: { lastSentAt?: number | null; lastError?: string | null }
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizePushAlertsConfig(existing.pushAlerts);
    const idx = current.subscriptions.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    const nextSubs = [...current.subscriptions];
    nextSubs[idx] = {
      ...nextSubs[idx],
      ...(patch.lastSentAt !== undefined ? { lastSentAt: patch.lastSentAt } : {}),
      ...(patch.lastError !== undefined ? { lastError: patch.lastError ? patch.lastError.slice(0, 300) : null } : {}),
    };
    const next: PersistedAppConfig = {
      ...existing,
      pushAlerts: {
        ...current,
        subscriptions: nextSubs,
      },
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updateWebhookAlertsConfig(
  patch: WebhookAlertsUpdatePayload
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeWebhookAlertsConfig(existing.webhookAlerts);
    const nextWebhook = normalizeWebhookAlertsConfig({
      ...current,
      ...patch,
      categories: patch.categories
        ? { ...current.categories, ...patch.categories }
        : current.categories,
    });
    const next: PersistedAppConfig = {
      ...existing,
      webhookAlerts: nextWebhook,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function createWebhookEndpoint(input: {
  name: string;
  url: string;
  format: WebhookFormat;
  enabled: boolean;
  secret?: string;
}): Promise<{ config: PersistedAppConfig; endpoint: PersistedWebhookEndpoint } | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeWebhookAlertsConfig(existing.webhookAlerts);
    const now = Date.now();
    const endpoint: PersistedWebhookEndpoint = {
      id: `wh_${crypto.randomBytes(8).toString('hex')}`,
      name: stripHeaderControls(input.name).slice(0, 64) || 'Webhook',
      url: input.url.trim().slice(0, 2048),
      format: input.format === 'discord' ? 'discord' : 'json',
      enabled: Boolean(input.enabled),
      secret: typeof input.secret === 'string' ? input.secret.slice(0, 256) : '',
      createdAt: now,
      lastSentAt: null,
      lastError: null,
    };
    const next: PersistedAppConfig = {
      ...existing,
      webhookAlerts: {
        ...current,
        endpoints: [...current.endpoints.slice(-24), endpoint],
      },
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return { config: next, endpoint };
  });
}

export function updateWebhookEndpoint(
  id: string,
  patch: {
    name?: string;
    url?: string;
    format?: WebhookFormat;
    enabled?: boolean;
    secret?: string;
    clearSecret?: boolean;
    lastSentAt?: number | null;
    lastError?: string | null;
  }
): Promise<{ config: PersistedAppConfig; endpoint: PersistedWebhookEndpoint } | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeWebhookAlertsConfig(existing.webhookAlerts);
    const idx = current.endpoints.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const prev = current.endpoints[idx];
    const nextSecret = patch.clearSecret
      ? ''
      : typeof patch.secret === 'string' && patch.secret.length > 0
      ? patch.secret.slice(0, 256)
      : prev.secret;
    const updated: PersistedWebhookEndpoint = {
      ...prev,
      name: patch.name !== undefined ? stripHeaderControls(patch.name).slice(0, 64) || prev.name : prev.name,
      url: patch.url !== undefined ? patch.url.trim().slice(0, 2048) : prev.url,
      format: patch.format !== undefined ? (patch.format === 'discord' ? 'discord' : 'json') : prev.format,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
      secret: nextSecret,
      ...(patch.lastSentAt !== undefined ? { lastSentAt: patch.lastSentAt } : {}),
      ...(patch.lastError !== undefined ? { lastError: patch.lastError ? patch.lastError.slice(0, 300) : null } : {}),
    };
    const nextEndpoints = [...current.endpoints];
    nextEndpoints[idx] = updated;
    const next: PersistedAppConfig = {
      ...existing,
      webhookAlerts: {
        ...current,
        endpoints: nextEndpoints,
      },
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return { config: next, endpoint: updated };
  });
}

export function deleteWebhookEndpoint(id: string): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const current = normalizeWebhookAlertsConfig(existing.webhookAlerts);
    const nextEndpoints = current.endpoints.filter((e) => e.id !== id);
    if (nextEndpoints.length === current.endpoints.length) return null;
    const next: PersistedAppConfig = {
      ...existing,
      webhookAlerts: {
        ...current,
        endpoints: nextEndpoints,
      },
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updatePersistedProxyAndBackends(update: {
  proxy?: PersistedProxyConfig | null;
  backends?: PersistedBackendConfig[];
}): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const nextBackends = update.backends
      ? ensureBackendTokens(update.backends, existing.backends)
      : existing.backends;
    const next: PersistedAppConfig = {
      ...existing,
      proxy: update.proxy !== undefined ? update.proxy : existing.proxy,
      backends: nextBackends,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function rotateBridgeToken(): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const now = Date.now();
    const next: PersistedAppConfig = {
      ...existing,
      bridge: {
        token: generateBridgeToken(),
        createdAt: existing.bridge?.createdAt ?? now,
        rotatedAt: now,
      },
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function rotateNodeBridgeToken(nodeId: string): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const idx = existing.backends.findIndex((b) => b.id === nodeId);
    if (idx === -1) return null;
    const now = Date.now();
    const nextBackends = [...existing.backends];
    const target = nextBackends[idx];
    nextBackends[idx] = {
      ...target,
      bridgeToken: generateNodeBridgeToken(),
      bridgeTokenCreatedAt: target.bridgeTokenCreatedAt ?? now,
      bridgeTokenRotatedAt: now,
    };
    const next: PersistedAppConfig = {
      ...existing,
      backends: nextBackends,
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updateCoreStackConfig(
  coreStack: PersistedCoreStackConfig
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const next: PersistedAppConfig = {
      ...existing,
      coreStack,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updatePortalApiConfig(patch: {
  enabled?: boolean;
}): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const now = Date.now();
    const current = existing.portalApi ?? {
      enabled: true,
      apiKey: generatePortalApiKey(),
      createdAt: now,
    };
    const next: PersistedAppConfig = {
      ...existing,
      portalApi: {
        ...current,
        enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
      },
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function rotatePortalApiKey(): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const now = Date.now();
    const current = existing.portalApi;
    const next: PersistedAppConfig = {
      ...existing,
      portalApi: {
        enabled: current?.enabled ?? true,
        apiKey: generatePortalApiKey(),
        createdAt: current?.createdAt ?? now,
        rotatedAt: now,
      },
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function updateBackendMeta(
  nodeId: string,
  patch: {
    role?: 'lobby' | 'game';
    container?: ManagedContainerMeta;
    portal?: PortalMetadata;
    maxPlayers?: number;
  }
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const idx = existing.backends.findIndex((b) => b.id === nodeId);
    if (idx === -1) return null;
    const prev = existing.backends[idx];
    const nextBackends = [...existing.backends];
    nextBackends[idx] = {
      ...prev,
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.container !== undefined ? { container: patch.container } : {}),
      ...(patch.portal !== undefined ? { portal: patch.portal } : {}),
      ...(patch.maxPlayers !== undefined ? { maxPlayers: patch.maxPlayers } : {}),
    };
    const next: PersistedAppConfig = {
      ...existing,
      backends: nextBackends,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function addArchivedVolume(volume: ArchivedVolume): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const list = (existing.archivedVolumes ?? []).filter((v) => v.volumeName !== volume.volumeName);
    list.unshift(volume);
    const next: PersistedAppConfig = {
      ...existing,
      archivedVolumes: list.slice(0, 100),
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function removeArchivedVolume(volumeName: string): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const next: PersistedAppConfig = {
      ...existing,
      archivedVolumes: (existing.archivedVolumes ?? []).filter((v) => v.volumeName !== volumeName),
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

const DEFAULT_HOST_NETWORK = process.env.CRAFTMATRIX_NETWORK?.trim() || 'craftmatrix-net';

export function getDefaultLocalHost(now = Date.now()): PersistedContainerHostConfig {
  return {
    id: 'local',
    name: 'Local Host',
    isLocal: true,
    connectionType: 'unix',
    endpoint: '',
    advertiseHost: '127.0.0.1',
    networkName: DEFAULT_HOST_NETWORK,
    portRangeStart: 25566,
    portRangeEnd: 25665,
    craftmatrixUrl: '',
    createdAt: now,
    updatedAt: now,
  };
}

export function normalizeHosts(
  rawHosts?: PersistedContainerHostConfig[] | null,
  now = Date.now()
): PersistedContainerHostConfig[] {
  const list = Array.isArray(rawHosts) ? rawHosts : [];
  const seen = new Set<string>();
  const out: PersistedContainerHostConfig[] = [];

  for (const h of list) {
    if (!h || typeof h !== 'object' || typeof h.id !== 'string' || !h.id.trim()) continue;
    const id = h.id.trim().toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const isLocal = id === 'local' || Boolean(h.isLocal);
    const connectionType: HostConnectionType =
      h.connectionType === 'tls' || h.connectionType === 'http' || h.connectionType === 'unix'
        ? h.connectionType
        : isLocal
        ? 'unix'
        : 'tls';
    const rawStart = Number(h.portRangeStart ?? 25566);
    const rawEnd = Number(h.portRangeEnd ?? 25665);
    const portRangeStart = Number.isInteger(rawStart) && rawStart >= 1024 && rawStart <= 65535 ? rawStart : 25566;
    const portRangeEnd =
      Number.isInteger(rawEnd) && rawEnd >= portRangeStart && rawEnd <= 65535
        ? rawEnd
        : Math.min(Math.max(portRangeStart, 25665), 65535);
    out.push({
      id,
      name: stripHeaderControls(String(h.name || (isLocal ? 'Local Host' : id))).slice(0, 64) || id,
      isLocal,
      connectionType,
      endpoint: typeof h.endpoint === 'string' ? h.endpoint.trim().slice(0, 512) : '',
      advertiseHost:
        stripHeaderControls(String(h.advertiseHost || (isLocal ? '127.0.0.1' : ''))).slice(0, 253) ||
        (isLocal ? '127.0.0.1' : ''),
      networkName:
        stripHeaderControls(String(h.networkName || DEFAULT_HOST_NETWORK)).slice(0, 64) ||
        DEFAULT_HOST_NETWORK,
      portRangeStart,
      portRangeEnd,
      craftmatrixUrl: typeof h.craftmatrixUrl === 'string' ? h.craftmatrixUrl.trim().slice(0, 512) : '',
      ...(typeof h.tlsCa === 'string' && h.tlsCa.trim() ? { tlsCa: h.tlsCa } : {}),
      ...(typeof h.tlsCert === 'string' && h.tlsCert.trim() ? { tlsCert: h.tlsCert } : {}),
      ...(typeof h.tlsKey === 'string' && h.tlsKey.trim() ? { tlsKey: h.tlsKey } : {}),
      ...(h.tlsInsecureSkipVerify ? { tlsInsecureSkipVerify: true } : {}),
      createdAt: Number.isFinite(Number(h.createdAt)) && Number(h.createdAt) > 0 ? Math.trunc(Number(h.createdAt)) : now,
      updatedAt: Number.isFinite(Number(h.updatedAt)) && Number(h.updatedAt) > 0 ? Math.trunc(Number(h.updatedAt)) : now,
    });
  }

  if (!seen.has('local')) {
    out.unshift(getDefaultLocalHost(now));
  }
  return out;
}

export function upsertContainerHost(
  host: PersistedContainerHostConfig
): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const now = Date.now();
    const list = normalizeHosts(existing.hosts, now);
    const idx = list.findIndex((h) => h.id === host.id);
    if (idx === -1) {
      list.push({ ...host, createdAt: host.createdAt || now, updatedAt: now });
    } else {
      list[idx] = { ...host, createdAt: list[idx].createdAt, updatedAt: now };
    }
    const next: PersistedAppConfig = {
      ...existing,
      hosts: list,
      updatedAt: now,
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function removeContainerHost(hostId: string): Promise<PersistedAppConfig | null> {
  return serializeWrite(async () => {
    const existing = await loadAppConfig();
    if (!existing) return null;
    const cleanId = hostId.trim().toLowerCase();
    if (cleanId === 'local') {
      throw new Error('The primary local host cannot be removed.');
    }
    const list = normalizeHosts(existing.hosts, Date.now()).filter((h) => h.id !== cleanId);
    const next: PersistedAppConfig = {
      ...existing,
      hosts: list,
      updatedAt: Date.now(),
    };
    await writeAtomicConfig(next);
    return next;
  });
}

export function buildConfigBackup(config: PersistedAppConfig): ConfigBackupPayload {
  return {
    schemaVersion: 1,
    exportedAt: Date.now(),
    proxy: config.proxy
      ? {
          name: config.proxy.name,
          host: config.proxy.host,
          port: config.proxy.port,
          probeIntervalMs: config.proxy.probeIntervalMs,
        }
      : null,
    backends: (config.backends || []).map((b) => ({
      id: b.id,
      name: b.name,
      host: b.host,
      port: b.port,
      maxPlayers: b.maxPlayers,
    })),
  };
}

const MAX_BACKUP_BACKENDS = 100;

export async function validateBackupBackends(
  rawBackends: unknown,
  validateHostPort: (host: string, port: number) => Promise<string>
): Promise<PersistedBackendConfig[]> {
  if (rawBackends === undefined || rawBackends === null) {
    return [];
  }
  if (!Array.isArray(rawBackends)) {
    throw new Error('Backup backends must be an array');
  }
  if (rawBackends.length > MAX_BACKUP_BACKENDS) {
    throw new Error(`Backup cannot contain more than ${MAX_BACKUP_BACKENDS} backend nodes`);
  }

  const seenNames = new Set<string>();
  const validated: PersistedBackendConfig[] = [];

  for (let i = 0; i < rawBackends.length; i++) {
    const item = rawBackends[i];
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid backend entry at index ${i}`);
    }
    const rawObj = item as Record<string, unknown>;
    const rawName = typeof rawObj.name === 'string' ? rawObj.name : '';
    const cleanName = rawName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-')
      .slice(0, 32);
    if (!cleanName) {
      throw new Error(`Backend entry at index ${i} is missing a valid name`);
    }
    if (seenNames.has(cleanName)) {
      throw new Error(`Duplicate backend node name "${cleanName}" in backup`);
    }
    seenNames.add(cleanName);

    const host = typeof rawObj.host === 'string' ? rawObj.host.trim() : '';
    const port = Number(rawObj.port);
    await validateHostPort(host, port);

    const rawMax = Number(rawObj.maxPlayers ?? 0);
    const maxPlayers = Number.isFinite(rawMax)
      ? Math.min(Math.max(Math.trunc(rawMax), 0), 100_000)
      : 0;

    validated.push({
      id: cleanName,
      name: cleanName,
      host,
      port,
      maxPlayers,
    });
  }

  return validated;
}

export async function validateAndNormalizeBackup(
  raw: unknown,
  validateHostPort: (host: string, port: number) => Promise<string>
): Promise<{
  proxy: PersistedProxyConfig | null;
  backends: PersistedBackendConfig[];
}> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Backup file must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
    throw new Error(`Unsupported backup schema version (${String(obj.schemaVersion)})`);
  }

  let proxy: PersistedProxyConfig | null = null;
  if (obj.proxy === null) {
    proxy = null;
  } else {
    if (!obj.proxy || typeof obj.proxy !== 'object' || Array.isArray(obj.proxy)) {
      throw new Error('Backup is missing a valid "proxy" configuration section');
    }
    const rawProxy = obj.proxy as Record<string, unknown>;
    const name =
      typeof rawProxy.name === 'string'
        ? rawProxy.name.trim().slice(0, 64)
        : '';
    if (!name) {
      throw new Error('Backup proxy configuration is missing a proxy label');
    }

    const host = typeof rawProxy.host === 'string' ? rawProxy.host.trim() : '';
    const port = Number(rawProxy.port);
    await validateHostPort(host, port);

    const rawInterval = Number(rawProxy.probeIntervalMs ?? 5000);
    const probeIntervalMs = Math.min(
      Math.max(Number.isFinite(rawInterval) ? Math.trunc(rawInterval) : 5000, 5000),
      30_000
    );

    proxy = {
      name,
      host,
      port,
      probeIntervalMs,
    };
  }

  const backends = await validateBackupBackends(obj.backends, validateHostPort);

  return {
    proxy,
    backends,
  };
}
