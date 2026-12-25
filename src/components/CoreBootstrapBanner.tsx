import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  HardDrive,
  Layers,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type {
  BootstrapCorePayload,
  ContainerHost,
  ContainerRuntimeStatus,
  CoreStackInfo,
  ProvisionProgressEvent,
} from '../types/velocity';

interface CoreBootstrapBannerProps {
  runtime?: ContainerRuntimeStatus;
  hosts?: ContainerHost[];
  coreStack?: CoreStackInfo;
  provisionLogs: ProvisionProgressEvent[];
  onRefreshRuntime: () => Promise<unknown>;
  onBootstrapCore: (payload: BootstrapCorePayload) => Promise<unknown>;
  onOpenHosts?: () => void;
}

const DOCKER_COMPOSE_SNIPPET = `services:
  craftmatrix:
    image: ghcr.io/dustinlbarnett/craftmatrix:latest
    ports:
      - "3000:3000"
    environment:
      - CRAFTMATRIX_NETWORK=craftmatrix-net
      - CRAFTMATRIX_INTERNAL_URL=http://craftmatrix:3000
    volumes:
      - craftmatrix_data:/app/data
      - /var/run/docker.sock:/var/run/docker.sock
    networks:
      - craftmatrix-net

networks:
  craftmatrix-net:
    name: craftmatrix-net`;

const PODMAN_COMPOSE_SNIPPET = `volumes:
  - craftmatrix_data:/app/data
  - /run/podman/podman.sock:/var/run/docker.sock:ro,Z`;

export function CoreBootstrapBanner({
  runtime,
  hosts = [],
  coreStack,
  provisionLogs,
  onRefreshRuntime,
  onBootstrapCore,
  onOpenHosts,
}: CoreBootstrapBannerProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showLocalSnippet, setShowLocalSnippet] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'docker' | 'podman' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedHostId, setSelectedHostId] = useState<string>(coreStack?.hostId || 'local');
  const [publicPort, setPublicPort] = useState(String(coreStack?.publicPort || 25565));
  const [proxyMemoryMb, setProxyMemoryMb] = useState(String(coreStack?.proxyMemoryMb || 1024));
  const [lobbyVersion, setLobbyVersion] = useState('LATEST');
  const [lobbyMemoryMb, setLobbyMemoryMb] = useState('2048');
  const [lobbyMaxPlayers, setLobbyMaxPlayers] = useState('100');
  const [proxyImage, setProxyImage] = useState(coreStack?.proxyImage || 'itzg/mc-proxy:latest');
  const [serverImage, setServerImage] = useState(coreStack?.serverImage || 'itzg/minecraft-server:latest');
  const [motd, setMotd] = useState('CraftMatrix Minecraft Network');

  useEffect(() => {
    if (hosts.length === 0) return;
    const currentValid = hosts.some((h) => h.id === selectedHostId && h.status.available);
    if (!currentValid) {
      const firstOnline = hosts.find((h) => h.status.available);
      if (firstOnline) {
        setSelectedHostId(firstOnline.id);
      }
    }
  }, [hosts, selectedHostId]);

  const anyHostAvailable =
    hosts.length > 0 ? hosts.some((h) => h.status.available) : Boolean(runtime?.available);
  const initialized = Boolean(coreStack?.initialized);

  if (anyHostAvailable && initialized) {
    return null;
  }

  const selectedHost = hosts.find((h) => h.id === selectedHostId);
  const selectedRuntime = selectedHost?.status ?? runtime;
  const selectedIsRemote = Boolean(selectedHost && !selectedHost.isLocal);
  const missingCallbackUrl = selectedIsRemote && !selectedHost?.craftmatrixUrl?.trim();
  const canProvision = Boolean(selectedRuntime?.available) && !bootstrapping;

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await onRefreshRuntime();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check container hosts');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopy = async (kind: 'docker' | 'podman', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey((prev) => (prev === kind ? null : prev)), 2000);
    } catch {
      setError('Clipboard unavailable — copy the snippet manually.');
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedPort = Number(publicPort);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError('Public Velocity port must be between 1 and 65535.');
      return;
    }
    setBootstrapping(true);
    try {
      await onBootstrapCore({
        hostId: selectedHost?.id || selectedHostId || 'local',
        publicPort: parsedPort,
        proxyMemoryMb: Number(proxyMemoryMb) || 1024,
        lobbyMemoryMb: Number(lobbyMemoryMb) || 2048,
        lobbyMaxPlayers: Number(lobbyMaxPlayers) || 100,
        lobbyVersion: lobbyVersion.trim() || 'LATEST',
        proxyImage: proxyImage.trim() || 'itzg/mc-proxy:latest',
        serverImage: serverImage.trim() || 'itzg/minecraft-server:latest',
        motd: motd.trim() || 'CraftMatrix Minecraft Network',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to provision core stack');
    } finally {
      setBootstrapping(false);
    }
  };

  if (!anyHostAvailable) {
    return (
      <section className="bg-white dark:bg-[#111724] border border-amber-300/80 dark:border-amber-700/60 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Connect a Container Host to Provision Velocity &amp; Lobby</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              CraftMatrix does not require a local Docker socket when running on a separate host. Register the remote Docker or Podman host that will run{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">cm-velocity</span> and{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">cm-lobby</span>{' '}
              (with a callback URL back to this app), or mount a local socket.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenHosts && (
              <button
                type="button"
                onClick={onOpenHosts}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <HardDrive className="w-3.5 h-3.5" />
                Add Remote Host
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowLocalSnippet((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showLocalSnippet ? 'Hide Local Socket Guide' : 'Local Socket Guide'}
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Checking...' : 'Recheck Hosts'}
            </button>
          </div>
        </div>

        {error && (
          <div className="text-xs text-rose-700 dark:text-rose-300">{error}</div>
        )}

        {showLocalSnippet && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium">Docker Compose Mount</span>
                <button
                  type="button"
                  onClick={() => handleCopy('docker', DOCKER_COMPOSE_SNIPPET)}
                  className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {copiedKey === 'docker' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'docker' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {DOCKER_COMPOSE_SNIPPET}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium">Podman Socket Override</span>
                <button
                  type="button"
                  onClick={() => handleCopy('podman', PODMAN_COMPOSE_SNIPPET)}
                  className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {copiedKey === 'podman' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'podman' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {PODMAN_COMPOSE_SNIPPET}
              </pre>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                For rootless Podman, enable <span className="font-mono">systemctl --user enable --now podman.socket</span> and mount <span className="font-mono">$XDG_RUNTIME_DIR/podman/podman.sock</span>.
              </p>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="bg-white dark:bg-[#111724] border border-emerald-300/70 dark:border-emerald-800/70 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Initialize Required Velocity Proxy &amp; Paper Lobby</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Target host:{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {selectedHost?.name || 'Local Host'}
            </span>{' '}
            (<span className="font-mono">{selectedRuntime?.engine}</span>
            {selectedRuntime?.version ? ` ${selectedRuntime.version}` : ''}) · Network{' '}
            <span className="font-mono text-slate-800 dark:text-slate-200">
              {selectedRuntime?.networkName || selectedHost?.networkName || 'craftmatrix-net'}
            </span>
            . Creates <span className="font-mono">cm-velocity</span> (<span className="font-mono">itzg/mc-proxy</span>) and <span className="font-mono">cm-lobby</span> (<span className="font-mono">itzg/minecraft-server</span>) with a shared modern forwarding secret.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenHosts && (
            <button
              type="button"
              onClick={onOpenHosts}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              Manage Hosts
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            {showConfig ? 'Hide Options' : 'Customize'}
          </button>
          <button
            type="button"
            disabled={!canProvision}
            onClick={handleBootstrap}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {bootstrapping ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Server className="w-3.5 h-3.5" />
            )}
            {bootstrapping ? 'Provisioning...' : 'Provision Velocity & Lobby'}
          </button>
        </div>
      </div>

      {hosts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Velocity &amp; Lobby Host
            </label>
            <select
              value={selectedHostId}
              onChange={(e) => setSelectedHostId(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.isLocal ? 'Local' : 'Remote'} ·{' '}
                  {h.status.available ? 'Online' : 'Offline'})
                </option>
              ))}
            </select>
          </div>
          {selectedIsRemote && selectedHost && (
            <div className="sm:col-span-1 lg:col-span-2 flex items-end text-xs text-slate-600 dark:text-slate-400 pb-1">
              {missingCallbackUrl ? (
                <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Set a CraftMatrix Callback URL on &ldquo;{selectedHost.name}&rdquo; under Hosts (or <span className="font-mono">CRAFTMATRIX_INTERNAL_URL</span>) so Velocity and Lobby can connect back.
                </span>
              ) : (
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Proxy endpoint: {selectedHost.advertiseHost}:{publicPort || 25565} · Callback: {selectedHost.craftmatrixUrl}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="px-3 py-2 text-xs bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {showConfig && (
        <form onSubmit={handleBootstrap} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Public Velocity Port
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              value={publicPort}
              onChange={(e) => setPublicPort(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Proxy Memory (MB)
            </label>
            <input
              type="number"
              min={256}
              max={32768}
              step={256}
              value={proxyMemoryMb}
              onChange={(e) => setProxyMemoryMb(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Lobby Version
            </label>
            <input
              type="text"
              value={lobbyVersion}
              onChange={(e) => setLobbyVersion(e.target.value)}
              placeholder="LATEST"
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Lobby Memory (MB)
            </label>
            <input
              type="number"
              min={512}
              max={65536}
              step={256}
              value={lobbyMemoryMb}
              onChange={(e) => setLobbyMemoryMb(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Network MOTD
            </label>
            <input
              type="text"
              value={motd}
              onChange={(e) => setMotd(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Lobby Max Players
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={lobbyMaxPlayers}
              onChange={(e) => setLobbyMaxPlayers(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Proxy Image
            </label>
            <input
              type="text"
              value={proxyImage}
              onChange={(e) => setProxyImage(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Minecraft Server Image
            </label>
            <input
              type="text"
              value={serverImage}
              onChange={(e) => setServerImage(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </form>
      )}

      {provisionLogs.length > 0 && (
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
          {provisionLogs.slice(-6).map((log, i) => (
            <div
              key={`${log.operationId}-${log.step}-${i}`}
              className="flex items-center gap-2 text-xs font-mono text-slate-700 dark:text-slate-300"
            >
              {log.status === 'done' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              ) : log.status === 'error' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
              )}
              <span className="truncate">{log.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          Lobby stays internal-only on the Velocity host
        </span>
        <span>·</span>
        <span>Automatic Velocity modern forwarding secret</span>
        <span>·</span>
        <span>Pre-configured Portal Registry API</span>
      </div>
    </section>
  );
}
