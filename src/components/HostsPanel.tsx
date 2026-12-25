import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  HardDrive,
  Lock,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ContainerHost,
  CoreStackInfo,
  HostConnectionType,
  UpsertContainerHostPayload,
} from '../types/velocity';

interface HostsPanelProps {
  hosts: ContainerHost[];
  coreStack?: CoreStackInfo;
  onUpsertHost: (payload: UpsertContainerHostPayload, existingId?: string) => Promise<unknown>;
  onTestHost: (id: string) => Promise<{ ok: boolean; status: ContainerHost['status'] }>;
  onDeleteHost: (id: string) => Promise<unknown>;
}

function formatBytesGiB(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

interface HostFormState {
  id: string;
  name: string;
  connectionType: HostConnectionType;
  endpoint: string;
  advertiseHost: string;
  networkName: string;
  portRangeStart: string;
  portRangeEnd: string;
  craftmatrixUrl: string;
  tlsCa: string;
  tlsCert: string;
  tlsKey: string;
  clearTls: boolean;
  tlsInsecureSkipVerify: boolean;
}

const EMPTY_FORM: HostFormState = {
  id: '',
  name: '',
  connectionType: 'tls',
  endpoint: 'https://',
  advertiseHost: '',
  networkName: 'craftmatrix-net',
  portRangeStart: '25566',
  portRangeEnd: '25665',
  craftmatrixUrl: '',
  tlsCa: '',
  tlsCert: '',
  tlsKey: '',
  clearTls: false,
  tlsInsecureSkipVerify: false,
};

export function HostsPanel({
  hosts,
  coreStack,
  onUpsertHost,
  onTestHost,
  onDeleteHost,
}: HostsPanelProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<ContainerHost | null>(null);
  const [form, setForm] = useState<HostFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openCreateForm = () => {
    setEditingHost(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (host: ContainerHost) => {
    setEditingHost(host);
    setForm({
      id: host.id,
      name: host.name,
      connectionType: host.connectionType,
      endpoint: host.endpoint,
      advertiseHost: host.advertiseHost,
      networkName: host.networkName,
      portRangeStart: String(host.portRangeStart),
      portRangeEnd: String(host.portRangeEnd),
      craftmatrixUrl: host.craftmatrixUrl || '',
      tlsCa: '',
      tlsCert: '',
      tlsKey: '',
      clearTls: false,
      tlsInsecureSkipVerify: Boolean(host.tlsInsecureSkipVerify),
    });
    setFormError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (submitting) return;
    setFormOpen(false);
    setEditingHost(null);
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const startPort = Number(form.portRangeStart);
    const endPort = Number(form.portRangeEnd);
    if (!Number.isInteger(startPort) || startPort < 1024 || startPort > 65535) {
      setFormError('Port range start must be an integer between 1024 and 65535.');
      return;
    }
    if (!Number.isInteger(endPort) || endPort < startPort || endPort > 65535) {
      setFormError('Port range end must be between the start port and 65535.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: UpsertContainerHostPayload = {
        ...(!editingHost && form.id.trim() ? { id: form.id.trim().toLowerCase() } : {}),
        name: form.name.trim(),
        connectionType: editingHost?.isLocal ? 'unix' : form.connectionType,
        endpoint: form.endpoint.trim(),
        advertiseHost: form.advertiseHost.trim(),
        networkName: form.networkName.trim() || 'craftmatrix-net',
        portRangeStart: startPort,
        portRangeEnd: endPort,
        craftmatrixUrl: form.craftmatrixUrl.trim(),
        ...(form.tlsCa.trim() ? { tlsCa: form.tlsCa.trim() } : {}),
        ...(form.tlsCert.trim() ? { tlsCert: form.tlsCert.trim() } : {}),
        ...(form.tlsKey.trim() ? { tlsKey: form.tlsKey.trim() } : {}),
        ...(form.clearTls ? { clearTls: true } : {}),
        tlsInsecureSkipVerify: form.tlsInsecureSkipVerify,
      };
      await onUpsertHost(payload, editingHost?.id);
      setFormOpen(false);
      setEditingHost(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save container host.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (host: ContainerHost) => {
    setTestingId(host.id);
    try {
      const res = await onTestHost(host.id);
      setTestFeedback((prev) => ({
        ...prev,
        [host.id]: {
          ok: res.ok,
          text: res.ok
            ? `Connected (${res.status.engine} ${res.status.version || ''})`
            : res.status.error || 'Unreachable',
        },
      }));
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [host.id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Connection failed',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteHost(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to remove host',
        },
      }));
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const onlineCount = hosts.filter((h) => h.status.available).length;
  const remoteCount = hosts.filter((h) => !h.isLocal).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Container Hosts
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Connect any Docker or Podman host to run Velocity, the Paper Lobby, and Minecraft game servers — even when CraftMatrix itself runs on a separate host.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Remote Host
        </button>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Registered Hosts</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {hosts.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {hosts.filter((h) => h.isLocal).length} local · {remoteCount} remote
          </div>
        </div>

        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Reachable Engines</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {onlineCount} / {hosts.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Live Docker &amp; Podman API checks
          </div>
        </div>

        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Velocity Core Host</div>
          <div className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
            {coreStack?.hostName || 'Local Host'}
          </div>
          <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
            Remote servers auto-publish ports
          </div>
        </div>
      </div>

      {/* Host List Table */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Configured Hosts
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Private TLS keys are never returned to the browser
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                <th className="py-3 px-5 font-medium">Host</th>
                <th className="py-3 px-3 font-medium">Connection</th>
                <th className="py-3 px-3 font-medium">Engine &amp; Resources</th>
                <th className="py-3 px-3 font-medium">Routing</th>
                <th className="py-3 px-3 font-medium text-right">Servers</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
              {hosts.map((host) => {
                const isCoreHost =
                  (coreStack?.hostId || 'local') === host.id && Boolean(coreStack?.initialized);
                const cannotDelete = host.isLocal || isCoreHost || host.serverCount > 0;
                const feedback = testFeedback[host.id];
                const isConfirming = confirmDeleteId === host.id;
                const isDeleting = deletingId === host.id;
                const isTesting = testingId === host.id;

                return (
                  <tr
                    key={host.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors"
                  >
                    <td className="py-3.5 px-5 align-top">
                      <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                        <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{host.name}</span>
                      </div>
                      <div className="mt-0.5 text-xs font-mono text-slate-500">
                        {host.id}
                        {host.isLocal ? ' · Primary' : ' · Remote'}
                        {isCoreHost ? ' · Velocity & Lobby' : ''}
                      </div>
                      {feedback && (
                        <div
                          className={`mt-1 text-[11px] ${
                            feedback.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {feedback.text}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-3 align-top text-xs whitespace-nowrap">
                      <div className="flex items-center gap-1.5 font-mono text-slate-800 dark:text-slate-200">
                        {host.connectionType === 'tls' ? (
                          <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : host.connectionType === 'http' ? (
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        ) : null}
                        <span>
                          {host.connectionType === 'unix'
                            ? host.endpoint || 'Auto-detected socket'
                            : host.endpoint}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {host.connectionType === 'tls'
                          ? host.hasTlsCert && host.hasTlsKey
                            ? 'mTLS client cert configured'
                            : host.hasTlsCa
                            ? 'TLS CA configured'
                            : 'HTTPS (system CA)'
                          : host.connectionType === 'http'
                          ? 'Unencrypted HTTP · private VPN only'
                          : 'Local Unix socket'}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top text-xs whitespace-nowrap">
                      <div
                        className={`font-medium ${
                          host.status.available
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {host.status.available ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            {host.status.engine} {host.status.version || ''}
                          </span>
                        ) : (
                          'Offline / Unavailable'
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 max-w-[260px] truncate">
                        {host.status.available
                          ? `${host.status.cpus ?? '—'} CPU · ${formatBytesGiB(
                              host.status.totalMemoryBytes
                            )} RAM · ${host.networkName}`
                          : host.status.error || 'Unreachable'}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top text-xs font-mono whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">
                        {host.isLocal ? 'Internal DNS' : host.advertiseHost || 'Unset'}
                      </div>
                      <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                        {host.isLocal
                          ? 'No exposed backend ports'
                          : `Ports ${host.portRangeStart}–${host.portRangeEnd}`}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {host.serverCount}
                    </td>

                    <td className="py-3.5 px-5 align-top text-right whitespace-nowrap">
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-xs text-rose-600 dark:text-rose-400 mr-1">
                            Remove host?
                          </span>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleDelete(host.id)}
                            className="px-2 py-1 text-xs bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white cursor-pointer"
                          >
                            {isDeleting ? 'Removing...' : 'Confirm'}
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isTesting}
                            onClick={() => void handleTest(host)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`}
                            />
                            Test
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForm(host)}
                            title="Edit host"
                            className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={cannotDelete}
                            onClick={() => setConfirmDeleteId(host.id)}
                            title={
                              host.isLocal
                                ? 'Primary local host cannot be removed'
                                : isCoreHost
                                ? 'Host running Velocity/Lobby cannot be removed'
                                : host.serverCount > 0
                                ? 'Remove servers on this host first'
                                : 'Remove host'
                            }
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Firewall & Multi-Host Setup Note */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
          <span>Multi-Host Networking &amp; Firewall Checklist</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600 dark:text-slate-400">
          <div className="space-y-1">
            <div className="font-medium text-slate-800 dark:text-slate-200">
              1. Protect Remote Engine API
            </div>
            <p>
              Expose remote Docker/Podman APIs over mutual TLS (<span className="font-mono">2376</span>) or only across a private WireGuard / Tailscale interface. Never expose port <span className="font-mono">2375</span> to the public internet.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-medium text-slate-800 dark:text-slate-200">
              2. Firewall Backend Game Ports
            </div>
            <p>
              Servers behind Velocity run with <span className="font-mono">ONLINE_MODE=FALSE</span>. Restrict each remote host&apos;s published port range (<span className="font-mono">25566–25665</span>) to accept connections only from your Velocity host IP or private VPN.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-medium text-slate-800 dark:text-slate-200">
              3. Callback URL for Console Bridge
            </div>
            <p>
              Set each remote host&apos;s optional CraftMatrix callback URL (for example <span className="font-mono">http://10.0.0.10:3000</span> or your HTTPS reverse proxy) so remote <span className="font-mono">craftmatrix-server</span> plugins can report logs and player status.
            </p>
          </div>
        </div>
      </section>

      {/* Add / Edit Host Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeForm();
          }}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingHost ? `Edit Host: ${editingHost.name}` : 'Add Remote Container Host'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Register a remote Docker or Podman host to deploy Minecraft game servers connected to your Velocity proxy.
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeForm}
                aria-label="Close modal"
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="EU Game Node 01"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {!editingHost && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Host ID (optional)
                    </label>
                    <input
                      type="text"
                      value={form.id}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                        }))
                      }
                      placeholder="eu-node-01"
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                {!editingHost?.isLocal && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Connection Security
                      </label>
                      <select
                        value={form.connectionType}
                        onChange={(e) => {
                          const next = e.target.value as HostConnectionType;
                          setForm((f) => ({
                            ...f,
                            connectionType: next,
                            endpoint:
                              next === 'tls' && f.endpoint.startsWith('http://')
                                ? f.endpoint.replace('http://', 'https://').replace(':2375', ':2376')
                                : next === 'http' && f.endpoint.startsWith('https://')
                                ? f.endpoint.replace('https://', 'http://').replace(':2376', ':2375')
                                : f.endpoint,
                          }));
                        }}
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="tls">Mutual TLS (HTTPS · Port 2376)</option>
                        <option value="http">Private VPN HTTP (Port 2375)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Engine API Endpoint
                      </label>
                      <input
                        type="text"
                        required
                        value={form.endpoint}
                        onChange={(e) => setForm((f) => ({ ...f, endpoint: e.target.value }))}
                        placeholder={
                          form.connectionType === 'tls'
                            ? 'https://10.0.0.12:2376'
                            : 'http://100.64.0.12:2375'
                        }
                        className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </>
                )}

                {form.connectionType === 'http' && !editingHost?.isLocal && (
                  <div className="sm:col-span-2 flex items-start gap-2.5 px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Unencrypted HTTP grants full container control to anyone who can reach that port. Only use this over a trusted private network (WireGuard, Tailscale, or isolated VLAN), never on a public IP.
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Advertise IP / Hostname (for Velocity)
                  </label>
                  <input
                    type="text"
                    required
                    value={form.advertiseHost}
                    onChange={(e) => setForm((f) => ({ ...f, advertiseHost: e.target.value }))}
                    placeholder="10.0.0.12"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Container Network Name
                  </label>
                  <input
                    type="text"
                    value={form.networkName}
                    onChange={(e) => setForm((f) => ({ ...f, networkName: e.target.value }))}
                    placeholder="craftmatrix-net"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Port Range Start
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.portRangeStart}
                    onChange={(e) => setForm((f) => ({ ...f, portRangeStart: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Port Range End
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.portRangeEnd}
                    onChange={(e) => setForm((f) => ({ ...f, portRangeEnd: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    CraftMatrix Callback URL {editingHost?.isLocal ? '(optional)' : '(required for remote hosts)'}
                  </label>
                  <input
                    type="text"
                    value={form.craftmatrixUrl}
                    onChange={(e) => setForm((f) => ({ ...f, craftmatrixUrl: e.target.value }))}
                    placeholder="http://10.0.0.10:3000 (overrides CRAFTMATRIX_INTERNAL_URL for this host)"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Address that containers on this host can reach for CraftMatrix bridge WebSockets (Velocity, Lobby, and game servers).
                  </p>
                </div>
              </div>

              {form.connectionType === 'tls' && !editingHost?.isLocal && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Mutual TLS Certificates (PEM)
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Stored server-side only · leave blank when editing to keep existing
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3">
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        CA Certificate {editingHost?.hasTlsCa ? '(saved)' : ''}
                      </label>
                      <textarea
                        rows={2}
                        value={form.tlsCa}
                        onChange={(e) => setForm((f) => ({ ...f, tlsCa: e.target.value }))}
                        placeholder="-----BEGIN CERTIFICATE-----"
                        className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                          Client Certificate {editingHost?.hasTlsCert ? '(saved)' : ''}
                        </label>
                        <textarea
                          rows={2}
                          value={form.tlsCert}
                          onChange={(e) => setForm((f) => ({ ...f, tlsCert: e.target.value }))}
                          placeholder="-----BEGIN CERTIFICATE-----"
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                          Client Private Key {editingHost?.hasTlsKey ? '(saved)' : ''}
                        </label>
                        <textarea
                          rows={2}
                          value={form.tlsKey}
                          onChange={(e) => setForm((f) => ({ ...f, tlsKey: e.target.value }))}
                          placeholder="-----BEGIN PRIVATE KEY-----"
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.tlsInsecureSkipVerify}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, tlsInsecureSkipVerify: e.target.checked }))
                          }
                          className="accent-amber-500"
                        />
                        Skip TLS hostname/CA verification (self-signed dev only)
                      </label>
                      {editingHost &&
                        (editingHost.hasTlsCa ||
                          editingHost.hasTlsCert ||
                          editingHost.hasTlsKey) && (
                          <label className="inline-flex items-center gap-2 cursor-pointer text-rose-600 dark:text-rose-400">
                            <input
                              type="checkbox"
                              checked={form.clearTls}
                              onChange={(e) =>
                                setForm((f) => ({ ...f, clearTls: e.target.checked }))
                              }
                              className="accent-rose-600"
                            />
                            Clear saved TLS certificates
                          </label>
                        )}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeForm}
                  className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
                >
                  {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  {editingHost ? 'Save Host' : 'Register & Test Host'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
