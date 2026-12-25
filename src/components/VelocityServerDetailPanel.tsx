import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  KeyRound,
  Link2,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Square,
  Terminal,
} from 'lucide-react';
import type {
  BackendServer,
  BridgeStatus,
  ConsoleLogEntry,
  ContainerLifecycleState,
  LatencyHistoryQueryResponse,
  LatencyPoint,
  LogHistoryQueryResponse,
  MemoryHistoryQueryResponse,
  PluginSelfUpdateResult,
  ProxyConfig,
  ProxyMetrics,
  ProxyStatus,
  SoftwareUpgradeResult,
  SoftwareUpgradeStatus,
  VelocityTomlSaveResult,
  VelocityTomlState,
} from '../types/velocity';
import { VelocityTomlPanel } from './VelocityTomlPanel';
import { ServerLatencyTile } from './ServerLatencyTile';
import { ServerMemoryTile, formatMemory } from './ServerMemoryTile';
import { SoftwareUpgradeCard } from './SoftwareUpgradeCard';
import { FileManagerPanel } from './FileManagerPanel';
import { TerminalPanel } from './TerminalPanel';

export type VelocityDetailTab = 'bridge' | 'console' | 'toml' | 'files';

interface VelocityServerDetailPanelProps {
  activeTab: VelocityDetailTab;
  onChangeTab: (tab: VelocityDetailTab) => void;
  onBackToServers: () => void;
  authToken: string | null;
  onUnauthorized: () => void;
  config: ProxyConfig;
  status: ProxyStatus;
  metrics: ProxyMetrics;
  uptimeSeconds: number;
  lastProbeAt: number | null;
  lastProbeError: string | null;
  latencyHistory: LatencyPoint[];
  sqliteEnabled: boolean;
  onFetchLatencyHistory: (
    serverId: string,
    rangeMinutes: number
  ) => Promise<LatencyHistoryQueryResponse>;
  onFetchMemoryHistory: (
    serverId: string,
    rangeMinutes: number
  ) => Promise<MemoryHistoryQueryResponse>;
  bridge: BridgeStatus;
  onUpdateConfig: (patch: Partial<ProxyConfig>) => Promise<unknown>;
  onRemoveProxy: () => Promise<unknown>;
  containerState?: ContainerLifecycleState;
  onControlContainer?: (action: 'start' | 'stop' | 'restart') => Promise<unknown>;
  onProbeNow: () => Promise<unknown>;
  onSetMonitoringPaused: (paused: boolean) => Promise<unknown>;
  onReloadProxy: () => Promise<unknown>;
  onShutdownProxy: (reason?: string) => Promise<unknown>;
  onRestartProxy: (reason?: string) => Promise<unknown>;
  onRevealBridgeToken: () => Promise<{ token: string; bridgeUrl: string }>;
  onRotateBridgeToken: () => Promise<{
    ok: boolean;
    bridge: BridgeStatus;
    token: string;
    bridgeUrl: string;
  }>;
  onDownloadBridgeAsset: (kind: 'jar' | 'bundle' | 'config', filename: string) => Promise<void>;
  onFetchToml: () => Promise<VelocityTomlState>;
  onSaveToml: (content: string) => Promise<VelocityTomlSaveResult>;
  onRestoreToml: () => Promise<VelocityTomlSaveResult>;
  logs: ConsoleLogEntry[];
  nodeLogs: Record<string, ConsoleLogEntry[]>;
  backends: BackendServer[];
  onRunCommand: (command: string) => Promise<unknown>;
  onClearLogs: () => Promise<unknown>;
  onRunNodeCommand: (nodeId: string, command: string) => Promise<unknown>;
  onClearNodeLogs: (nodeId: string) => Promise<unknown>;
  onLoadOlderLogs?: (targetId: string, beforeTs?: number) => Promise<LogHistoryQueryResponse>;
  onCheckSoftwareUpdates: () => Promise<SoftwareUpgradeStatus>;
  onUpgradeSoftware: (payload: {
    version: string;
    build?: number;
    targetJar: string;
  }) => Promise<SoftwareUpgradeResult>;
  onUpdateBridgePlugin: () => Promise<PluginSelfUpdateResult>;
}

function formatUptime(seconds: number): string {
  if (seconds <= 0) return '0s';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

export function VelocityServerDetailPanel({
  activeTab,
  onChangeTab,
  onBackToServers,
  authToken,
  onUnauthorized,
  config,
  status,
  metrics,
  uptimeSeconds,
  lastProbeAt,
  lastProbeError,
  latencyHistory,
  sqliteEnabled,
  onFetchLatencyHistory,
  onFetchMemoryHistory,
  bridge,
  onUpdateConfig,
  onRemoveProxy: _onRemoveProxy,
  containerState,
  onControlContainer,
  onProbeNow,
  onSetMonitoringPaused,
  onReloadProxy,
  onShutdownProxy,
  onRestartProxy,
  onRevealBridgeToken,
  onRotateBridgeToken,
  onDownloadBridgeAsset,
  onFetchToml,
  onSaveToml,
  onRestoreToml,
  logs,
  nodeLogs,
  backends,
  onRunCommand,
  onClearLogs,
  onRunNodeCommand,
  onClearNodeLogs,
  onLoadOlderLogs,
  onCheckSoftwareUpdates,
  onUpgradeSoftware,
  onUpdateBridgePlugin,
}: VelocityServerDetailPanelProps) {
  const [name, setName] = useState(config.name);
  const [host, setHost] = useState(config.host);
  const [port, setPort] = useState(String(config.port));
  const [probeIntervalMs, setProbeIntervalMs] = useState(String(config.probeIntervalMs));
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);

  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealingToken, setRevealingToken] = useState(false);
  const [confirmRotateToken, setConfirmRotateToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [downloadingAsset, setDownloadingAsset] = useState<'jar' | 'bundle' | 'config' | null>(null);
  const [reloadingProxy, setReloadingProxy] = useState(false);
  const [confirmPowerAction, setConfirmPowerAction] = useState<'shutdown' | 'restart' | null>(null);
  const [powerReason, setPowerReason] = useState('');
  const [powerBusy, setPowerBusy] = useState(false);
  const [containerBusy, setContainerBusy] = useState<'start' | 'stop' | 'restart' | null>(null);
  const [powerFeedback, setPowerFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmPluginUpdate, setConfirmPluginUpdate] = useState(false);
  const [updatingPlugin, setUpdatingPlugin] = useState(false);
  const [pluginUpdateResult, setPluginUpdateResult] = useState<PluginSelfUpdateResult | null>(null);
  const [pluginUpdateError, setPluginUpdateError] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleUpdateBridgePlugin = async () => {
    setUpdatingPlugin(true);
    setConfirmPluginUpdate(false);
    setPluginUpdateError(null);
    setPluginUpdateResult(null);
    try {
      const res = await onUpdateBridgePlugin();
      setPluginUpdateResult(res);
    } catch (err) {
      setPluginUpdateError(
        err instanceof Error ? err.message : 'Failed to update craftmatrix-proxy plugin'
      );
    } finally {
      setUpdatingPlugin(false);
    }
  };

  useEffect(() => {
    setName(config.name);
    setHost(config.host);
    setPort(String(config.port));
    setProbeIntervalMs(String(config.probeIntervalMs));
  }, [config.name, config.host, config.port, config.probeIntervalMs]);

  const statusMeta = {
    online: { label: 'Online', className: 'text-emerald-600 dark:text-emerald-400' },
    pending: { label: 'Checking', className: 'text-amber-600 dark:text-amber-400' },
    paused: { label: 'Paused', className: 'text-slate-500 dark:text-slate-400' },
    unreachable: { label: 'Offline', className: 'text-rose-600 dark:text-rose-400' },
  }[status];

  const copyText = async (value: string, field: 'url' | 'token') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Clipboard write failed in browser context. Copy the value manually.',
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onUpdateConfig({
        name,
        host,
        port: Number(port),
        probeIntervalMs: Number(probeIntervalMs),
      });
      setFeedback({
        type: 'success',
        text: `Live TCP SLP monitoring updated for ${host}:${port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update Velocity server settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleProbeNow = async () => {
    setProbing(true);
    setFeedback(null);
    try {
      await onProbeNow();
      setFeedback({
        type: 'success',
        text: `Completed live TCP SLP probe for ${config.host}:${config.port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Health check failed',
      });
    } finally {
      setProbing(false);
    }
  };

  const handleTogglePaused = async () => {
    setTogglingPause(true);
    setFeedback(null);
    try {
      const nextPaused = status !== 'paused';
      await onSetMonitoringPaused(nextPaused);
      setFeedback({
        type: 'success',
        text: nextPaused
          ? `Paused background TCP SLP polling for ${config.host}:${config.port}.`
          : `Resumed background TCP SLP polling for ${config.host}:${config.port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update monitoring state',
      });
    } finally {
      setTogglingPause(false);
    }
  };

  const handleToggleRevealToken = async () => {
    if (revealedToken) {
      setRevealedToken(null);
      return;
    }
    setRevealingToken(true);
    setFeedback(null);
    try {
      const res = await onRevealBridgeToken();
      setRevealedToken(res.token);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reveal bridge token',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleCopyToken = async () => {
    if (revealedToken) {
      await copyText(revealedToken, 'token');
      return;
    }
    setRevealingToken(true);
    try {
      const res = await onRevealBridgeToken();
      setRevealedToken(res.token);
      await copyText(res.token, 'token');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to fetch bridge token',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleRotateToken = async () => {
    setRotatingToken(true);
    setFeedback(null);
    try {
      const res = await onRotateBridgeToken();
      setRevealedToken(res.token);
      setConfirmRotateToken(false);
      setFeedback({
        type: 'success',
        text: 'Rotated craftmatrix-proxy authentication token. Update plugins/craftmatrix-proxy/config.properties on Velocity to reconnect.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rotate bridge token',
      });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleDownloadAsset = async (kind: 'jar' | 'bundle' | 'config', filename: string) => {
    setDownloadingAsset(kind);
    setFeedback(null);
    try {
      await onDownloadBridgeAsset(kind, filename);
      setFeedback({
        type: 'success',
        text: `Downloaded ${filename}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to download ${filename}`,
      });
    } finally {
      setDownloadingAsset(null);
    }
  };

  const handleReloadProxy = async () => {
    setReloadingProxy(true);
    setFeedback(null);
    try {
      await onReloadProxy();
      setFeedback({
        type: 'success',
        text: 'Reloaded Velocity configuration via craftmatrix-proxy.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reload Velocity configuration',
      });
    } finally {
      setReloadingProxy(false);
    }
  };

  const handleConfirmPowerAction = async () => {
    if (!confirmPowerAction) return;
    const action = confirmPowerAction;
    setPowerBusy(true);
    setPowerFeedback(null);
    setFeedback(null);
    try {
      const trimmed = powerReason.trim() || undefined;
      if (action === 'restart') {
        const res = (await onRestartProxy(trimmed)) as { message?: string } | undefined;
        const text =
          res?.message ||
          'Issued restart command to Velocity proxy (requires host supervisor/auto-restart script).';
        setPowerFeedback({ type: 'success', text });
        setFeedback({ type: 'success', text });
      } else {
        const res = (await onShutdownProxy(trimmed)) as { message?: string } | undefined;
        const text = res?.message || 'Issued graceful shutdown command to Velocity proxy.';
        setPowerFeedback({ type: 'success', text });
        setFeedback({ type: 'success', text });
      }
      setConfirmPowerAction(null);
      setPowerReason('');
    } catch (err) {
      const text =
        err instanceof Error
          ? err.message
          : action === 'restart'
          ? 'Failed to restart Velocity proxy'
          : 'Failed to shut down Velocity proxy';
      setPowerFeedback({ type: 'error', text });
      setFeedback({ type: 'error', text });
    } finally {
      setPowerBusy(false);
    }
  };

  const handleContainerAction = async (action: 'start' | 'stop' | 'restart') => {
    if (!onControlContainer) return;
    setContainerBusy(action);
    setPowerFeedback(null);
    setFeedback(null);
    try {
      await onControlContainer(action);
      const label =
        action === 'start'
          ? 'Started Velocity proxy container.'
          : action === 'stop'
          ? 'Stopped Velocity proxy container.'
          : 'Restarted Velocity proxy container.';
      setPowerFeedback({ type: 'success', text: label });
    } catch (err) {
      setPowerFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to ${action} Velocity container`,
      });
    } finally {
      setContainerBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Velocity Server Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBackToServers}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Servers
          </button>

          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                {config.name}
              </h1>
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Velocity Proxy
              </span>
              <span className={`text-xs font-medium ${statusMeta.className}`}>
                · {statusMeta.label}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              <span>
                {config.host}:{config.port}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {metrics.onlinePlayers} / {metrics.maxPlayers} players
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {status === 'online' && metrics.avgLatencyMs > 0
                  ? `${metrics.avgLatencyMs.toFixed(1)} ms`
                  : 'Latency —'}
              </span>
              <span aria-hidden="true">·</span>
              {(() => {
                const mem = bridge.connected ? bridge.memory : null;
                if (!mem) return <span>RAM —</span>;
                const pct =
                  mem.maxMb > 0 ? Math.min(100, (mem.usedMb / mem.maxMb) * 100) : null;
                const colorClass =
                  pct !== null && pct >= 90
                    ? 'text-rose-600 dark:text-rose-400'
                    : pct !== null && pct >= 75
                    ? 'text-amber-600 dark:text-amber-400'
                    : '';
                return (
                  <span className={colorClass}>
                    RAM {formatMemory(mem.usedMb)}
                    {mem.maxMb > 0
                      ? ` / ${formatMemory(mem.maxMb)} (${Math.round(pct!)}%)`
                      : ''}
                  </span>
                );
              })()}
              {status === 'online' && uptimeSeconds > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Up {formatUptime(uptimeSeconds)}</span>
                </>
              )}
              {bridge.connected && bridge.proxyVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{bridge.proxyVersion}</span>
                </>
              )}
            </div>
            {lastProbeError && status === 'unreachable' && (
              <div className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                {lastProbeError}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={probing}
            onClick={handleProbeNow}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#111724] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? 'Checking...' : 'Check Now'}
          </button>

          <button
            type="button"
            disabled={togglingPause}
            onClick={handleTogglePaused}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              status === 'paused'
                ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-600 text-white'
                : 'bg-amber-500/12 hover:bg-amber-500/20 border-amber-500/30 text-amber-800 dark:text-amber-300'
            }`}
          >
            {status === 'paused' ? (
              <>
                <Play className="w-3.5 h-3.5" />
                Resume Checks
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause Checks
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!bridge.connected || powerBusy}
            title={
              bridge.connected
                ? 'Restart Velocity proxy (requires host supervisor or auto-restart script)'
                : 'Connect craftmatrix-proxy to restart Velocity'
            }
            onClick={() => {
              setPowerFeedback(null);
              setConfirmPowerAction((cur) => (cur === 'restart' ? null : 'restart'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-500/12 hover:bg-amber-500/20 disabled:opacity-40 border border-amber-500/30 text-amber-800 dark:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${powerBusy && confirmPowerAction === 'restart' ? 'animate-spin' : ''}`} />
            Restart
          </button>

          <button
            type="button"
            disabled={!bridge.connected || powerBusy}
            title={
              bridge.connected
                ? 'Gracefully shut down Velocity proxy'
                : 'Connect craftmatrix-proxy to shut down Velocity'
            }
            onClick={() => {
              setPowerFeedback(null);
              setConfirmPowerAction((cur) => (cur === 'shutdown' ? null : 'shutdown'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
            Shut Down
          </button>

          {onControlContainer && containerState && (
            <div className="inline-flex items-center gap-1.5">
              {containerState !== 'running' ? (
                <button
                  type="button"
                  disabled={containerBusy !== null}
                  onClick={() => void handleContainerAction('start')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {containerBusy === 'start' ? 'Starting...' : 'Start Container'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={containerBusy !== null}
                    onClick={() => void handleContainerAction('restart')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${containerBusy === 'restart' ? 'animate-spin' : ''}`} />
                    Restart Container
                  </button>
                  <button
                    type="button"
                    disabled={containerBusy !== null}
                    onClick={() => void handleContainerAction('stop')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop Container
                  </button>
                </>
              )}
            </div>
          )}

          <span className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 whitespace-nowrap shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            Protected Core Proxy
          </span>
        </div>
      </div>

      {confirmPowerAction && bridge.connected && (
        <div
          className={`p-4 border space-y-3 ${
            confirmPowerAction === 'restart'
              ? 'bg-amber-50 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/60'
              : 'bg-rose-50 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/60'
          }`}
        >
          <div
            className={`flex items-start gap-2 text-xs ${
              confirmPowerAction === 'restart'
                ? 'text-amber-900 dark:text-amber-200'
                : 'text-rose-900 dark:text-rose-200'
            }`}
          >
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                confirmPowerAction === 'restart'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            />
            <span>
              {confirmPowerAction === 'restart' ? (
                <>
                  Restart <span className="font-mono font-semibold">{config.name}</span>? Velocity has no built-in restart command, so this gracefully shuts it down with a restart notice—make sure your host runs an auto-restart supervisor (systemd, Docker, Pterodactyl, or start loop).
                </>
              ) : (
                <>
                  Gracefully shut down <span className="font-mono font-semibold">{config.name}</span>? Connected players will be disconnected with the optional reason below.
                </>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={powerReason}
              onChange={(e) => setPowerReason(e.target.value)}
              placeholder={
                confirmPowerAction === 'restart'
                  ? 'Optional restart reason (e.g. Applying updates)'
                  : 'Optional shutdown reason (e.g. Server maintenance)'
              }
              className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-white dark:bg-[#0A0E17] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              disabled={powerBusy}
              onClick={() => {
                setConfirmPowerAction(null);
                setPowerReason('');
              }}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={powerBusy}
              onClick={() => void handleConfirmPowerAction()}
              className={`px-3.5 py-1.5 text-xs font-medium disabled:opacity-60 text-white cursor-pointer ${
                confirmPowerAction === 'restart'
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              {powerBusy
                ? confirmPowerAction === 'restart'
                  ? 'Restarting...'
                  : 'Shutting Down...'
                : confirmPowerAction === 'restart'
                ? 'Confirm Restart'
                : 'Confirm Shutdown'}
            </button>
          </div>
        </div>
      )}

      {powerFeedback && (
        <div
          className={`px-4 py-2.5 border text-xs flex items-center justify-between gap-3 ${
            powerFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{powerFeedback.text}</span>
          <button
            type="button"
            onClick={() => setPowerFeedback(null)}
            className="text-[11px] font-medium underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}



      {/* Section Navigation Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChangeTab('console')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'console'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-[#111724]'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Terminal className="w-3.5 h-3.5" />
          Console
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('bridge')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'bridge'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-[#111724]'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          Proxy &amp; craftmatrix-proxy
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('toml')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'toml'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-[#111724]'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          <span className="font-mono">velocity.toml</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('files')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'files'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-[#111724]'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          Files
        </button>
      </div>

      {activeTab === 'console' ? (
        <TerminalPanel
          embeddedTargetId="proxy"
          logs={logs}
          nodeLogs={nodeLogs}
          backends={backends}
          status={status}
          proxyName={config.name}
          bridgeConnected={bridge.connected}
          onRunCommand={onRunCommand}
          onClearLogs={onClearLogs}
          onRunNodeCommand={onRunNodeCommand}
          onClearNodeLogs={onClearNodeLogs}
          onOpenNodePairing={() => onChangeTab('bridge')}
          onLoadOlderLogs={onLoadOlderLogs}
        />
      ) : activeTab === 'toml' ? (
        <VelocityTomlPanel
          embedded
          bridgeConnected={bridge.connected}
          serverLabel={config.name}
          onFetchToml={onFetchToml}
          onSaveToml={onSaveToml}
          onRestoreToml={onRestoreToml}
          onNavigateToBridge={() => onChangeTab('bridge')}
          onBackToServers={onBackToServers}
        />
      ) : activeTab === 'files' ? (
        <FileManagerPanel
          baseApiPath="/api/proxy/files"
          authToken={authToken}
          onUnauthorized={onUnauthorized}
          connected={bridge.connected}
          serverLabel={config.name}
          pluginName="craftmatrix-proxy"
          onOpenPluginSetup={() => onChangeTab('bridge')}
        />
      ) : (
        <div className="space-y-6 max-w-4xl">
          {feedback && (
            <div
              className={`px-4 py-3 border text-sm ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <ServerLatencyTile
            serverId="__proxy__"
            serverLabel={config.name}
            liveLatencyHistory={latencyHistory}
            lastProbeAt={lastProbeAt}
            currentLatencyMs={metrics.avgLatencyMs}
            isOffline={status === 'unreachable'}
            isPaused={status === 'paused'}
            sqliteEnabled={sqliteEnabled}
            onFetchLatencyHistory={onFetchLatencyHistory}
          />

          <ServerMemoryTile
            serverId="__proxy__"
            serverLabel={config.name}
            pluginName="craftmatrix-proxy"
            connected={bridge.connected}
            currentMemory={bridge.memory ?? null}
            sqliteEnabled={sqliteEnabled}
            onFetchMemoryHistory={onFetchMemoryHistory}
          />

          <SoftwareUpgradeCard
            title="Velocity Proxy Upgrade (Official Source)"
            targetLabel={config.name}
            pluginName="craftmatrix-proxy"
            bridgeConnected={bridge.connected}
            onCheckUpdates={onCheckSoftwareUpdates}
            onUpgrade={onUpgradeSoftware}
            onShutdownToRestart={() =>
              onShutdownProxy('Restarting Velocity to apply official software upgrade')
            }
            defaultProjectLabel="Velocity"
          />

          {/* Velocity Proxy Endpoint Configuration */}
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Velocity Server Endpoint &amp; Polling
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Network address, display label, and health check interval for this Velocity proxy.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Server Label
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="velocity-proxy"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Health Check Interval
                </label>
                <select
                  value={probeIntervalMs}
                  onChange={(e) => setProbeIntervalMs(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums cursor-pointer"
                >
                  <option value="5000">5000 ms (5s — Default)</option>
                  <option value="10000">10000 ms (10s)</option>
                  <option value="15000">15000 ms (15s)</option>
                  <option value="30000">30000 ms (30s)</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Minimum 5s interval enforced to avoid unnecessary socket churn.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Velocity Host / IP
                </label>
                <input
                  type="text"
                  required
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="127.0.0.1"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Velocity Port
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
              >
                {saving ? 'Applying...' : 'Save & Apply Server'}
              </button>
            </div>
          </form>

          {/* craftmatrix-proxy */}
          <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    craftmatrix-proxy Plugin
                  </h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Install the lightweight <span className="font-mono">craftmatrix-proxy</span> companion plugin on your Velocity 3.3+ server for authenticated console execution, player kick/transfer, live backend sync, automatic plugin JAR deployment, and config reloads.
                </p>
              </div>

              <div className="text-right shrink-0">
                <div className="inline-flex items-center gap-2 text-xs font-medium">
                  <span
                    className={`w-2 h-2 shrink-0 ${
                      bridge.connected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span
                    className={
                      bridge.connected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {bridge.connected ? 'craftmatrix-proxy Connected' : 'Awaiting craftmatrix-proxy Connection'}
                  </span>
                </div>
                {bridge.connected ? (
                  <div className="space-y-0.5 mt-0.5">
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      {bridge.proxyVersion || 'Velocity'} · {bridge.remoteServerCount} servers ·{' '}
                      {bridge.remotePlugins.length} plugins
                    </div>
                    {bridge.updateAvailable ? (
                      <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                        <ArrowUpCircle className="w-3 h-3 shrink-0" />
                        <span>
                          Plugin v{bridge.pluginVersion ?? 'unknown'} → v{bridge.latestPluginVersion}{' '}
                          available
                        </span>
                      </div>
                    ) : bridge.pluginVersion ? (
                      <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>Plugin v{bridge.pluginVersion} · Up to date</span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    Bundled plugin: v{bridge.latestPluginVersion}
                  </div>
                )}
              </div>
            </div>

            {bridge.connected && bridge.updateAvailable && !pluginUpdateResult && (
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-start gap-2.5 max-w-xl">
                  <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    An updated <span className="font-mono">craftmatrix-proxy</span> plugin is available (
                    <span className="font-mono tabular-nums">
                      v{bridge.pluginVersion ?? '?'} → v{bridge.latestPluginVersion}
                    </span>
                    ).{' '}
                    {bridge.hasPrebuiltJar
                      ? 'Push the verified JAR directly to plugins/ and restart Velocity.'
                      : 'No prebuilt craftmatrix-proxy.jar is bundled on this server yet; download the Maven kit below or place the built JAR in public-assets/.'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {confirmPluginUpdate ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmPluginUpdate(false)}
                        disabled={updatingPlugin}
                        className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#0A0E17] border border-amber-300 dark:border-amber-700/70 text-amber-900 dark:text-amber-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateBridgePlugin()}
                        disabled={updatingPlugin || !bridge.hasPrebuiltJar}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                        Confirm Update
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmPluginUpdate(true)}
                      disabled={updatingPlugin || !bridge.hasPrebuiltJar}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <ArrowUpCircle className={`w-3.5 h-3.5 ${updatingPlugin ? 'animate-pulse' : ''}`} />
                      {updatingPlugin ? 'Updating...' : `Update to v${bridge.latestPluginVersion}`}
                    </button>
                  )}
                </div>
              </div>
            )}

            {pluginUpdateError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
                {pluginUpdateError}
              </div>
            )}

            {pluginUpdateResult && (
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 max-w-xl">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-medium">{pluginUpdateResult.message}</div>
                    <div className="font-mono text-[11px] text-emerald-800/80 dark:text-emerald-300/80 break-all">
                      SHA-256: {pluginUpdateResult.sha256}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void onShutdownProxy('Restarting Velocity to load updated craftmatrix-proxy plugin')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white shrink-0 transition-colors cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  Shut Down to Restart
                </button>
              </div>
            )}

            {/* Connection URL & Token */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Bridge WebSocket URL
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(bridge.bridgeUrl, 'url')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                  >
                    {copiedField === 'url' ? (
                      <>
                        <Check className="w-3 h-3" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy URL
                      </>
                    )}
                  </button>
                </div>
                <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
                  {bridge.bridgeUrl}
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    <KeyRound className="w-3 h-3" />
                    Bridge Secret Token
                  </span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={revealingToken}
                      onClick={handleToggleRevealToken}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      {revealedToken ? (
                        <>
                          <EyeOff className="w-3 h-3" />
                          Hide
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3" />
                          Reveal
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={revealingToken}
                      onClick={handleCopyToken}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                    >
                      {copiedField === 'token' ? (
                        <>
                          <Check className="w-3 h-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRotateToken((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rotate
                    </button>
                  </div>
                </div>
                <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
                  {revealedToken ?? bridge.tokenMasked}
                </div>
              </div>
            </div>

            {confirmRotateToken && (
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Rotating the bridge token immediately disconnects the active Velocity companion plugin until you update{' '}
                    <span className="font-mono">plugins/craftmatrix-proxy/config.properties</span>.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={rotatingToken}
                    onClick={() => setConfirmRotateToken(false)}
                    className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={rotatingToken}
                    onClick={handleRotateToken}
                    className="px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white cursor-pointer"
                  >
                    {rotatingToken ? 'Rotating...' : 'Confirm Rotate'}
                  </button>
                </div>
              </div>
            )}

            {bridge.connected && bridge.updateAvailable && (
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  A newer <span className="font-mono">craftmatrix-proxy</span> release is bundled (
                  <span className="font-mono tabular-nums">
                    v{bridge.pluginVersion ?? 'unknown'} → v{bridge.latestPluginVersion}
                  </span>
                  ). Download the updated {bridge.hasPrebuiltJar ? 'plugin JAR or kit' : 'kit'} below and restart Velocity to apply it.
                </span>
              </div>
            )}

            {/* Companion Plugin Downloads & Lifecycle Controls */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Companion Plugin Files
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {bridge.hasPrebuiltJar && (
                    <button
                      type="button"
                      disabled={downloadingAsset !== null}
                      onClick={() => handleDownloadAsset('jar', 'craftmatrix-proxy.jar')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {downloadingAsset === 'jar' ? 'Downloading...' : 'Download Plugin JAR'}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={downloadingAsset !== null}
                    onClick={() => handleDownloadAsset('bundle', 'craftmatrix-proxy-kit.zip')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      bridge.hasPrebuiltJar
                        ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    } disabled:opacity-60`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {downloadingAsset === 'bundle' ? 'Packing ZIP...' : 'Download craftmatrix-proxy Kit (.zip)'}
                  </button>

                  <button
                    type="button"
                    disabled={downloadingAsset !== null}
                    onClick={() => handleDownloadAsset('config', 'config.properties')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {downloadingAsset === 'config' ? 'Exporting...' : 'Download config.properties'}
                  </button>
                </div>
                {!bridge.hasPrebuiltJar && (
                  <p className="text-[11px] text-slate-500">
                    Bridge Kit (.zip) includes full Java source, Maven build file, and pre-filled{' '}
                    <span className="font-mono">config.properties</span> (prebuilt JAR is also included in Docker images).
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Server Lifecycle
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!bridge.connected || reloadingProxy}
                    onClick={handleReloadProxy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${reloadingProxy ? 'animate-spin' : ''}`} />
                    {reloadingProxy ? 'Reloading...' : 'Reload Velocity'}
                  </button>

                  <button
                    type="button"
                    disabled={!bridge.connected || powerBusy}
                    onClick={() => {
                      setPowerFeedback(null);
                      setConfirmPowerAction('restart');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500/12 hover:bg-amber-500/20 disabled:opacity-40 border border-amber-500/30 text-amber-800 dark:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restart Velocity
                  </button>

                  <button
                    type="button"
                    disabled={!bridge.connected || powerBusy}
                    onClick={() => {
                      setPowerFeedback(null);
                      setConfirmPowerAction('shutdown');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    Graceful Shutdown
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
