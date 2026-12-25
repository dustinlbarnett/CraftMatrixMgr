import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Edit2,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChannelTestResult,
  EmailAlertCategory,
  NotificationHistoryEntry,
  PushAlertsConfig,
  PushAlertsUpdatePayload,
} from '../types/velocity';

interface PushAlertsSettingsCardProps {
  onFetchConfig: () => Promise<{ config: PushAlertsConfig }>;
  onUpdateConfig: (payload: PushAlertsUpdatePayload) => Promise<{ ok: boolean; config: PushAlertsConfig }>;
  onSubscribeDevice: (payload: {
    deviceName: string;
    subscription: PushSubscriptionJSON;
  }) => Promise<{ ok: boolean; deviceId: string; config: PushAlertsConfig }>;
  onRenameDevice: (deviceId: string, deviceName: string) => Promise<{ ok: boolean; config: PushAlertsConfig }>;
  onRemoveDevice: (deviceId: string) => Promise<{ ok: boolean; config: PushAlertsConfig }>;
  onSendTestDevice: (deviceId: string) => Promise<ChannelTestResult & { config?: PushAlertsConfig }>;
  onFetchHistory: (limit?: number) => Promise<{ entries: NotificationHistoryEntry[] }>;
  onClearHistory: () => Promise<{ ok: boolean; deleted: number }>;
  onEnabledChange?: (enabled: boolean, deviceCount: number) => void;
}

const CATEGORY_META: Array<{
  key: EmailAlertCategory;
  title: string;
  description: string;
}> = [
  {
    key: 'server_status',
    title: 'Server Offline & Recovery',
    description: 'Notify when Velocity or a backend server goes offline or recovers.',
  },
  {
    key: 'bridge_status',
    title: 'Plugin Disconnected & Reconnected',
    description: 'Notify when craftmatrix-proxy or craftmatrix-server disconnects or reconnects.',
  },
  {
    key: 'updates_available',
    title: 'Plugin & Server Updates Available',
    description: 'Notify once when a newer Velocity, companion plugin, or Hangar release is found.',
  },
  {
    key: 'high_latency',
    title: 'High Latency / Degraded Performance',
    description: 'Notify when latency stays above the configured SMTP alert threshold.',
  },
  {
    key: 'plugin_changes',
    title: 'Plugin Installed / Updated / Removed',
    description: 'Notify when plugins are changed through CraftMatrix.',
  },
  {
    key: 'console_errors',
    title: 'Severe Console Errors & Crashes',
    description: 'Notify when FATAL/SEVERE errors or Java exceptions appear in logs.',
  },
  {
    key: 'suspicious_logons',
    title: 'Suspicious Player Logons',
    description: 'Notify on auth anomalies, duplicate sessions, kicks, or watched accounts.',
  },
];

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectDefaultDeviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android Phone';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'My Browser';
}

function formatTimestamp(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return 'Unknown';
  }
}

export function PushAlertsSettingsCard({
  onFetchConfig,
  onUpdateConfig,
  onSubscribeDevice,
  onRenameDevice,
  onRemoveDevice,
  onSendTestDevice,
  onFetchHistory,
  onClearHistory,
  onEnabledChange,
}: PushAlertsSettingsCardProps) {
  const [config, setConfig] = useState<PushAlertsConfig | null>(null);
  const [history, setHistory] = useState<NotificationHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [deviceName, setDeviceName] = useState<string>(() => detectDefaultDeviceName());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isIOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);
  const supportsPush =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  const onEnabledChangeRef = useRef(onEnabledChange);
  useEffect(() => {
    onEnabledChangeRef.current = onEnabledChange;
  }, [onEnabledChange]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, histRes] = await Promise.all([onFetchConfig(), onFetchHistory(50)]);
      setConfig(cfgRes.config);
      setHistory(histRes.entries.filter((e) => e.channel === 'push'));
      onEnabledChangeRef.current?.(cfgRes.config.enabled, cfgRes.config.devices.length);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load push notification settings',
      });
    } finally {
      setLoading(false);
    }
  }, [onFetchConfig, onFetchHistory]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const applyConfigPatch = async (patch: PushAlertsUpdatePayload, successMsg?: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onUpdateConfig(patch);
      setConfig(res.config);
      onEnabledChange?.(res.config.enabled, res.config.devices.length);
      if (successMsg) {
        setFeedback({ type: 'success', text: successMsg });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save push notification settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSubscribeCurrentDevice = async () => {
    if (!config) return;
    setFeedback(null);
    if (!supportsPush) {
      setFeedback({
        type: 'error',
        text: isIOS && !isStandalone
          ? 'On iPhone/iPad, tap Share → Add to Home Screen, open CraftMatrix from the Home Screen icon, then subscribe.'
          : 'This browser session does not support Web Push notifications.',
      });
      return;
    }
    if (!config.vapidPublicKey) {
      setFeedback({
        type: 'error',
        text: 'Push keys are still initializing. Click Refresh and try again.',
      });
      return;
    }
    if (!window.isSecureContext) {
      setFeedback({
        type: 'error',
        text: 'Web Push requires HTTPS (or localhost). Open CraftMatrix over HTTPS to subscribe.',
      });
      return;
    }

    setSubscribing(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setFeedback({
          type: 'error',
          text:
            permission === 'denied'
              ? 'Notification permission is blocked in browser/iOS Settings for CraftMatrix.'
              : 'Notification permission prompt was dismissed.',
        });
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
        });
      }

      const res = await onSubscribeDevice({
        deviceName: deviceName.trim() || detectDefaultDeviceName(),
        subscription: subscription.toJSON(),
      });
      setConfig(res.config);
      onEnabledChange?.(res.config.enabled, res.config.devices.length);
      setFeedback({
        type: 'success',
        text: `Subscribed "${deviceName.trim() || detectDefaultDeviceName()}" for push alerts.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to subscribe this device. Make sure you are running the production HTTPS build.',
      });
    } finally {
      setSubscribing(false);
    }
  };

  const handleSaveRename = async (id: string) => {
    const clean = editingName.trim();
    if (!clean) return;
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await onRenameDevice(id, clean);
      setConfig(res.config);
      setEditingId(null);
      setFeedback({ type: 'success', text: `Renamed device to "${clean}".` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rename device',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveDevice = async (id: string, name: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await onRemoveDevice(id);
      setConfig(res.config);
      setConfirmRemoveId(null);
      onEnabledChange?.(res.config.enabled, res.config.devices.length);
      setFeedback({ type: 'success', text: `Removed "${name}".` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove device',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestDevice = async (id: string) => {
    setTestingId(id);
    setFeedback(null);
    try {
      const res = await onSendTestDevice(id);
      if (res.config) {
        setConfig(res.config);
        onEnabledChange?.(res.config.enabled, res.config.devices.length);
      }
      const histRes = await onFetchHistory(50);
      setHistory(histRes.entries.filter((e) => e.channel === 'push'));
      setFeedback({ type: res.ok ? 'success' : 'error', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Test push notification failed',
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleClearHistory = async () => {
    setClearingHistory(true);
    try {
      await onClearHistory();
      setHistory([]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear delivery history',
      });
    } finally {
      setClearingHistory(false);
    }
  };

  if (loading || !config) {
    return (
      <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
        Loading push notification settings...
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {feedback && (
        <div
          className={`flex items-start gap-2.5 px-3.5 py-2.5 text-xs border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* iPhone PWA guidance */}
      <div className="p-3.5 border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-start gap-3">
        <Smartphone className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            iPhone / iPad Push Notifications (iOS 16.4+)
          </p>
          <p>
            Open CraftMatrix in Safari over HTTPS, tap <strong>Share → Add to Home Screen</strong>,
            launch the Home Screen icon, then subscribe below. Push requires the production build
            with the service worker active.
          </p>
          {isIOS && !isStandalone && (
            <p className="text-amber-700 dark:text-amber-400 font-medium">
              You are currently viewing in a browser tab — install to Home Screen first to enable iOS push.
            </p>
          )}
        </div>
      </div>

      {/* Master toggles */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex flex-wrap items-center gap-6">
          <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              disabled={saving}
              onChange={(e) =>
                void applyConfigPatch(
                  { enabled: e.target.checked },
                  e.target.checked ? 'Push notifications enabled.' : 'Push notifications disabled.'
                )
              }
              className="w-4 h-4 accent-emerald-600"
            />
            Enable Push Alerts
          </label>
          <label className="inline-flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={config.sendRecovery}
              disabled={saving}
              onChange={(e) =>
                void applyConfigPatch({ sendRecovery: e.target.checked })
              }
              className="w-4 h-4 accent-emerald-600"
            />
            Send recovery notifications
          </label>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Subscribe this device */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Subscribe This Device
        </h4>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            maxLength={64}
            placeholder="Device name (e.g. Dustin's iPhone)"
            className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-white dark:bg-[#0b101b] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            onClick={() => void handleSubscribeCurrentDevice()}
            disabled={subscribing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white"
          >
            <Bell className="w-3.5 h-3.5" />
            {subscribing ? 'Subscribing...' : 'Subscribe This Device'}
          </button>
        </div>
        {!supportsPush && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Web Push API is unavailable in this browser context.
          </p>
        )}
      </div>

      {/* Named Devices List */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Subscribed Devices ({config.devices.length})
          </h4>
        </div>
        {config.devices.length === 0 ? (
          <div className="p-4 border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
            No devices subscribed yet. Open CraftMatrix on your iPhone (Home Screen PWA) or desktop
            browser and subscribe above.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800">
            {config.devices.map((device) => (
              <div
                key={device.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0f1522]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  {editingId === device.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        maxLength={64}
                        className="px-2.5 py-1 text-xs bg-white dark:bg-[#0b101b] border border-emerald-500 text-slate-900 dark:text-slate-100"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={busyId === device.id}
                        onClick={() => void handleSaveRename(device.id)}
                        className="p-1 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                        aria-label="Save device name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1 text-slate-500 hover:bg-slate-200/40 dark:hover:bg-slate-800"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Smartphone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {device.deviceName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {device.endpointHost}
                      </span>
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-0.5">
                    <span>Added: {formatTimestamp(device.createdAt)}</span>
                    <span>Last sent: {formatTimestamp(device.lastSentAt)}</span>
                  </div>
                  {device.lastError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 break-words">
                      Last error: {device.lastError}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={testingId === device.id}
                    onClick={() => void handleTestDevice(device.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Send className="w-3 h-3" />
                    {testingId === device.id ? 'Sending...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(device.id);
                      setEditingName(device.deviceName);
                    }}
                    className="p-1.5 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Rename device"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  {confirmRemoveId === device.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId === device.id}
                        onClick={() => void handleRemoveDevice(device.id, device.deviceName)}
                        className="px-2 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(null)}
                        className="px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveId(device.id)}
                      className="p-1.5 border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10"
                      aria-label="Remove device"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Category toggles (reusing the 7 shared alert categories) */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Alert Categories Sent to Push
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {CATEGORY_META.map((cat) => (
            <label
              key={cat.key}
              className="flex items-start gap-2.5 p-3 border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0f1522] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(config.categories[cat.key])}
                disabled={saving}
                onChange={(e) =>
                  void applyConfigPatch({
                    categories: { [cat.key]: e.target.checked },
                  })
                }
                className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
              />
              <span className="space-y-0.5">
                <span className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {cat.title}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {cat.description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Recent Push Delivery Log */}
      <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Recent Push Deliveries ({history.length})
          </h4>
          {history.length > 0 && (
            <button
              type="button"
              disabled={clearingHistory}
              onClick={() => void handleClearHistory()}
              className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
            >
              Clear history
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No push deliveries recorded yet.</p>
        ) : (
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800">
            {history.slice(0, 20).map((entry) => (
              <div key={entry.id} className="p-2.5 text-xs flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-semibold ${
                        entry.status === 'sent'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {entry.status === 'sent' ? 'SENT' : 'FAILED'}
                    </span>
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {entry.targetName}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 truncate">
                      {entry.subject}
                    </span>
                  </div>
                  {entry.errorMessage && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-0.5 break-words">
                      {entry.errorMessage}
                    </p>
                  )}
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                  {formatTimestamp(entry.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
