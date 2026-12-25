import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type {
  ChannelTestResult,
  EmailAlertCategory,
  NotificationHistoryEntry,
  WebhookAlertsConfig,
  WebhookAlertsUpdatePayload,
  WebhookEndpointPublic,
  WebhookEndpointUpsertPayload,
  WebhookFormat,
} from '../types/velocity';

interface WebhookAlertsSettingsCardProps {
  onFetchConfig: () => Promise<{ config: WebhookAlertsConfig }>;
  onUpdateConfig: (
    payload: WebhookAlertsUpdatePayload
  ) => Promise<{ ok: boolean; config: WebhookAlertsConfig }>;
  onCreateEndpoint: (
    payload: WebhookEndpointUpsertPayload
  ) => Promise<{ ok: boolean; endpointId: string; config: WebhookAlertsConfig }>;
  onUpdateEndpoint: (
    endpointId: string,
    payload: WebhookEndpointUpsertPayload
  ) => Promise<{ ok: boolean; config: WebhookAlertsConfig }>;
  onDeleteEndpoint: (endpointId: string) => Promise<{ ok: boolean; config: WebhookAlertsConfig }>;
  onSendTestEndpoint: (
    endpointId: string
  ) => Promise<ChannelTestResult & { config?: WebhookAlertsConfig }>;
  onFetchHistory: (limit?: number) => Promise<{ entries: NotificationHistoryEntry[] }>;
  onClearHistory: () => Promise<{ ok: boolean; deleted: number }>;
  onEnabledChange?: (enabled: boolean, endpointCount: number) => void;
}

const CATEGORY_META: Array<{
  key: EmailAlertCategory;
  title: string;
  description: string;
}> = [
  {
    key: 'server_status',
    title: 'Server Offline & Recovery',
    description: 'Post when Velocity or a backend server goes offline or recovers.',
  },
  {
    key: 'bridge_status',
    title: 'Plugin Disconnected & Reconnected',
    description: 'Post when craftmatrix-proxy or craftmatrix-server drops or reconnects.',
  },
  {
    key: 'updates_available',
    title: 'Plugin & Server Updates Available',
    description: 'Post once per newly detected Velocity, companion plugin, or Hangar release.',
  },
  {
    key: 'high_latency',
    title: 'High Latency / Degraded Performance',
    description: 'Post when RTT remains above the configured alert threshold.',
  },
  {
    key: 'plugin_changes',
    title: 'Plugin Installed / Updated / Removed',
    description: 'Post when plugins are changed through CraftMatrix.',
  },
  {
    key: 'console_errors',
    title: 'Severe Console Errors & Crashes',
    description: 'Post batched FATAL/SEVERE errors and Java exceptions.',
  },
  {
    key: 'suspicious_logons',
    title: 'Suspicious Player Logons',
    description: 'Post auth anomalies, duplicate sessions, kicks, and watched account activity.',
  },
];

function formatTimestamp(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return 'Unknown';
  }
}

export function WebhookAlertsSettingsCard({
  onFetchConfig,
  onUpdateConfig,
  onCreateEndpoint,
  onUpdateEndpoint,
  onDeleteEndpoint,
  onSendTestEndpoint,
  onFetchHistory,
  onClearHistory,
  onEnabledChange,
}: WebhookAlertsSettingsCardProps) {
  const [config, setConfig] = useState<WebhookAlertsConfig | null>(null);
  const [history, setHistory] = useState<NotificationHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState<WebhookEndpointPublic | null>(null);
  const [formName, setFormName] = useState('');
  const [formFormat, setFormFormat] = useState<WebhookFormat>('discord');
  const [formUrl, setFormUrl] = useState('');
  const [formSecret, setFormSecret] = useState('');
  const [formClearSecret, setFormClearSecret] = useState(false);
  const [formEnabled, setFormEnabled] = useState(true);

  const onEnabledChangeRef = useRef(onEnabledChange);
  useEffect(() => {
    onEnabledChangeRef.current = onEnabledChange;
  }, [onEnabledChange]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, histRes] = await Promise.all([onFetchConfig(), onFetchHistory(50)]);
      setConfig(cfgRes.config);
      setHistory(histRes.entries.filter((e) => e.channel === 'webhook'));
      onEnabledChangeRef.current?.(cfgRes.config.enabled, cfgRes.config.endpoints.length);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load webhook alert settings',
      });
    } finally {
      setLoading(false);
    }
  }, [onFetchConfig, onFetchHistory]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const applyConfigPatch = async (patch: WebhookAlertsUpdatePayload, successMsg?: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onUpdateConfig(patch);
      setConfig(res.config);
      onEnabledChange?.(res.config.enabled, res.config.endpoints.length);
      if (successMsg) setFeedback({ type: 'success', text: successMsg });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update webhook settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const openCreateForm = () => {
    setEditingEndpoint(null);
    setFormName('');
    setFormFormat('discord');
    setFormUrl('');
    setFormSecret('');
    setFormClearSecret(false);
    setFormEnabled(true);
    setFormOpen(true);
  };

  const openEditForm = (ep: WebhookEndpointPublic) => {
    setEditingEndpoint(ep);
    setFormName(ep.name);
    setFormFormat(ep.format);
    setFormUrl('');
    setFormSecret('');
    setFormClearSecret(false);
    setFormEnabled(ep.enabled);
    setFormOpen(true);
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const payload: WebhookEndpointUpsertPayload = {
        name: formName.trim(),
        format: formFormat,
        enabled: formEnabled,
        ...(formUrl.trim() ? { url: formUrl.trim() } : {}),
        ...(formFormat === 'json' && formSecret.trim() ? { secret: formSecret.trim() } : {}),
        ...(formClearSecret ? { clearSecret: true } : {}),
      };

      const res = editingEndpoint
        ? await onUpdateEndpoint(editingEndpoint.id, payload)
        : await onCreateEndpoint(payload);

      setConfig(res.config);
      onEnabledChange?.(res.config.enabled, res.config.endpoints.length);
      setFormOpen(false);
      setEditingEndpoint(null);
      setFeedback({
        type: 'success',
        text: editingEndpoint
          ? `Updated webhook "${formName.trim()}".`
          : `Added webhook "${formName.trim()}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save webhook endpoint',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEndpoint = async (ep: WebhookEndpointPublic) => {
    setBusyId(ep.id);
    setFeedback(null);
    try {
      const res = await onUpdateEndpoint(ep.id, {
        name: ep.name,
        format: ep.format,
        enabled: !ep.enabled,
      });
      setConfig(res.config);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle webhook endpoint',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteEndpoint = async (id: string, name: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await onDeleteEndpoint(id);
      setConfig(res.config);
      setConfirmDeleteId(null);
      onEnabledChange?.(res.config.enabled, res.config.endpoints.length);
      setFeedback({ type: 'success', text: `Deleted webhook "${name}".` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete webhook endpoint',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestEndpoint = async (id: string) => {
    setTestingId(id);
    setFeedback(null);
    try {
      const res = await onSendTestEndpoint(id);
      if (res.config) setConfig(res.config);
      const histRes = await onFetchHistory(50);
      setHistory(histRes.entries.filter((e) => e.channel === 'webhook'));
      setFeedback({ type: res.ok ? 'success' : 'error', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Webhook test failed',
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
        Loading webhook alert settings...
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
                  e.target.checked ? 'Webhook alerts enabled.' : 'Webhook alerts disabled.'
                )
              }
              className="w-4 h-4 accent-emerald-600"
            />
            Enable Webhook Alerts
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
            Send recovery webhooks
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Webhook
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Add / Edit Webhook Form */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmitForm(e)}
          className="p-4 border border-emerald-500/40 bg-slate-50/70 dark:bg-[#0f1522] space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              {editingEndpoint ? `Edit Webhook: ${editingEndpoint.name}` : 'New Webhook Endpoint'}
            </h4>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingEndpoint(null);
              }}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Name
              </span>
              <input
                type="text"
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                maxLength={64}
                placeholder="e.g. Ops Discord Channel"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0b101b] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Format
              </span>
              <select
                value={formFormat}
                onChange={(e) => setFormFormat(e.target.value as WebhookFormat)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0b101b] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              >
                <option value="discord">Discord Webhook (Rich Embed)</option>
                <option value="json">Generic JSON Webhook</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Webhook URL {editingEndpoint ? '(leave blank to keep current URL)' : ''}
            </span>
            <input
              type="url"
              required={!editingEndpoint}
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              placeholder={
                formFormat === 'discord'
                  ? 'https://discord.com/api/webhooks/...'
                  : 'https://example.com/hooks/craftmatrix'
              }
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0b101b] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            />
          </label>

          {formFormat === 'json' && (
            <div className="space-y-1.5">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Optional HMAC-SHA256 Signing Secret{' '}
                  {editingEndpoint?.hasSecret ? '(configured — leave blank to keep)' : ''}
                </span>
                <input
                  type="password"
                  value={formSecret}
                  onChange={(e) => setFormSecret(e.target.value)}
                  disabled={formClearSecret}
                  placeholder="Adds X-CraftMatrix-Signature-256 header"
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0b101b] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 disabled:opacity-50"
                />
              </label>
              {editingEndpoint?.hasSecret && (
                <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formClearSecret}
                    onChange={(e) => setFormClearSecret(e.target.checked)}
                    className="w-3.5 h-3.5 accent-red-600"
                  />
                  Remove existing signing secret
                </label>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={formEnabled}
                onChange={(e) => setFormEnabled(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              Endpoint enabled
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingEndpoint(null);
                }}
                className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white"
              >
                {saving ? 'Saving...' : editingEndpoint ? 'Save Changes' : 'Add Endpoint'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Endpoints list */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Configured Endpoints ({config.endpoints.length})
        </h4>
        {config.endpoints.length === 0 ? (
          <div className="p-4 border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
            No webhook endpoints added yet. Click <strong>Add Webhook</strong> to connect a Discord
            channel or generic JSON endpoint.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800">
            {config.endpoints.map((ep) => (
              <div
                key={ep.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0f1522]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Webhook className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {ep.name}
                    </span>
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                      {ep.format === 'discord' ? 'Discord' : 'JSON'}
                    </span>
                    {ep.hasSecret && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
                        Signed
                      </span>
                    )}
                    {!ep.enabled && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border border-amber-500/40 text-amber-700 dark:text-amber-400">
                        Paused
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {ep.urlMasked}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Last sent: {formatTimestamp(ep.lastSentAt)}
                  </p>
                  {ep.lastError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 break-words">
                      Last error: {ep.lastError}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === ep.id}
                    onClick={() => void handleToggleEndpoint(ep)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {ep.enabled ? 'Pause' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    disabled={testingId === ep.id}
                    onClick={() => void handleTestEndpoint(ep.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Send className="w-3 h-3" />
                    {testingId === ep.id ? 'Sending...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditForm(ep)}
                    className="p-1.5 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Edit webhook"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  {confirmDeleteId === ep.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId === ep.id}
                        onClick={() => void handleDeleteEndpoint(ep.id, ep.name)}
                        className="px-2 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(ep.id)}
                      className="p-1.5 border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10"
                      aria-label="Delete webhook"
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

      {/* Shared Category Toggles */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Alert Categories Sent to Webhooks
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

      {/* Recent Webhook Delivery Log */}
      <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Recent Webhook Deliveries ({history.length})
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
          <p className="text-xs text-slate-500 dark:text-slate-400">No webhook deliveries recorded yet.</p>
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
