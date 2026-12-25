import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import * as webpush from 'web-push';
import type {
  ChannelTestResult,
  EmailAlertCategory,
  WebhookFormat,
} from '../src/types/velocity.ts';
import {
  DEFAULT_PUSH_ALERTS_CONFIG,
  DEFAULT_WEBHOOK_ALERTS_CONFIG,
  normalizePushAlertsConfig,
  normalizeWebhookAlertsConfig,
  removePushSubscription,
  updatePushAlertsConfig,
  updatePushSubscriptionStatus,
  updateWebhookEndpoint,
  type PersistedPushAlertsConfig,
  type PersistedPushSubscription,
  type PersistedWebhookAlertsConfig,
  type PersistedWebhookEndpoint,
} from './configStore.ts';
import type { StatsDatabase } from './statsDb.ts';

export const NOTIFICATION_HISTORY_MAX_ENTRIES = 200;

export interface DispatchAlertPayload {
  category: EmailAlertCategory | 'test';
  targetId: string;
  targetLabel?: string;
  subject: string;
  summary: string;
  severity: 'critical' | 'warning' | 'info' | 'recovery';
  isRecovery?: boolean;
  details: Array<{ label: string; value: string }>;
  excerptLines?: string[];
}

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);

function sanitizeErrorMessage(err: unknown, fallback = 'Delivery failed'): string {
  const raw = err instanceof Error ? err.message : String(err ?? fallback);
  return raw
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/(auth|pass(?:word)?|token|secret|key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .trim()
    .slice(0, 320);
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local fc00::/7
  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  ) {
    return true; // Link-local fe80::/10
  }
  if (lower.startsWith('ff')) return true; // Multicast
  const mappedIdx = lower.lastIndexOf(':');
  if (lower.startsWith('::ffff:') && mappedIdx > -1) {
    const tail = lower.slice(mappedIdx + 1);
    if (net.isIPv4(tail)) {
      return isBlockedIpv4(tail);
    }
  }
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version === 6) return isBlockedIpv6(ip);
  return true;
}

export async function validateOutboundHttpsUrl(
  rawUrl: string,
  options: { requireHttps?: boolean; label?: string } = {}
): Promise<URL> {
  const label = options.label ?? 'URL';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${label} must be a valid URL.`);
  }

  if (options.requireHttps !== false) {
    if (parsed.protocol !== 'https:') {
      throw new Error(`${label} must use https://.`);
    }
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`${label} must use https:// or http://.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials.`);
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error(`${label} cannot target localhost or internal hostnames.`);
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new Error(`${label} cannot target private, loopback, or link-local IP addresses.`);
    }
    return parsed;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Unable to resolve hostname for ${label}.`);
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`Hostname for ${label} resolved to no addresses.`);
  }

  for (const entry of addresses) {
    if (isBlockedIpAddress(entry.address)) {
      throw new Error(`${label} resolves to a blocked private, loopback, or link-local address.`);
    }
  }

  return parsed;
}

export async function validateWebhookUrl(rawUrl: string, format: WebhookFormat): Promise<URL> {
  const parsed = await validateOutboundHttpsUrl(rawUrl, {
    requireHttps: format === 'discord',
    label: format === 'discord' ? 'Discord webhook URL' : 'Webhook URL',
  });

  if (format === 'discord') {
    const host = parsed.hostname.toLowerCase();
    if (!DISCORD_WEBHOOK_HOSTS.has(host) || !parsed.pathname.startsWith('/api/webhooks/')) {
      throw new Error(
        'Discord webhook URL must be an official https://discord.com/api/webhooks/... URL.'
      );
    }
  }

  return parsed;
}

export async function validatePushEndpointUrl(rawUrl: string): Promise<URL> {
  return validateOutboundHttpsUrl(rawUrl, {
    requireHttps: true,
    label: 'Push subscription endpoint',
  });
}

function discordColorForSeverity(severity: DispatchAlertPayload['severity']): number {
  switch (severity) {
    case 'critical':
      return 0xdc2626;
    case 'warning':
      return 0xd97706;
    case 'recovery':
      return 0x059669;
    default:
      return 0x334155;
  }
}

export function buildDiscordPayload(payload: DispatchAlertPayload): Record<string, unknown> {
  const fields = payload.details.slice(0, 12).map((d) => ({
    name: String(d.label).slice(0, 120) || 'Detail',
    value: String(d.value).slice(0, 500) || '—',
    inline: d.value.length <= 40,
  }));

  if (payload.excerptLines && payload.excerptLines.length > 0) {
    const excerpt = payload.excerptLines
      .slice(0, 8)
      .join('\n')
      .replace(/```/g, "'''")
      .slice(0, 900);
    fields.push({
      name: 'Recent Excerpts',
      value: `\`\`\`\n${excerpt}\n\`\`\``,
      inline: false,
    });
  }

  return {
    username: 'CraftMatrix',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: payload.subject.slice(0, 250),
        description: payload.summary.slice(0, 1500),
        color: discordColorForSeverity(payload.severity),
        fields,
        timestamp: new Date().toISOString(),
        footer: {
          text: `CraftMatrix · ${payload.category}${payload.isRecovery ? ' · Recovery' : ''}`,
        },
      },
    ],
  };
}

export function buildGenericWebhookPayload(payload: DispatchAlertPayload): Record<string, unknown> {
  return {
    event: 'craftmatrix.alert',
    category: payload.category,
    severity: payload.severity,
    isRecovery: Boolean(payload.isRecovery),
    targetId: payload.targetId,
    targetLabel: payload.targetLabel || payload.targetId,
    subject: payload.subject,
    summary: payload.summary,
    details: payload.details.slice(0, 20),
    excerptLines: (payload.excerptLines || []).slice(0, 15),
    timestamp: new Date().toISOString(),
  };
}

export function buildWebPushPayload(payload: DispatchAlertPayload): string {
  const cleanTitle = payload.subject.replace(/^\[CraftMatrix\]\s*/i, '').trim() || 'CraftMatrix Alert';
  return JSON.stringify({
    title: cleanTitle.slice(0, 120),
    body: payload.summary.slice(0, 320),
    tag: `craftmatrix-${payload.category}-${payload.targetId}`.slice(0, 80),
    url: '/',
    severity: payload.severity,
    isRecovery: Boolean(payload.isRecovery),
    category: payload.category,
    timestamp: Date.now(),
  });
}

export class NotificationService {
  private getPushConfig: () => PersistedPushAlertsConfig;
  private getWebhookConfig: () => PersistedWebhookAlertsConfig;
  private statsDb: StatsDatabase;
  private onConfigUpdated: (nextConfig: NonNullable<Awaited<ReturnType<typeof updatePushAlertsConfig>>>) => void;
  private dispatchQueue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(options: {
    getPushConfig: () => PersistedPushAlertsConfig;
    getWebhookConfig: () => PersistedWebhookAlertsConfig;
    statsDb: StatsDatabase;
    onConfigUpdated: (nextConfig: NonNullable<Awaited<ReturnType<typeof updatePushAlertsConfig>>>) => void;
  }) {
    this.getPushConfig = options.getPushConfig;
    this.getWebhookConfig = options.getWebhookConfig;
    this.statsDb = options.statsDb;
    this.onConfigUpdated = options.onConfigUpdated;
  }

  private getEffectivePushConfig(): PersistedPushAlertsConfig {
    return normalizePushAlertsConfig(this.getPushConfig() ?? DEFAULT_PUSH_ALERTS_CONFIG);
  }

  private getEffectiveWebhookConfig(): PersistedWebhookAlertsConfig {
    return normalizeWebhookAlertsConfig(this.getWebhookConfig() ?? DEFAULT_WEBHOOK_ALERTS_CONFIG);
  }

  public canDispatchPush(category: EmailAlertCategory): boolean {
    const cfg = this.getEffectivePushConfig();
    if (!cfg.enabled) return false;
    if (!cfg.vapidPublicKey || !cfg.vapidPrivateKey) return false;
    if (cfg.subscriptions.length === 0) return false;
    return Boolean(cfg.categories[category]);
  }

  public canDispatchWebhook(category: EmailAlertCategory): boolean {
    const cfg = this.getEffectiveWebhookConfig();
    if (!cfg.enabled) return false;
    if (!cfg.endpoints.some((e) => e.enabled)) return false;
    return Boolean(cfg.categories[category]);
  }

  public hasAnyChannelForCategory(category: EmailAlertCategory): boolean {
    return this.canDispatchPush(category) || this.canDispatchWebhook(category);
  }

  public getCooldownMinutesFallback(): number {
    return 15;
  }

  public async ensureVapidKeys(): Promise<PersistedPushAlertsConfig> {
    const cfg = this.getEffectivePushConfig();
    if (cfg.vapidPublicKey && cfg.vapidPrivateKey) {
      return cfg;
    }
    const keys = webpush.generateVAPIDKeys();
    const updated = await updatePushAlertsConfig({
      vapidPublicKey: keys.publicKey,
      vapidPrivateKey: keys.privateKey,
    });
    if (!updated) {
      throw new Error('Initial setup has not been completed yet.');
    }
    this.onConfigUpdated(updated);
    return normalizePushAlertsConfig(updated.pushAlerts);
  }

  public enqueueAlert(payload: DispatchAlertPayload): void {
    if (this.disposed) return;
    if (payload.category === 'test') return;
    const category = payload.category;

    const pushCfg = this.getEffectivePushConfig();
    const webhookCfg = this.getEffectiveWebhookConfig();

    const shouldPush =
      pushCfg.enabled &&
      Boolean(pushCfg.vapidPublicKey && pushCfg.vapidPrivateKey) &&
      pushCfg.subscriptions.length > 0 &&
      Boolean(pushCfg.categories[category]) &&
      (!payload.isRecovery || pushCfg.sendRecovery);

    const activeEndpoints = webhookCfg.enabled && webhookCfg.categories[category] && (!payload.isRecovery || webhookCfg.sendRecovery)
      ? webhookCfg.endpoints.filter((e) => e.enabled)
      : [];

    if (!shouldPush && activeEndpoints.length === 0) return;

    this.dispatchQueue = this.dispatchQueue
      .then(async () => {
        if (this.disposed) return;
        const tasks: Promise<unknown>[] = [];
        if (shouldPush) {
          for (const sub of pushCfg.subscriptions) {
            tasks.push(this.deliverPushToDevice(pushCfg, sub, payload));
          }
        }
        for (const ep of activeEndpoints) {
          tasks.push(this.deliverWebhookToEndpoint(ep, payload));
        }
        await Promise.allSettled(tasks);
      })
      .catch((err) => {
        console.error('Notification dispatch queue error:', sanitizeErrorMessage(err));
      });
  }

  public async sendTestPushToDevice(deviceId: string): Promise<ChannelTestResult> {
    const cfg = await this.ensureVapidKeys();
    const sub = cfg.subscriptions.find((s) => s.id === deviceId);
    if (!sub) {
      return { ok: false, message: 'Subscribed device not found.' };
    }

    const res = await this.deliverPushToDevice(cfg, sub, {
      category: 'test',
      targetId: '__system__',
      targetLabel: sub.deviceName,
      subject: '[CraftMatrix] Push Test Notification',
      summary: `Notifications are working on "${sub.deviceName}". You'll receive live server alerts here.`,
      severity: 'info',
      details: [
        { label: 'Device', value: sub.deviceName },
        { label: 'Channel', value: 'Web Push (PWA)' },
      ],
    });

    if (res.entry.status === 'sent') {
      return {
        ok: true,
        message: `Test push notification sent to "${sub.deviceName}".`,
        entry: res.entry,
      };
    }

    return {
      ok: false,
      message: res.removedExpired
        ? `Subscription for "${sub.deviceName}" expired and was removed. Please re-subscribe on that device.`
        : res.entry.errorMessage || `Failed to send push notification to "${sub.deviceName}".`,
      entry: res.entry,
      removedExpired: res.removedExpired,
    };
  }

  public async sendTestWebhook(endpointId: string): Promise<ChannelTestResult> {
    const cfg = this.getEffectiveWebhookConfig();
    const endpoint = cfg.endpoints.find((e) => e.id === endpointId);
    if (!endpoint) {
      return { ok: false, message: 'Webhook endpoint not found.' };
    }

    const entry = await this.deliverWebhookToEndpoint(endpoint, {
      category: 'test',
      targetId: '__system__',
      targetLabel: endpoint.name,
      subject: '[CraftMatrix] Webhook Test Notification',
      summary: `This test confirms CraftMatrix can deliver alerts to "${endpoint.name}" (${endpoint.format === 'discord' ? 'Discord' : 'Generic JSON'}).`,
      severity: 'info',
      details: [
        { label: 'Endpoint', value: endpoint.name },
        { label: 'Format', value: endpoint.format === 'discord' ? 'Discord Embed' : 'Generic JSON' },
        { label: 'Signed', value: endpoint.secret ? 'HMAC-SHA256' : 'No' },
      ],
    });

    if (entry.status === 'sent') {
      return {
        ok: true,
        message: `Test webhook delivered to "${endpoint.name}".`,
        entry,
      };
    }

    return {
      ok: false,
      message: entry.errorMessage || `Webhook delivery to "${endpoint.name}" failed.`,
      entry,
    };
  }

  private async deliverPushToDevice(
    cfg: PersistedPushAlertsConfig,
    sub: PersistedPushSubscription,
    payload: DispatchAlertPayload
  ) {
    const now = Date.now();
    try {
      await validatePushEndpointUrl(sub.endpoint);
      const body = buildWebPushPayload(payload);
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.auth,
          },
        },
        body,
        {
          TTL: 3600,
          urgency: payload.severity === 'critical' ? 'high' : 'normal',
          vapidDetails: {
            subject: cfg.vapidSubject || 'mailto:alerts@craftmatrix.local',
            publicKey: cfg.vapidPublicKey,
            privateKey: cfg.vapidPrivateKey,
          },
        }
      );

      const nextCfg = await updatePushSubscriptionStatus(sub.id, {
        lastSentAt: now,
        lastError: null,
      });
      if (nextCfg) this.onConfigUpdated(nextCfg);

      const entry = this.statsDb.recordNotificationHistory(
        {
          timestamp: now,
          channel: 'push',
          category: payload.category,
          targetId: payload.targetId,
          targetName: sub.deviceName,
          subject: payload.subject,
          status: 'sent',
          isRecovery: Boolean(payload.isRecovery),
          errorMessage: null,
        },
        NOTIFICATION_HISTORY_MAX_ENTRIES
      );
      return { entry, removedExpired: false };
    } catch (err) {
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;
      const isExpired = statusCode === 404 || statusCode === 410;
      const message = isExpired
        ? `Push subscription expired (HTTP ${statusCode}) and was automatically removed.`
        : sanitizeErrorMessage(err, 'Push notification failed');

      if (isExpired) {
        const nextCfg = await removePushSubscription(sub.id);
        if (nextCfg) this.onConfigUpdated(nextCfg);
      } else {
        const nextCfg = await updatePushSubscriptionStatus(sub.id, { lastError: message });
        if (nextCfg) this.onConfigUpdated(nextCfg);
      }

      const entry = this.statsDb.recordNotificationHistory(
        {
          timestamp: now,
          channel: 'push',
          category: payload.category,
          targetId: payload.targetId,
          targetName: sub.deviceName,
          subject: payload.subject,
          status: 'failed',
          isRecovery: Boolean(payload.isRecovery),
          errorMessage: message,
        },
        NOTIFICATION_HISTORY_MAX_ENTRIES
      );
      return { entry, removedExpired: isExpired };
    }
  }

  private async deliverWebhookToEndpoint(
    endpoint: PersistedWebhookEndpoint,
    payload: DispatchAlertPayload
  ) {
    const now = Date.now();
    try {
      const validatedUrl = await validateWebhookUrl(endpoint.url, endpoint.format);
      const bodyObj =
        endpoint.format === 'discord'
          ? buildDiscordPayload(payload)
          : buildGenericWebhookPayload(payload);
      const rawBody = JSON.stringify(bodyObj);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'CraftMatrix-Webhook/0.1',
      };

      if (endpoint.format === 'json' && endpoint.secret) {
        const sig = crypto
          .createHmac('sha256', endpoint.secret)
          .update(rawBody, 'utf8')
          .digest('hex');
        headers['X-CraftMatrix-Signature-256'] = `sha256=${sig}`;
        headers['X-CraftMatrix-Event'] = payload.category;
      }

      const res = await fetch(validatedUrl.toString(), {
        method: 'POST',
        headers,
        body: rawBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });

      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Webhook returned unexpected redirect (HTTP ${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(`Webhook endpoint returned HTTP ${res.status}.`);
      }

      const updated = await updateWebhookEndpoint(endpoint.id, {
        lastSentAt: now,
        lastError: null,
      });
      if (updated) this.onConfigUpdated(updated.config);

      return this.statsDb.recordNotificationHistory(
        {
          timestamp: now,
          channel: 'webhook',
          category: payload.category,
          targetId: payload.targetId,
          targetName: endpoint.name,
          subject: payload.subject,
          status: 'sent',
          isRecovery: Boolean(payload.isRecovery),
          errorMessage: null,
        },
        NOTIFICATION_HISTORY_MAX_ENTRIES
      );
    } catch (err) {
      const message = sanitizeErrorMessage(err, 'Webhook delivery failed');
      const updated = await updateWebhookEndpoint(endpoint.id, { lastError: message });
      if (updated) this.onConfigUpdated(updated.config);

      return this.statsDb.recordNotificationHistory(
        {
          timestamp: now,
          channel: 'webhook',
          category: payload.category,
          targetId: payload.targetId,
          targetName: endpoint.name,
          subject: payload.subject,
          status: 'failed',
          isRecovery: Boolean(payload.isRecovery),
          errorMessage: message,
        },
        NOTIFICATION_HISTORY_MAX_ENTRIES
      );
    }
  }

  public dispose(): void {
    this.disposed = true;
  }
}
