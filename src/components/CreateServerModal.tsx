import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import type {
  ArchivedVolume,
  ContainerHost,
  ContainerServerType,
  CreateServerPayload,
  ProvisionProgressEvent,
} from '../types/velocity';

interface CreateServerModalProps {
  open: boolean;
  runtimeAvailable: boolean;
  coreInitialized: boolean;
  coreHostId?: string;
  hosts?: ContainerHost[];
  archivedVolume?: ArchivedVolume | null;
  provisionLogs: ProvisionProgressEvent[];
  onClose: () => void;
  onCreate: (payload: CreateServerPayload) => Promise<unknown>;
}

const SERVER_TYPES: Array<{ value: ContainerServerType; label: string; note: string }> = [
  { value: 'PAPER', label: 'Paper', note: 'Recommended · Modern Velocity forwarding' },
  { value: 'PURPUR', label: 'Purpur', note: 'Paper fork · Extra gameplay tuning' },
  { value: 'FABRIC', label: 'Fabric', note: 'Lightweight modded loader' },
  { value: 'FORGE', label: 'Forge', note: 'Classic modded loader' },
  { value: 'NEOFORGE', label: 'NeoForge', note: 'Modern Forge fork' },
  { value: 'VANILLA', label: 'Vanilla', note: 'Official Mojang server' },
];

const ICON_HINTS = [
  'GRASS_BLOCK',
  'DIAMOND_SWORD',
  'COMPASS',
  'NETHER_STAR',
  'EMERALD',
  'BOOKSHELF',
  'ENDER_PEARL',
  'BEACON',
];

export function CreateServerModal({
  open,
  runtimeAvailable,
  coreInitialized,
  coreHostId = 'local',
  hosts = [],
  archivedVolume,
  provisionLogs,
  onClose,
  onCreate,
}: CreateServerModalProps) {
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [serverType, setServerType] = useState<ContainerServerType>('PAPER');
  const [version, setVersion] = useState('LATEST');
  const [memoryMb, setMemoryMb] = useState('2048');
  const [maxPlayers, setMaxPlayers] = useState('20');
  const [hostId, setHostId] = useState('local');
  const [hostPort, setHostPort] = useState('');
  const [imageTag, setImageTag] = useState('');
  const [autoStart, setAutoStart] = useState(true);
  const [portalEnabled, setPortalEnabled] = useState(true);
  const [portalCategory, setPortalCategory] = useState('Survival');
  const [portalIcon, setPortalIcon] = useState('GRASS_BLOCK');
  const [portalDescription, setPortalDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setHostPort('');
    if (archivedVolume) {
      setName(archivedVolume.serverId);
      setDisplayName(archivedVolume.displayName);
      setServerType(archivedVolume.serverType);
      setVersion(archivedVolume.version || 'LATEST');
      setHostId(archivedVolume.hostId || 'local');
    } else {
      setName('');
      setDisplayName('');
      setServerType('PAPER');
      setVersion('LATEST');
      setMemoryMb('2048');
      setMaxPlayers('20');
      setHostId(hosts.find((h) => h.status.available)?.id || 'local');
      setImageTag('');
      setAutoStart(true);
      setPortalEnabled(true);
      setPortalCategory('Survival');
      setPortalIcon('GRASS_BLOCK');
      setPortalDescription('');
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, archivedVolume, submitting, onClose, hosts]);

  if (!open) return null;

  const cleanSlug = name.trim().toLowerCase();
  const selectedHost = hosts.find((h) => h.id === hostId);
  const isRemoteHost = hostId !== coreHostId;
  const hostAvailable = selectedHost ? selectedHost.status.available : runtimeAvailable;
  const canSubmit = hostAvailable && coreInitialized && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(cleanSlug)) {
      setError(
        'Server ID must be 3–32 characters using lowercase letters, numbers, and hyphens.'
      );
      return;
    }
    const mem = Number(memoryMb);
    if (!Number.isFinite(mem) || mem < 512 || mem > 65536) {
      setError('Memory must be between 512 MB and 65536 MB.');
      return;
    }
    const players = Number(maxPlayers);
    if (!Number.isInteger(players) || players < 1 || players > 10000) {
      setError('Max players must be a whole number between 1 and 10000.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        name: cleanSlug,
        displayName: displayName.trim() || cleanSlug,
        serverType,
        version: version.trim() || 'LATEST',
        memoryMb: Math.trunc(mem),
        maxPlayers: players,
        autoStart,
        hostId,
        ...(isRemoteHost && hostPort.trim() ? { hostPort: Number(hostPort.trim()) } : {}),
        imageTag: imageTag.trim() || undefined,
        existingVolumeName: archivedVolume?.volumeName,
        portal: {
          enabled: portalEnabled,
          displayName: displayName.trim() || cleanSlug,
          description: portalDescription.trim(),
          category: portalCategory.trim() || 'Survival',
          iconHint: portalIcon,
        },
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create server container');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                {archivedVolume ? `Restore Server from ${archivedVolume.volumeName}` : 'Create Minecraft Server'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Provisions an isolated <span className="font-mono">itzg/minecraft-server</span> container on <span className="font-mono">craftmatrix-net</span>, wires Velocity forwarding automatically, and adds it to the lobby Portal Registry.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {(!hostAvailable || !coreInitialized) && (
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {!coreInitialized
                ? 'Initialize the required Velocity proxy and Paper lobby first.'
                : selectedHost
                ? `Container host "${selectedHost.name}" is currently unreachable. Check its connection under Hosts.`
                : 'Docker or Podman socket is not mounted. Mount the socket before creating servers.'}
            </span>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Server ID (Velocity &amp; DNS Name)
              </label>
              <input
                type="text"
                required
                autoFocus
                disabled={submitting}
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="survival"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <p className="text-[11px] text-slate-500 mt-1 font-mono">
                {isRemoteHost && selectedHost
                  ? `${selectedHost.advertiseHost}:${hostPort.trim() || 'auto'} · /server ${cleanSlug || 'server'}`
                  : `cm-${cleanSlug || 'server'}:25565 · /server ${cleanSlug || 'server'}`}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Display Label (Lobby Portal)
              </label>
              <input
                type="text"
                disabled={submitting}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Survival SMP"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Server Software
              </label>
              <select
                disabled={submitting}
                value={serverType}
                onChange={(e) => setServerType(e.target.value as ContainerServerType)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                {SERVER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label} — {t.note}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Minecraft Version
              </label>
              <input
                type="text"
                disabled={submitting}
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="LATEST"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Memory Allocation (MB)
              </label>
              <input
                type="number"
                min={512}
                max={65536}
                step={256}
                disabled={submitting}
                value={memoryMb}
                onChange={(e) => setMemoryMb(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Max Players
              </label>
              <input
                type="number"
                min={1}
                max={10000}
                disabled={submitting}
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Optional Image Tag Override
              </label>
              <input
                type="text"
                disabled={submitting}
                value={imageTag}
                onChange={(e) => setImageTag(e.target.value)}
                placeholder="latest (default)"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {hosts.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Target Container Host
                </label>
                <select
                  disabled={submitting}
                  value={hostId}
                  onChange={(e) => setHostId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} ({h.id === coreHostId ? 'Local' : 'Remote'} ·{' '}
                      {h.status.available ? 'Online' : 'Offline'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isRemoteHost && selectedHost && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Remote Host Port (optional)
                </label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  disabled={submitting}
                  value={hostPort}
                  onChange={(e) => setHostPort(e.target.value)}
                  placeholder={`Auto (${selectedHost.portRangeStart}–${selectedHost.portRangeEnd})`}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                  {selectedHost.advertiseHost === '127.0.0.1'
                    ? `Warning: "${selectedHost.name}" advertises 127.0.0.1 — set its LAN/VPN IP under Hosts so Velocity can reach it.`
                    : `Allow only Velocity host IP on ports ${selectedHost.portRangeStart}–${selectedHost.portRangeEnd}.`}
                </p>
              </div>
            )}

            <div className="flex flex-col justify-end gap-2.5 pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                  className="accent-emerald-600"
                />
                Start container immediately after creation
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={portalEnabled}
                  onChange={(e) => setPortalEnabled(e.target.checked)}
                  className="accent-emerald-600"
                />
                Publish to Lobby Portal Registry
              </label>
            </div>
          </div>

          {portalEnabled && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Portal Category
                </label>
                <input
                  type="text"
                  disabled={submitting}
                  value={portalCategory}
                  onChange={(e) => setPortalCategory(e.target.value)}
                  placeholder="Survival"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Portal Icon Material Hint
                </label>
                <select
                  disabled={submitting}
                  value={portalIcon}
                  onChange={(e) => setPortalIcon(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {ICON_HINTS.map((icon) => (
                    <option key={icon} value={icon}>
                      {icon}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Portal Description (optional)
                </label>
                <input
                  type="text"
                  disabled={submitting}
                  value={portalDescription}
                  onChange={(e) => setPortalDescription(e.target.value)}
                  placeholder="Semi-vanilla survival world with player shops"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          )}

          {submitting && provisionLogs.length > 0 && (
            <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
              {provisionLogs.slice(-5).map((log, i) => (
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

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
            >
              {submitting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {submitting ? 'Creating Server...' : archivedVolume ? 'Restore Server' : 'Create Server'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
