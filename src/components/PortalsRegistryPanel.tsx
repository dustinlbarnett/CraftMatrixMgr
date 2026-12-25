import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  Compass,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type {
  PortalApiStatus,
  PortalMetadata,
  PortalRegistryEntry,
} from '../types/velocity';

interface PortalsRegistryPanelProps {
  portals: PortalRegistryEntry[];
  portalApi?: PortalApiStatus;
  lobbyName: string;
  onUpdatePortal: (serverId: string, patch: Partial<PortalMetadata>) => Promise<unknown>;
  onUpdatePortalApiConfig: (enabled: boolean) => Promise<unknown>;
  onRevealPortalApiKey: () => Promise<{ apiKey: string; endpointPath: string }>;
  onRotatePortalApiKey: () => Promise<{ apiKey: string }>;
  onOpenCreateServer: () => void;
}

export function PortalsRegistryPanel({
  portals,
  portalApi,
  lobbyName,
  onUpdatePortal,
  onUpdatePortalApiConfig,
  onRevealPortalApiKey,
  onRotatePortalApiKey,
  onOpenCreateServer,
}: PortalsRegistryPanelProps) {
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<'url' | 'key' | 'json' | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftDisplayName, setDraftDisplayName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftCategory, setDraftCategory] = useState('');
  const [draftIcon, setDraftIcon] = useState('');

  const endpointUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${portalApi?.endpointPath || '/api/portals'}`
      : portalApi?.endpointPath || '/api/portals';

  const copyText = async (kind: 'url' | 'key' | 'json', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied((prev) => (prev === kind ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleToggleReveal = async () => {
    if (revealedKey) {
      setRevealedKey(null);
      return;
    }
    const res = await onRevealPortalApiKey();
    setRevealedKey(res.apiKey);
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      const res = await onRotatePortalApiKey();
      setRevealedKey(res.apiKey);
    } finally {
      setRotating(false);
    }
  };

  const startEdit = (p: PortalRegistryEntry) => {
    setEditingId(p.serverId);
    setDraftDisplayName(p.displayName);
    setDraftDescription(p.description);
    setDraftCategory(p.category);
    setDraftIcon(p.iconHint);
  };

  const saveEdit = async (serverId: string) => {
    setSavingId(serverId);
    try {
      await onUpdatePortal(serverId, {
        displayName: draftDisplayName.trim() || serverId,
        description: draftDescription.trim(),
        category: draftCategory.trim() || 'Survival',
        iconHint: draftIcon.trim() || 'GRASS_BLOCK',
      });
      setEditingId(null);
    } finally {
      setSavingId(null);
    }
  };

  const handleReorder = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= portals.length) return;
    const current = portals[index];
    const swap = portals[targetIdx];
    setSavingId(current.serverId);
    try {
      await onUpdatePortal(current.serverId, { sortOrder: targetIdx });
      await onUpdatePortal(swap.serverId, { sortOrder: index });
    } finally {
      setSavingId(null);
    }
  };

  const jsonPreview = JSON.stringify(
    {
      schemaVersion: 1,
      lobbyId: lobbyName,
      portals: portals.filter((p) => p.enabled),
    },
    null,
    2
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Lobby Portal Registry
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Ordered server catalog consumed by the <span className="font-mono">{lobbyName}</span> environment to generate dynamic portals automatically as you add or remove servers.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenCreateServer}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Create Server
        </button>
      </div>

      {/* API Access Card */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Read-Only Portal API</span>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={portalApi?.enabled ?? true}
              onChange={(e) => void onUpdatePortalApiConfig(e.target.checked)}
              className="accent-emerald-600"
            />
            API Enabled
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="text-xs text-slate-600 dark:text-slate-400">Endpoint URL</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 truncate">
                GET {endpointUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyText('url', endpointUrl)}
                className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs text-slate-600 dark:text-slate-400">Bearer API Key (Least-Privilege)</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 truncate">
                {revealedKey ?? portalApi?.keyMasked ?? 'Not configured'}
              </code>
              <button
                type="button"
                onClick={() => void handleToggleReveal()}
                aria-label={revealedKey ? 'Hide API key' : 'Reveal API key'}
                className="px-3 py-2 text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {revealedKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const key = revealedKey ?? (await onRevealPortalApiKey()).apiKey;
                  await copyText('key', key);
                }}
                aria-label="Copy API key"
                className="px-3 py-2 text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {copied === 'key' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRotate()}
                aria-label="Rotate API key"
                title="Rotate API key"
                className="px-3 py-2 text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Pass <span className="font-mono">Authorization: Bearer &lt;key&gt;</span> from your future lobby portal plugin to read live servers and player counts.
          </p>
          <button
            type="button"
            onClick={() => setShowJson((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
            {showJson ? 'Hide JSON Preview' : 'Preview JSON'}
          </button>
        </div>

        {showJson && (
          <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void copyText('json', jsonPreview)}
                className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                {copied === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === 'json' ? 'Copied JSON' : 'Copy JSON'}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-300 overflow-x-auto max-h-72">
              {jsonPreview}
            </pre>
          </div>
        )}
      </section>

      {/* Portal List */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Compass className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Registered Portals</span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {portals.filter((p) => p.enabled).length} active · {portals.length} total
          </span>
        </div>

        {portals.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No game server portals yet
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              Every Minecraft server you create is automatically added here so the future lobby portal plugin can expose it to players.
            </p>
            <button
              type="button"
              onClick={onOpenCreateServer}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First Server
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
            {portals.map((p, idx) => {
              const isEditing = editingId === p.serverId;
              return (
                <div key={p.serverId} className="p-4 sm:px-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span>{p.displayName}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-xs text-slate-500">{p.serverId}</span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        {p.serverType} {p.version} · {p.category} · {p.iconHint} ·{' '}
                        <span className={p.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}>
                          {p.online ? `Online (${p.playerCount}/${p.maxPlayers})` : p.containerState}
                        </span>
                      </div>
                      {p.description && !isEditing && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                          {p.description}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 mr-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={p.enabled}
                          disabled={savingId === p.serverId}
                          onChange={(e) => void onUpdatePortal(p.serverId, { enabled: e.target.checked })}
                          className="accent-emerald-600"
                        />
                        Visible
                      </label>
                      <button
                        type="button"
                        disabled={idx === 0 || savingId === p.serverId}
                        onClick={() => void handleReorder(idx, -1)}
                        aria-label="Move portal up"
                        className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === portals.length - 1 || savingId === p.serverId}
                        onClick={() => void handleReorder(idx, 1)}
                        aria-label="Move portal down"
                        className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEdit(p))}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        {isEditing ? 'Cancel' : 'Edit'}
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                      <input
                        type="text"
                        value={draftDisplayName}
                        onChange={(e) => setDraftDisplayName(e.target.value)}
                        placeholder="Display Label"
                        className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                      <input
                        type="text"
                        value={draftCategory}
                        onChange={(e) => setDraftCategory(e.target.value)}
                        placeholder="Category"
                        className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                      <input
                        type="text"
                        value={draftIcon}
                        onChange={(e) => setDraftIcon(e.target.value.toUpperCase())}
                        placeholder="Icon Material Hint"
                        className="px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        disabled={savingId === p.serverId}
                        onClick={() => void saveEdit(p.serverId)}
                        className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white cursor-pointer"
                      >
                        {savingId === p.serverId ? 'Saving...' : 'Save Changes'}
                      </button>
                      <input
                        type="text"
                        value={draftDescription}
                        onChange={(e) => setDraftDescription(e.target.value)}
                        placeholder="Short portal description shown in lobby"
                        className="sm:col-span-2 lg:col-span-4 px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
