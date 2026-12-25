import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  KeyRound,
  Link2,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  BackendServer,
  ConsoleLogEntry,
  LatencyHistoryQueryResponse,
  LogHistoryQueryResponse,
  MemoryHistoryQueryResponse,
  OfficialSoftwareProject,
  PluginSelfUpdateResult,
  ProxyStatus,
  ServerConfigFilesResponse,
  ServerConfigSaveResult,
  ServerConfigState,
  SoftwareUpgradeResult,
  SoftwareUpgradeStatus,
} from '../types/velocity';
import { ServerConfigPanel } from './ServerConfigPanel';
import { ServerLatencyTile } from './ServerLatencyTile';
import { ServerMemoryTile, formatMemory } from './ServerMemoryTile';
import { SoftwareUpgradeCard } from './SoftwareUpgradeCard';
import { FileManagerPanel } from './FileManagerPanel';
import { TerminalPanel } from './TerminalPanel';

export type MinecraftDetailTab = 'bridge' | 'console' | 'config' | 'files';

interface MinecraftServerDetailPanelProps {
  node: BackendServer;
  activeTab: MinecraftDetailTab;
  onChangeTab: (tab: MinecraftDetailTab) => void;
  onBackToServers: () => void;
  authToken: string | null;
  onUnauthorized: () => void;
  nodeBridgeUrl: string;
  hasPrebuiltNodeJar: boolean;
  latestNodeBridgeVersion: string;
  sqliteEnabled: boolean;
  onFetchLatencyHistory: (
    serverId: string,
    rangeMinutes: number
  ) => Promise<LatencyHistoryQueryResponse>;
  onFetchMemoryHistory: (
    serverId: string,
    rangeMinutes: number
  ) => Promise<MemoryHistoryQueryResponse>;
  onPingNode: (id: string) => Promise<unknown>;
  onRemoveNode: (id: string) => Promise<unknown>;
  onControlContainer?: (id: string, action: 'start' | 'stop' | 'restart') => Promise<unknown>;
  onOpenRemoveModal?: (node: BackendServer) => void;
  onOpenPortals?: () => void;
  onRevealNodeToken: (id: string) => Promise<{
    token: string;
    nodeBridgeUrl: string;
    nodeName: string;
  }>;
  onRotateNodeToken: (id: string) => Promise<{
    token: string;
    nodeBridgeUrl: string;
  }>;
  onDownloadNodeBridgeAsset: (
    nodeId: string,
    kind: 'jar' | 'bundle' | 'config',
    filename: string
  ) => Promise<void>;
  onFetchNodeConfigFiles: (nodeId: string) => Promise<ServerConfigFilesResponse>;
  onFetchNodeConfigFile: (nodeId: string, file: string) => Promise<ServerConfigState>;
  onSaveNodeConfigFile: (
    nodeId: string,
    file: string,
    content: string
  ) => Promise<ServerConfigSaveResult>;
  onRestoreNodeConfigFile: (nodeId: string, file: string) => Promise<ServerConfigSaveResult>;
  logs: ConsoleLogEntry[];
  nodeLogs: Record<string, ConsoleLogEntry[]>;
  backends: BackendServer[];
  proxyStatus: ProxyStatus;
  proxyName: string;
  bridgeConnected: boolean;
  onRunCommand: (command: string) => Promise<unknown>;
  onClearLogs: () => Promise<unknown>;
  onRunNodeCommand: (nodeId: string, command: string) => Promise<unknown>;
  onClearNodeLogs: (nodeId: string) => Promise<unknown>;
  onLoadOlderLogs?: (targetId: string, beforeTs?: number) => Promise<LogHistoryQueryResponse>;
  onShutdownNode: (nodeId: string, reason?: string) => Promise<unknown>;
  onRestartNode: (nodeId: string, reason?: string) => Promise<unknown>;
  onCheckSoftwareUpdates: (
    nodeId: string,
    project?: Exclude<OfficialSoftwareProject, 'velocity'>
  ) => Promise<SoftwareUpgradeStatus>;
  onUpgradeSoftware: (
    nodeId: string,
    payload: {
      project?: Exclude<OfficialSoftwareProject, 'velocity'>;
      version: string;
      build?: number;
      targetJar: string;
    }
  ) => Promise<SoftwareUpgradeResult>;
  onUpdateNodeBridgePlugin: (nodeId: string) => Promise<PluginSelfUpdateResult>;
}

export function MinecraftServerDetailPanel({
  node,
  activeTab,
  onChangeTab,
  onBackToServers,
  authToken,
  onUnauthorized,
  nodeBridgeUrl,
  hasPrebuiltNodeJar,
  latestNodeBridgeVersion,
  sqliteEnabled,
  onFetchLatencyHistory,
  onFetchMemoryHistory,
  onPingNode,
  onRemoveNode,
  onControlContainer,
  onOpenRemoveModal,
  onOpenPortals,
  onRevealNodeToken,
  onRotateNodeToken,
  onDownloadNodeBridgeAsset,
  onFetchNodeConfigFiles,
  onFetchNodeConfigFile,
  onSaveNodeConfigFile,
  onRestoreNodeConfigFile,
  logs,
  nodeLogs,
  backends,
  proxyStatus,
  proxyName,
  bridgeConnected,
  onRunCommand,
  onClearLogs,
  onRunNodeCommand,
  onClearNodeLogs,
  onLoadOlderLogs,
  onShutdownNode,
  onRestartNode,
  onCheckSoftwareUpdates,
  onUpgradeSoftware,
  onUpdateNodeBridgePlugin,
}: MinecraftServerDetailPanelProps) {
  const [pinging, setPinging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [containerBusy, setContainerBusy] = useState<'start' | 'stop' | 'restart' | null>(null);
  const [confirmPowerAction, setConfirmPowerAction] = useState<'shutdown' | 'restart' | null>(null);
  const [powerReason, setPowerReason] = useState('');
  const [powerBusy, setPowerBusy] = useState(false);
  const [powerFeedback, setPowerFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const isLobby = node.role === 'lobby';

  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealedUrl, setRevealedUrl] = useState<string | null>(null);
  const [revealingToken, setRevealingToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [confirmRotateToken, setConfirmRotateToken] = useState(false);
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [downloadingAsset, setDownloadingAsset] = useState<string | null>(null);
  const [confirmPluginUpdate, setConfirmPluginUpdate] = useState(false);
  const [updatingPlugin, setUpdatingPlugin] = useState(false);
  const [pluginUpdateResult, setPluginUpdateResult] = useState<PluginSelfUpdateResult | null>(null);
  const [pluginUpdateError, setPluginUpdateError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleConfirmPowerAction = async () => {
    if (!confirmPowerAction) return;
    const action = confirmPowerAction;
    setPowerBusy(true);
    setPowerFeedback(null);
    try {
      const trimmed = powerReason.trim() || undefined;
      if (action === 'restart') {
        const res = (await onRestartNode(node.id, trimmed)) as { message?: string } | undefined;
        setPowerFeedback({
          type: 'success',
          text: res?.message || `Initiated restart on ${node.name}.`,
        });
      } else {
        const res = (await onShutdownNode(node.id, trimmed)) as { message?: string } | undefined;
        setPowerFeedback({
          type: 'success',
          text: res?.message || `Issued graceful shutdown command to ${node.name}.`,
        });
      }
      setConfirmPowerAction(null);
      setPowerReason('');
    } catch (err) {
      setPowerFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : action === 'restart'
            ? `Failed to restart ${node.name}`
            : `Failed to shut down ${node.name}`,
      });
    } finally {
      setPowerBusy(false);
    }
  };

  const handleUpdateNodePlugin = async () => {
    setUpdatingPlugin(true);
    setConfirmPluginUpdate(false);
    setPluginUpdateError(null);
    setPluginUpdateResult(null);
    try {
      const res = await onUpdateNodeBridgePlugin(node.id);
      setPluginUpdateResult(res);
    } catch (err) {
      setPluginUpdateError(
        err instanceof Error ? err.message : 'Failed to update craftmatrix-server plugin'
      );
    } finally {
      setUpdatingPlugin(false);
    }
  };

  const nodeBridgeConnected = Boolean(node.nodeBridge?.connected);
  const effectiveBridgeUrl = revealedUrl || nodeBridgeUrl || 'ws://127.0.0.1:3000/node-bridge';

  const statusMeta =
    node.status === 'online'
      ? { label: 'Online', className: 'text-emerald-600 dark:text-emerald-400' }
      : node.status === 'degraded'
      ? { label: 'Degraded', className: 'text-amber-600 dark:text-amber-400' }
      : { label: 'Offline', className: 'text-rose-600 dark:text-rose-400' };

  const copyText = async (text: string, field: 'url' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Clipboard access was blocked by the browser.',
      });
    }
  };

  const handlePing = async () => {
    setPinging(true);
    setFeedback(null);
    try {
      await onPingNode(node.id);
    } finally {
      setPinging(false);
    }
  };

  const handleContainerAction = async (action: 'start' | 'stop' | 'restart') => {
    if (!onControlContainer) return;
    setContainerBusy(action);
    setPowerFeedback(null);
    setFeedback(null);
    try {
      await onControlContainer(node.id, action);
      setPowerFeedback({
        type: 'success',
        text: `Container ${action} command completed for ${node.name}.`,
      });
    } catch (err) {
      setPowerFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to ${action} container`,
      });
    } finally {
      setContainerBusy(null);
    }
  };

  const handleConfirmRemove = async () => {
    setRemoving(true);
    setFeedback(null);
    try {
      await onRemoveNode(node.id);
      onBackToServers();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to remove server',
      });
      setRemoving(false);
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
      const res = await onRevealNodeToken(node.id);
      setRevealedToken(res.token);
      setRevealedUrl(res.nodeBridgeUrl);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reveal craftmatrix-server token',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleCopyToken = async () => {
    setFeedback(null);
    try {
      let token = revealedToken;
      if (!token) {
        const res = await onRevealNodeToken(node.id);
        setRevealedToken(res.token);
        setRevealedUrl(res.nodeBridgeUrl);
        token = res.token;
      }
      await copyText(token, 'token');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to copy craftmatrix-server token',
      });
    }
  };

  const handleRotateToken = async () => {
    setRotatingToken(true);
    setFeedback(null);
    try {
      const res = await onRotateNodeToken(node.id);
      setRevealedToken(res.token);
      setRevealedUrl(res.nodeBridgeUrl);
      setConfirmRotateToken(false);
      setFeedback({
        type: 'success',
        text: `Rotated craftmatrix-server token for ${node.name}. Update plugins/craftmatrix-server/config.yml on that server to reconnect.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rotate craftmatrix-server token',
      });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleDownload = async (kind: 'jar' | 'bundle' | 'config', filename: string) => {
    setDownloadingAsset(kind);
    setFeedback(null);
    try {
      await onDownloadNodeBridgeAsset(node.id, kind, filename);
      setFeedback({
        type: 'success',
        text: `Downloaded ${filename}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Download failed',
      });
    } finally {
      setDownloadingAsset(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Minecraft Server Header */}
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
                {node.name}
              </h1>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {node.nodeBridge?.serverSoftware || 'Minecraft Server'}
              </span>
              <span className={`text-xs font-medium ${statusMeta.className}`}>
                · {statusMeta.label}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              <span>
                {node.host}:{node.port}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {node.onlinePlayers} / {node.maxPlayers} players
              </span>
              <span aria-hidden="true">·</span>
              <span>{node.status === 'offline' ? 'Latency —' : `${node.latencyMs.toFixed(1)} ms`}</span>
              <span aria-hidden="true">·</span>
              {(() => {
                const mem = node.nodeBridge?.connected ? node.nodeBridge.memory : null;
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
              {node.version && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{node.version}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={pinging}
            onClick={handlePing}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#111724] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pinging ? 'animate-spin' : ''}`} />
            {pinging ? 'Checking...' : 'Ping Server'}
          </button>

          <button
            type="button"
            disabled={!nodeBridgeConnected || powerBusy}
            title={
              nodeBridgeConnected
                ? 'Restart server (uses Spigot/Paper restart script or host supervisor)'
                : 'Connect craftmatrix-server to restart this server'
            }
            onClick={() => {
              setConfirmRemove(false);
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
            disabled={!nodeBridgeConnected || powerBusy}
            title={
              nodeBridgeConnected
                ? 'Gracefully shut down this server'
                : 'Connect craftmatrix-server to shut down this server'
            }
            onClick={() => {
              setConfirmRemove(false);
              setPowerFeedback(null);
              setConfirmPowerAction((cur) => (cur === 'shutdown' ? null : 'shutdown'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
            Shut Down
          </button>

          {node.container && onControlContainer && (
            <div className="inline-flex items-center gap-1.5">
              {node.container.state !== 'running' ? (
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

          {isLobby && onOpenPortals && (
            <button
              type="button"
              onClick={onOpenPortals}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#111724] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" />
              Portals
            </button>
          )}

          {isLobby ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 whitespace-nowrap shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              Protected Core Lobby
            </span>
          ) : (
            <button
              type="button"
              disabled={removing}
              onClick={() => {
                setConfirmPowerAction(null);
                if (onOpenRemoveModal) {
                  onOpenRemoveModal(node);
                } else {
                  setConfirmRemove((v) => !v);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#111724] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          )}
        </div>
      </div>

      {confirmPowerAction && nodeBridgeConnected && (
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
                  Restart <span className="font-mono font-semibold">{node.name}</span>? This triggers Spigot/Paper&apos;s restart command (<span className="font-mono">restart-script</span> in <span className="font-mono">spigot.yml</span>) or exits for your host supervisor to relaunch it.
                </>
              ) : (
                <>
                  Gracefully shut down <span className="font-mono font-semibold">{node.name}</span>? Online players will be disconnected and worlds saved before exit.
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
                  ? 'Optional broadcast message (e.g. Server restarting for updates)'
                  : 'Optional broadcast message (e.g. Server shutting down for maintenance)'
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

      {confirmRemove && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>
              Remove <span className="font-mono font-semibold">{node.name}</span> ({node.host}:
              {node.port}) from CraftMatrix monitoring?
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={removing}
              onClick={() => setConfirmRemove(false)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={removing}
              onClick={handleConfirmRemove}
              className="px-3 py-1.5 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white cursor-pointer"
            >
              {removing ? 'Removing...' : 'Confirm Remove'}
            </button>
          </div>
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
          <Link2 className="w-3.5 h-3.5" />
          Overview &amp; craftmatrix-server
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('config')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'config'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-[#111724]'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          Config Files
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
          embeddedTargetId={node.id}
          logs={logs}
          nodeLogs={nodeLogs}
          backends={backends}
          status={proxyStatus}
          proxyName={proxyName}
          bridgeConnected={bridgeConnected}
          onRunCommand={onRunCommand}
          onClearLogs={onClearLogs}
          onRunNodeCommand={onRunNodeCommand}
          onClearNodeLogs={onClearNodeLogs}
          onOpenNodePairing={() => onChangeTab('bridge')}
          onLoadOlderLogs={onLoadOlderLogs}
        />
      ) : activeTab === 'config' ? (
        <ServerConfigPanel
          embedded
          node={node}
          onFetchFiles={onFetchNodeConfigFiles}
          onFetchFile={onFetchNodeConfigFile}
          onSaveFile={onSaveNodeConfigFile}
          onRestoreFile={onRestoreNodeConfigFile}
          onOpenNodeBridgeSetup={() => onChangeTab('bridge')}
          onBackToServers={onBackToServers}
        />
      ) : activeTab === 'files' ? (
        <FileManagerPanel
          baseApiPath={`/api/nodes/${encodeURIComponent(node.id)}/files`}
          authToken={authToken}
          onUnauthorized={onUnauthorized}
          connected={nodeBridgeConnected}
          serverLabel={node.name}
          pluginName="craftmatrix-server"
          onOpenPluginSetup={() => onChangeTab('bridge')}
        />
      ) : (
        <div className="space-y-6 max-w-4xl">
          {/* Server Information Summary */}
          <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Server Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Address</div>
                <div className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {node.host}:{node.port}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Reported Version</div>
                <div className="mt-1 font-mono text-slate-900 dark:text-slate-100 truncate">
                  {node.version || 'Unknown'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Server Software</div>
                <div className="mt-1 font-mono text-slate-900 dark:text-slate-100 truncate">
                  {node.nodeBridge?.serverSoftware || 'Connect craftmatrix-server'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Status / MOTD</div>
                <div className="mt-1 text-slate-900 dark:text-slate-100 truncate">
                  {node.lastError || node.motd || 'No MOTD'}
                </div>
              </div>
            </div>
          </div>

          <ServerLatencyTile
            serverId={node.id}
            serverLabel={node.name}
            lastProbeAt={node.lastCheckedAt || null}
            currentLatencyMs={node.latencyMs}
            isOffline={node.status === 'offline'}
            sqliteEnabled={sqliteEnabled}
            onFetchLatencyHistory={onFetchLatencyHistory}
          />

          <ServerMemoryTile
            serverId={node.id}
            serverLabel={node.name}
            pluginName="craftmatrix-server"
            connected={nodeBridgeConnected}
            currentMemory={node.nodeBridge?.memory ?? null}
            sqliteEnabled={sqliteEnabled}
            onFetchMemoryHistory={onFetchMemoryHistory}
          />

          <SoftwareUpgradeCard
            title="Server Software Upgrade (Official Source)"
            targetLabel={node.name}
            pluginName="craftmatrix-server"
            bridgeConnected={nodeBridgeConnected}
            onCheckUpdates={() => onCheckSoftwareUpdates(node.id)}
            onUpgrade={(payload) => onUpgradeSoftware(node.id, payload)}
            onShutdownToRestart={() =>
              onShutdownNode(node.id, 'Restarting server to apply official software upgrade')
            }
            defaultProjectLabel={node.nodeBridge?.serverSoftware || 'Server software'}
          />

          {/* craftmatrix-server Pairing & Token Panel */}
          <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    craftmatrix-server Setup · <span className="font-mono">{node.name}</span>
                  </h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Install <span className="font-mono">craftmatrix-server</span> on this Paper, Spigot, Purpur, or Folia server so it connects outbound over WireGuard or LAN for live console logs, command execution, and remote config file editing.
                </p>
              </div>

              <div className="text-right shrink-0">
                <div className="inline-flex items-center gap-2 text-xs font-medium">
                  <span
                    className={`w-2 h-2 shrink-0 ${
                      nodeBridgeConnected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span
                    className={
                      nodeBridgeConnected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {nodeBridgeConnected ? 'craftmatrix-server Connected' : 'Awaiting craftmatrix-server Connection'}
                  </span>
                </div>
                {nodeBridgeConnected && node.nodeBridge?.serverSoftware && (
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {node.nodeBridge.serverSoftware}
                  </div>
                )}
                {nodeBridgeConnected ? (
                  node.nodeBridge?.updateAvailable ? (
                    <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                      <ArrowUpCircle className="w-3 h-3 shrink-0" />
                      <span>
                        Plugin v{node.nodeBridge.pluginVersion ?? '?'} → v
                        {node.nodeBridge.latestPluginVersion} available
                      </span>
                    </div>
                  ) : node.nodeBridge?.pluginVersion ? (
                    <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>Plugin v{node.nodeBridge.pluginVersion} · Up to date</span>
                    </div>
                  ) : null
                ) : (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    Bundled plugin: v{latestNodeBridgeVersion}
                  </div>
                )}
              </div>
            </div>

            {nodeBridgeConnected && node.nodeBridge?.updateAvailable && !pluginUpdateResult && (
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-start gap-2.5 max-w-xl">
                  <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    An updated <span className="font-mono">craftmatrix-server</span> release is available (
                    <span className="font-mono tabular-nums">
                      v{node.nodeBridge.pluginVersion ?? '?'} → v{node.nodeBridge.latestPluginVersion}
                    </span>
                    ).{' '}
                    {hasPrebuiltNodeJar
                      ? `Push the verified JAR directly to plugins/ and restart ${node.name}.`
                      : `No prebuilt craftmatrix-server.jar is bundled on this server yet; download the kit below or place the built JAR in public-assets/.`}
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
                        onClick={() => void handleUpdateNodePlugin()}
                        disabled={updatingPlugin || !hasPrebuiltNodeJar}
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
                      disabled={updatingPlugin || !hasPrebuiltNodeJar}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <ArrowUpCircle className={`w-3.5 h-3.5 ${updatingPlugin ? 'animate-pulse' : ''}`} />
                      {updatingPlugin
                        ? 'Updating...'
                        : `Update to v${node.nodeBridge.latestPluginVersion}`}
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
                    void onShutdownNode(
                      node.id,
                      'Restarting server to load updated craftmatrix-server plugin'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white shrink-0 transition-colors cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  Shut Down to Restart
                </button>
              </div>
            )}

            {feedback && (
              <div
                className={`px-4 py-2.5 border text-xs ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Endpoint URL & Scoped Secret Token */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    craftmatrix-server WebSocket URL
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(effectiveBridgeUrl, 'url')}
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
                  {effectiveBridgeUrl}
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    <KeyRound className="w-3 h-3" />
                    Node Secret Token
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
                  {revealedToken ?? node.nodeBridge?.tokenMasked ?? 'Configured on server'}
                </div>
              </div>
            </div>

            {confirmRotateToken && (
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Rotating this token immediately disconnects <span className="font-mono">{node.name}</span> until you update{' '}
                    <span className="font-mono">plugins/craftmatrix-server/config.yml</span>.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmRotateToken(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={rotatingToken}
                    onClick={handleRotateToken}
                    className="px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                  >
                    {rotatingToken ? 'Rotating...' : 'Confirm Rotate'}
                  </button>
                </div>
              </div>
            )}

            {/* Downloads & Installation Steps */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={downloadingAsset !== null}
                onClick={() =>
                  handleDownload('bundle', `craftmatrix-server-${node.id}.zip`)
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingAsset === 'bundle'
                  ? 'Packaging...'
                  : 'Download craftmatrix-server Kit (.zip)'}
              </button>

              <button
                type="button"
                disabled={downloadingAsset !== null}
                onClick={() => handleDownload('config', `config-${node.id}.yml`)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                {downloadingAsset === 'config' ? 'Downloading...' : 'Download config.yml'}
              </button>

              {hasPrebuiltNodeJar && (
                <button
                  type="button"
                  disabled={downloadingAsset !== null}
                  onClick={() => handleDownload('jar', 'craftmatrix-server.jar')}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingAsset === 'jar' ? 'Downloading...' : 'Download Plugin JAR'}
                </button>
              )}
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
              <p className="font-medium text-slate-800 dark:text-slate-200">
                Quick setup on {node.name}:
              </p>
              <p>
                1. Extract the downloaded kit and run <span className="font-mono">mvn clean package</span> (Java 17+) to build{' '}
                <span className="font-mono">target/craftmatrix-server.jar</span> (or copy the prebuilt JAR if included).
              </p>
              <p>
                2. Place the JAR in <span className="font-mono">plugins/</span> and copy the pre-filled{' '}
                <span className="font-mono">config.yml</span> to{' '}
                <span className="font-mono">plugins/craftmatrix-server/config.yml</span>. Ensure the URL uses your CraftMatrix WireGuard or LAN address.
              </p>
              <p>
                3. Restart {node.name}. Live console logs, remote command execution, and config file editing (<span className="font-mono">server.properties</span>,{' '}
                <span className="font-mono">bukkit.yml</span>, <span className="font-mono">spigot.yml</span>, Paper configs) will activate immediately.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
