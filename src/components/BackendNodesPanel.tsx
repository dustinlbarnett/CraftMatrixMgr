import { useEffect, useState } from 'react';
import {
  Archive,
  ArrowUpCircle,
  CheckCircle2,
  ChevronRight,
  Compass,
  FileCode2,
  Link2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  ArchivedVolume,
  BackendServer,
  BootstrapCorePayload,
  BridgeStatus,
  ConsoleLogEntry,
  ContainerHost,
  ContainerLifecycleState,
  ContainerRuntimeStatus,
  CoreStackInfo,
  LatencyHistoryQueryResponse,
  LatencyPoint,
  LogHistoryQueryResponse,
  MemoryHistoryQueryResponse,
  OfficialSoftwareProject,
  PluginSelfUpdateResult,
  ProvisionProgressEvent,
  ProxyConfig,
  ProxyMetrics,
  ProxyStatus,
  ServerConfigFilesResponse,
  ServerConfigSaveResult,
  ServerConfigState,
  SoftwareUpgradeResult,
  SoftwareUpgradeStatus,
  VelocityTomlSaveResult,
  VelocityTomlState,
} from '../types/velocity';
import {
  VelocityServerDetailPanel,
  type VelocityDetailTab,
} from './VelocityServerDetailPanel';
import {
  MinecraftServerDetailPanel,
  type MinecraftDetailTab,
} from './MinecraftServerDetailPanel';
import { CoreBootstrapBanner } from './CoreBootstrapBanner';
import { TruncatedText } from './TruncatedText';

interface BackendNodesPanelProps {
  authToken: string | null;
  onUnauthorized: () => void;
  runtime?: ContainerRuntimeStatus;
  hosts?: ContainerHost[];
  coreStack?: CoreStackInfo;
  archivedVolumes?: ArchivedVolume[];
  provisionLogs: ProvisionProgressEvent[];
  onRefreshRuntime: () => Promise<unknown>;
  onBootstrapCore: (payload: BootstrapCorePayload) => Promise<unknown>;
  onOpenCreateServer: () => void;
  onOpenCreateFromVolume: (volume: ArchivedVolume) => void;
  onOpenRemoveServer: (node: BackendServer) => void;
  onControlProxyContainer: (action: 'start' | 'stop' | 'restart') => Promise<unknown>;
  onControlServerContainer: (id: string, action: 'start' | 'stop' | 'restart') => Promise<unknown>;
  onDeleteArchivedVolume: (volumeName: string) => Promise<unknown>;
  onOpenPortals: () => void;
  onOpenHosts?: () => void;
  proxyConfigured: boolean;
  proxyConfig: ProxyConfig;
  proxyStatus: ProxyStatus;
  proxyMetrics: ProxyMetrics;
  proxyUptimeSeconds: number;
  proxyLastProbeAt: number | null;
  proxyLastProbeError: string | null;
  proxyLatencyHistory: LatencyPoint[];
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
  backends: BackendServer[];
  nodeBridgeUrl: string;
  hasPrebuiltNodeJar: boolean;
  latestNodeBridgeVersion: string;
  velocityDetailTab: VelocityDetailTab | null;
  selectedNodeView: { nodeId: string; tab: MinecraftDetailTab } | null;
  onSetVelocityDetailTab: (tab: VelocityDetailTab | null) => void;
  onSetSelectedNodeView: (view: { nodeId: string; tab: MinecraftDetailTab } | null) => void;
  onUpdateProxyConfig: (patch: Partial<ProxyConfig>) => Promise<unknown>;
  onRemoveProxy: () => Promise<unknown>;
  onProbeProxy: () => Promise<unknown>;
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
  onFetchNodeConfigFiles: (nodeId: string) => Promise<ServerConfigFilesResponse>;
  onFetchNodeConfigFile: (nodeId: string, file: string) => Promise<ServerConfigState>;
  onSaveNodeConfigFile: (
    nodeId: string,
    file: string,
    content: string
  ) => Promise<ServerConfigSaveResult>;
  onRestoreNodeConfigFile: (nodeId: string, file: string) => Promise<ServerConfigSaveResult>;
  onPingNode: (id: string) => Promise<unknown>;
  onRemoveNode: (id: string) => Promise<unknown>;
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
  logs: ConsoleLogEntry[];
  nodeLogs: Record<string, ConsoleLogEntry[]>;
  onRunCommand: (command: string) => Promise<unknown>;
  onClearLogs: () => Promise<unknown>;
  onRunNodeCommand: (nodeId: string, command: string) => Promise<unknown>;
  onClearNodeLogs: (nodeId: string) => Promise<unknown>;
  onLoadOlderLogs?: (targetId: string, beforeTs?: number) => Promise<LogHistoryQueryResponse>;
  onShutdownNode: (nodeId: string, reason?: string) => Promise<unknown>;
  onRestartNode: (nodeId: string, reason?: string) => Promise<unknown>;
  onCheckProxySoftwareUpdates: () => Promise<SoftwareUpgradeStatus>;
  onUpgradeProxySoftware: (payload: {
    version: string;
    build?: number;
    targetJar: string;
  }) => Promise<SoftwareUpgradeResult>;
  onCheckNodeSoftwareUpdates: (
    nodeId: string,
    project?: Exclude<OfficialSoftwareProject, 'velocity'>
  ) => Promise<SoftwareUpgradeStatus>;
  onUpgradeNodeSoftware: (
    nodeId: string,
    payload: {
      project?: Exclude<OfficialSoftwareProject, 'velocity'>;
      version: string;
      build?: number;
      targetJar: string;
    }
  ) => Promise<SoftwareUpgradeResult>;
  onUpdateBridgePlugin: () => Promise<PluginSelfUpdateResult>;
  onUpdateNodeBridgePlugin: (nodeId: string) => Promise<PluginSelfUpdateResult>;
}

function containerStateColor(state?: ContainerLifecycleState): string {
  switch (state) {
    case 'running':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'starting':
    case 'stopping':
      return 'text-amber-600 dark:text-amber-400';
    case 'error':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function BackendNodesPanel({
  authToken,
  onUnauthorized,
  runtime,
  hosts = [],
  coreStack,
  archivedVolumes = [],
  provisionLogs,
  onRefreshRuntime,
  onBootstrapCore,
  onOpenCreateServer,
  onOpenCreateFromVolume,
  onOpenRemoveServer,
  onControlProxyContainer,
  onControlServerContainer,
  onDeleteArchivedVolume,
  onOpenPortals,
  onOpenHosts,
  proxyConfigured,
  proxyConfig,
  proxyStatus,
  proxyMetrics,
  proxyUptimeSeconds,
  proxyLastProbeAt,
  proxyLastProbeError,
  proxyLatencyHistory,
  sqliteEnabled,
  onFetchLatencyHistory,
  onFetchMemoryHistory,
  bridge,
  backends,
  nodeBridgeUrl,
  hasPrebuiltNodeJar,
  latestNodeBridgeVersion,
  velocityDetailTab,
  selectedNodeView,
  onSetVelocityDetailTab,
  onSetSelectedNodeView,
  onUpdateProxyConfig,
  onRemoveProxy,
  onProbeProxy,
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
  onFetchNodeConfigFiles,
  onFetchNodeConfigFile,
  onSaveNodeConfigFile,
  onRestoreNodeConfigFile,
  onPingNode,
  onRemoveNode,
  onRevealNodeToken,
  onRotateNodeToken,
  onDownloadNodeBridgeAsset,
  logs,
  nodeLogs,
  onRunCommand,
  onClearLogs,
  onRunNodeCommand,
  onClearNodeLogs,
  onLoadOlderLogs,
  onShutdownNode,
  onRestartNode,
  onCheckProxySoftwareUpdates,
  onUpgradeProxySoftware,
  onCheckNodeSoftwareUpdates,
  onUpgradeNodeSoftware,
  onUpdateBridgePlugin,
  onUpdateNodeBridgePlugin,
}: BackendNodesPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [containerBusyKey, setContainerBusyKey] = useState<string | null>(null);
  const [probingProxy, setProbingProxy] = useState(false);
  const [confirmDeleteVol, setConfirmDeleteVol] = useState<string | null>(null);
  const [deletingVol, setDeletingVol] = useState<string | null>(null);

  const anyHostAvailable = hosts.length > 0 ? hosts.some((h) => h.status.available) : Boolean(runtime?.available);
  const canCreateServers = Boolean(anyHostAvailable && coreStack?.initialized);

  useEffect(() => {
    if (selectedNodeView && !backends.some((b) => b.id === selectedNodeView.nodeId)) {
      onSetSelectedNodeView(null);
    }
  }, [backends, onSetSelectedNodeView, selectedNodeView]);

  useEffect(() => {
    if (!proxyConfigured && velocityDetailTab !== null) {
      onSetVelocityDetailTab(null);
    }
  }, [onSetVelocityDetailTab, proxyConfigured, velocityDetailTab]);

  const selectedNode = selectedNodeView
    ? backends.find((b) => b.id === selectedNodeView.nodeId) ?? null
    : null;

  if (velocityDetailTab !== null && proxyConfigured) {
    return (
      <VelocityServerDetailPanel
        activeTab={velocityDetailTab}
        onChangeTab={(tab) => onSetVelocityDetailTab(tab)}
        onBackToServers={() => onSetVelocityDetailTab(null)}
        authToken={authToken}
        onUnauthorized={onUnauthorized}
        config={proxyConfig}
        status={proxyStatus}
        metrics={proxyMetrics}
        uptimeSeconds={proxyUptimeSeconds}
        lastProbeAt={proxyLastProbeAt}
        lastProbeError={proxyLastProbeError}
        latencyHistory={proxyLatencyHistory}
        sqliteEnabled={sqliteEnabled}
        onFetchLatencyHistory={onFetchLatencyHistory}
        onFetchMemoryHistory={onFetchMemoryHistory}
        bridge={bridge}
        onUpdateConfig={onUpdateProxyConfig}
        onRemoveProxy={onRemoveProxy}
        containerState={coreStack?.initialized ? coreStack.proxyContainerState : undefined}
        onControlContainer={coreStack?.initialized ? onControlProxyContainer : undefined}
        onProbeNow={onProbeProxy}
        onSetMonitoringPaused={onSetMonitoringPaused}
        onReloadProxy={onReloadProxy}
        onShutdownProxy={onShutdownProxy}
        onRestartProxy={onRestartProxy}
        onRevealBridgeToken={onRevealBridgeToken}
        onRotateBridgeToken={onRotateBridgeToken}
        onDownloadBridgeAsset={onDownloadBridgeAsset}
        onFetchToml={onFetchToml}
        onSaveToml={onSaveToml}
        onRestoreToml={onRestoreToml}
        logs={logs}
        nodeLogs={nodeLogs}
        backends={backends}
        onRunCommand={onRunCommand}
        onClearLogs={onClearLogs}
        onRunNodeCommand={onRunNodeCommand}
        onClearNodeLogs={onClearNodeLogs}
        onLoadOlderLogs={onLoadOlderLogs}
        onCheckSoftwareUpdates={onCheckProxySoftwareUpdates}
        onUpgradeSoftware={onUpgradeProxySoftware}
        onUpdateBridgePlugin={onUpdateBridgePlugin}
      />
    );
  }

  if (selectedNode && selectedNodeView) {
    return (
      <MinecraftServerDetailPanel
        node={selectedNode}
        activeTab={selectedNodeView.tab}
        onChangeTab={(tab) => onSetSelectedNodeView({ nodeId: selectedNode.id, tab })}
        onBackToServers={() => onSetSelectedNodeView(null)}
        authToken={authToken}
        onUnauthorized={onUnauthorized}
        nodeBridgeUrl={nodeBridgeUrl}
        hasPrebuiltNodeJar={hasPrebuiltNodeJar}
        latestNodeBridgeVersion={latestNodeBridgeVersion}
        sqliteEnabled={sqliteEnabled}
        onFetchLatencyHistory={onFetchLatencyHistory}
        onFetchMemoryHistory={onFetchMemoryHistory}
        onPingNode={onPingNode}
        onRemoveNode={onRemoveNode}
        onControlContainer={onControlServerContainer}
        onOpenRemoveModal={onOpenRemoveServer}
        onOpenPortals={onOpenPortals}
        onRevealNodeToken={onRevealNodeToken}
        onRotateNodeToken={onRotateNodeToken}
        onDownloadNodeBridgeAsset={onDownloadNodeBridgeAsset}
        onFetchNodeConfigFiles={onFetchNodeConfigFiles}
        onFetchNodeConfigFile={onFetchNodeConfigFile}
        onSaveNodeConfigFile={onSaveNodeConfigFile}
        onRestoreNodeConfigFile={onRestoreNodeConfigFile}
        logs={logs}
        nodeLogs={nodeLogs}
        backends={backends}
        proxyStatus={proxyStatus}
        proxyName={proxyConfig.name}
        bridgeConnected={bridge.connected}
        onRunCommand={onRunCommand}
        onClearLogs={onClearLogs}
        onRunNodeCommand={onRunNodeCommand}
        onClearNodeLogs={onClearNodeLogs}
        onLoadOlderLogs={onLoadOlderLogs}
        onShutdownNode={onShutdownNode}
        onRestartNode={onRestartNode}
        onCheckSoftwareUpdates={onCheckNodeSoftwareUpdates}
        onUpgradeSoftware={onUpgradeNodeSoftware}
        onUpdateNodeBridgePlugin={onUpdateNodeBridgePlugin}
      />
    );
  }

  const handlePingProxy = async () => {
    setProbingProxy(true);
    try {
      await onProbeProxy();
    } finally {
      setProbingProxy(false);
    }
  };

  const handlePing = async (id: string) => {
    setBusyId(id);
    try {
      await onPingNode(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleProxyAction = async (action: 'start' | 'stop' | 'restart') => {
    setContainerBusyKey(`proxy:${action}`);
    try {
      await onControlProxyContainer(action);
    } finally {
      setContainerBusyKey(null);
    }
  };

  const handleServerAction = async (id: string, action: 'start' | 'stop' | 'restart') => {
    setContainerBusyKey(`${id}:${action}`);
    try {
      await onControlServerContainer(id, action);
    } finally {
      setContainerBusyKey(null);
    }
  };

  const handleDeleteVolume = async (volumeName: string) => {
    setDeletingVol(volumeName);
    try {
      await onDeleteArchivedVolume(volumeName);
      setConfirmDeleteVol(null);
    } finally {
      setDeletingVol(null);
    }
  };

  const proxyStatusDisplay = {
    online: { label: 'Online', className: 'text-emerald-600 dark:text-emerald-400' },
    pending: { label: 'Checking', className: 'text-amber-600 dark:text-amber-400' },
    paused: { label: 'Paused', className: 'text-slate-500 dark:text-slate-400' },
    unreachable: { label: 'Offline', className: 'text-rose-600 dark:text-rose-400' },
  }[proxyStatus];

  const lobbyNodes = backends.filter((b) => b.role === 'lobby');
  const gameNodes = backends.filter((b) => b.role !== 'lobby');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Servers</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manage the required Velocity proxy, Paper lobby, and containerized Minecraft servers on{' '}
            <span className="font-mono text-xs">{runtime?.networkName || 'craftmatrix-net'}</span>.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenHosts && (
            <button
              type="button"
              onClick={onOpenHosts}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Hosts
            </button>
          )}
          <button
            type="button"
            disabled={!canCreateServers}
            onClick={onOpenCreateServer}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create Server
          </button>
        </div>
      </div>

      <CoreBootstrapBanner
        runtime={runtime}
        hosts={hosts}
        coreStack={coreStack}
        provisionLogs={provisionLogs}
        onRefreshRuntime={onRefreshRuntime}
        onBootstrapCore={onBootstrapCore}
        onOpenHosts={onOpenHosts}
      />

      {/* Core Infrastructure (Protected) */}
      {(proxyConfigured || lobbyNodes.length > 0) && (
        <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Core Infrastructure
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                · Required &amp; protected from removal
              </span>
            </div>
            {coreStack?.initialized && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Public :{coreStack.publicPort} · Backends internal-only
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium w-[240px] min-w-[240px] max-w-[240px]">
                    Service
                  </th>
                  <th className="py-3 px-3 font-medium">Container</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-3 font-medium">Bridge</th>
                  <th className="py-3 px-3 font-medium text-right">Players</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                {proxyConfigured && (
                  <tr className="bg-emerald-50/20 dark:bg-emerald-950/10 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors">
                    <td className="py-3.5 px-5 w-[240px] min-w-[240px] max-w-[240px]">
                      <button
                        type="button"
                        onClick={() => onSetVelocityDetailTab('console')}
                        className="group w-full text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-300">
                          <span className="truncate group-hover:underline underline-offset-4">
                            {proxyConfig.name}
                          </span>
                          <ChevronRight className="w-3.5 h-3.5 opacity-55 shrink-0" />
                        </div>
                        <TruncatedText
                          text={coreStack?.proxyImage || proxyConfig.version || 'Velocity Proxy'}
                          className="text-xs font-mono text-slate-500"
                        />
                      </button>
                    </td>
                    <td className="py-3.5 px-3 text-xs font-mono whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">
                        {coreStack?.proxyContainerName || `${proxyConfig.host}:${proxyConfig.port}`}
                      </div>
                      {coreStack?.initialized && (
                        <div className={`text-[11px] ${containerStateColor(coreStack.proxyContainerState)}`}>
                          {coreStack.proxyContainerState} · :{coreStack.publicPort} ·{' '}
                          {coreStack.hostName || 'Local Host'}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3">
                      <span className={`text-xs font-medium ${proxyStatusDisplay.className}`}>
                        {proxyStatusDisplay.label}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                      {bridge.connected && bridge.updateAvailable ? (
                        <button
                          type="button"
                          onClick={() => onSetVelocityDetailTab('bridge')}
                          className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400 hover:underline font-mono tabular-nums cursor-pointer"
                        >
                          <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                          v{bridge.pluginVersion ?? '?'} → v{bridge.latestPluginVersion}
                        </button>
                      ) : bridge.connected ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 font-mono">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          v{bridge.pluginVersion ?? 'ok'}
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400">Not connected</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {proxyMetrics.onlinePlayers} / {proxyMetrics.maxPlayers}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {coreStack?.initialized &&
                          (coreStack.proxyContainerState !== 'running' ? (
                            <button
                              type="button"
                              disabled={containerBusyKey !== null}
                              onClick={() => void handleProxyAction('start')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Start
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={containerBusyKey !== null}
                                onClick={() => void handleProxyAction('restart')}
                                title="Restart Velocity container"
                                className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw
                                  className={`w-3.5 h-3.5 ${
                                    containerBusyKey === 'proxy:restart' ? 'animate-spin' : ''
                                  }`}
                                />
                              </button>
                              <button
                                type="button"
                                disabled={containerBusyKey !== null}
                                onClick={() => void handleProxyAction('stop')}
                                title="Stop Velocity container"
                                className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                              >
                                <Square className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ))}
                        <button
                          type="button"
                          onClick={() => onSetVelocityDetailTab('toml')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          velocity.toml
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetVelocityDetailTab('bridge')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Sliders className="w-3.5 h-3.5" />
                          Bridge
                        </button>
                        <button
                          type="button"
                          onClick={handlePingProxy}
                          disabled={probingProxy}
                          className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          title="Ping proxy"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${probingProxy ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )}

                {lobbyNodes.map((node) => {
                  const nodeBridgeConnected = Boolean(node.nodeBridge?.connected);
                  return (
                    <tr
                      key={node.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors"
                    >
                      <td className="py-3.5 px-5 w-[240px] min-w-[240px] max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => onSetSelectedNodeView({ nodeId: node.id, tab: 'console' })}
                          className="group w-full text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          <div className="flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-300">
                            <span className="truncate group-hover:underline underline-offset-4">
                              {node.name}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 opacity-55 shrink-0" />
                          </div>
                          <div className="text-xs text-slate-500">
                            Default Lobby · {node.container?.serverType || 'PAPER'} {node.container?.version || ''}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 text-xs font-mono whitespace-nowrap">
                        <div className="text-slate-800 dark:text-slate-200">
                          {node.container?.containerName || `${node.host}:${node.port}`}
                        </div>
                        {node.container && (
                          <div className={`text-[11px] ${containerStateColor(node.container.state)}`}>
                            {node.container.state} · {node.container.memoryMb} MB · internal
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`text-xs font-medium ${
                            node.status === 'online'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : node.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {node.status === 'online'
                            ? 'Online'
                            : node.status === 'degraded'
                            ? 'Degraded'
                            : 'Offline'}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        {nodeBridgeConnected ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 font-mono">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Connected
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">Not connected</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {node.onlinePlayers} / {node.maxPlayers}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {node.container &&
                            (node.container.state !== 'running' ? (
                              <button
                                type="button"
                                disabled={containerBusyKey !== null}
                                onClick={() => void handleServerAction(node.id, 'start')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5" />
                                Start
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={containerBusyKey !== null}
                                  onClick={() => void handleServerAction(node.id, 'restart')}
                                  title="Restart lobby container"
                                  className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw
                                    className={`w-3.5 h-3.5 ${
                                      containerBusyKey === `${node.id}:restart` ? 'animate-spin' : ''
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  disabled={containerBusyKey !== null}
                                  onClick={() => void handleServerAction(node.id, 'stop')}
                                  title="Stop lobby container"
                                  className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  <Square className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ))}
                          <button
                            type="button"
                            onClick={onOpenPortals}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Compass className="w-3.5 h-3.5" />
                            Portals
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetSelectedNodeView({ nodeId: node.id, tab: 'config' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                            Config
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePing(node.id)}
                            disabled={busyId === node.id}
                            title="Ping lobby"
                            className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${busyId === node.id ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Managed Game Servers */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Minecraft Game Servers
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              · {gameNodes.length}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Automatically registered with Velocity &amp; Lobby Portal Registry
          </span>
        </div>

        {gameNodes.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No game servers created yet
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              Create containerized Paper, Purpur, Fabric, Forge, NeoForge, or Vanilla servers directly from the GUI. They attach to <span className="font-mono">craftmatrix-net</span> and appear automatically inside Velocity and the Portal API.
            </p>
            <button
              type="button"
              disabled={!canCreateServers}
              onClick={onOpenCreateServer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First Server
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium w-[240px] min-w-[240px] max-w-[240px]">
                    Server
                  </th>
                  <th className="py-3 px-3 font-medium">Container</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-3 font-medium">Velocity Sync</th>
                  <th className="py-3 px-3 font-medium text-right">Players</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                {gameNodes.map((node) => {
                  const nodeBridgeConnected = Boolean(node.nodeBridge?.connected);
                  return (
                    <tr
                      key={node.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors"
                    >
                      <td className="py-3.5 px-5 w-[240px] min-w-[240px] max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => onSetSelectedNodeView({ nodeId: node.id, tab: 'console' })}
                          className="group w-full text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          <div className="flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-300">
                            <span className="truncate group-hover:underline underline-offset-4">
                              {node.name}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 opacity-55 shrink-0" />
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {node.container
                              ? `${node.container.serverType} ${node.container.version}`
                              : node.version || 'Minecraft Server'}
                            {node.portal?.enabled ? ` · Portal: ${node.portal.category}` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 text-xs font-mono whitespace-nowrap">
                        <div className="text-slate-800 dark:text-slate-200">
                          {node.container?.containerName || `${node.host}:${node.port}`}
                        </div>
                        {node.container && (
                          <div className={`text-[11px] ${containerStateColor(node.container.state)}`}>
                            {node.container.state} · {node.container.memoryMb} MB ·{' '}
                            {node.container.hostName || 'Local Host'}
                            {node.container.hostPort ? ` :${node.container.hostPort}` : ' (internal)'}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`text-xs font-medium ${
                            node.status === 'online'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : node.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {node.status === 'online'
                            ? 'Online'
                            : node.status === 'degraded'
                            ? 'Degraded'
                            : 'Offline'}
                        </span>
                        {node.status !== 'offline' && (
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {node.latencyMs.toFixed(1)} ms
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        <div className="text-slate-700 dark:text-slate-300">
                          {node.container?.velocityRegistered
                            ? 'Registered'
                            : 'Pending Bridge'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {nodeBridgeConnected ? 'Node bridge online' : 'Node bridge awaiting'}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {node.onlinePlayers} / {node.maxPlayers}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {node.container &&
                            (node.container.state !== 'running' ? (
                              <button
                                type="button"
                                disabled={containerBusyKey !== null}
                                onClick={() => void handleServerAction(node.id, 'start')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5" />
                                Start
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={containerBusyKey !== null}
                                  onClick={() => void handleServerAction(node.id, 'restart')}
                                  title="Restart container"
                                  className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw
                                    className={`w-3.5 h-3.5 ${
                                      containerBusyKey === `${node.id}:restart` ? 'animate-spin' : ''
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  disabled={containerBusyKey !== null}
                                  onClick={() => void handleServerAction(node.id, 'stop')}
                                  title="Stop container"
                                  className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  <Square className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ))}
                          <button
                            type="button"
                            onClick={() => onSetSelectedNodeView({ nodeId: node.id, tab: 'config' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                            Config
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetSelectedNodeView({ nodeId: node.id, tab: 'bridge' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            Bridge
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePing(node.id)}
                            disabled={busyId === node.id}
                            title="Ping server"
                            className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${busyId === node.id ? 'animate-spin' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenRemoveServer(node)}
                            aria-label={`Remove ${node.name}`}
                            title="Remove server"
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Archived World Volumes */}
      {archivedVolumes.length > 0 && (
        <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Archive className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Archived World Volumes
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                · {archivedVolumes.length}
              </span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Retained when servers are removed — restore anytime
            </span>
          </div>

          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
            {archivedVolumes.map((vol) => {
              const isConfirming = confirmDeleteVol === vol.volumeName;
              const isDeleting = deletingVol === vol.volumeName;
              return (
                <div
                  key={vol.volumeName}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <span>{vol.displayName}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-xs text-slate-500">{vol.volumeName}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {vol.serverType} {vol.version} · {vol.hostName || 'Local Host'} · Archived{' '}
                      {new Date(vol.archivedAt).toLocaleDateString()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isConfirming ? (
                      <>
                        <span className="text-xs text-rose-700 dark:text-rose-300">
                          Delete permanently?
                        </span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteVol(null)}
                          className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteVolume(vol.volumeName)}
                          className="px-2.5 py-1.5 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white cursor-pointer"
                        >
                          {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={!canCreateServers}
                          onClick={() => onOpenCreateFromVolume(vol)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore Server
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteVol(vol.volumeName)}
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          title="Delete archived volume permanently"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
