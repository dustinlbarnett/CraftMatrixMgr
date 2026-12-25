import { useEffect, useState } from 'react';
import { AlertTriangle, Archive, RefreshCw, Trash2, X } from 'lucide-react';
import type { BackendServer } from '../types/velocity';

interface RemoveServerModalProps {
  server: BackendServer | null;
  onClose: () => void;
  onConfirm: (id: string, opts: { keepVolume: boolean; evacuatePlayers: boolean }) => Promise<unknown>;
}

export function RemoveServerModal({ server, onClose, onConfirm }: RemoveServerModalProps) {
  const [keepVolume, setKeepVolume] = useState(true);
  const [evacuatePlayers, setEvacuatePlayers] = useState(true);
  const [confirmName, setConfirmName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!server) return;
    setKeepVolume(true);
    setEvacuatePlayers(true);
    setConfirmName('');
    setError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [server, submitting, onClose]);

  if (!server) return null;

  const needsTypedConfirm = !keepVolume;
  const confirmed = !needsTypedConfirm || confirmName.trim().toLowerCase() === server.name.toLowerCase();

  const handleRemove = async () => {
    if (!confirmed) return;
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm(server.id, { keepVolume, evacuatePlayers });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove server');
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
      <div className="w-full max-w-lg bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Remove Server: <span className="font-mono">{server.name}</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Stops and removes the container, unregisters <span className="font-mono">{server.name}</span> from Velocity and <span className="font-mono">velocity.toml</span>, and hides its lobby portal.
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

        {error && (
          <div className="flex items-center gap-2 px-3 py-2 bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-3">
          {server.onlinePlayers > 0 && (
            <label className="flex items-start gap-2.5 p-3 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={evacuatePlayers}
                onChange={(e) => setEvacuatePlayers(e.target.checked)}
                className="mt-0.5 accent-emerald-600"
              />
              <span>
                Send <strong>{server.onlinePlayers}</strong> connected{' '}
                {server.onlinePlayers === 1 ? 'player' : 'players'} back to the{' '}
                <span className="font-mono">lobby</span> server before shutting down.
              </span>
            </label>
          )}

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              World Data Retention
            </div>

            <button
              type="button"
              onClick={() => setKeepVolume(true)}
              className={`w-full text-left p-3.5 border transition-colors cursor-pointer ${
                keepVolume
                  ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Archive className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Keep World Data (Recommended)</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                Retains volume{' '}
                <span className="font-mono">{server.container?.volumeName || `cm_vol_${server.name}`}</span>{' '}
                in Archived Volumes so you can restore this world later.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setKeepVolume(false)}
              className={`w-full text-left p-3.5 border transition-colors cursor-pointer ${
                !keepVolume
                  ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/25'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Delete All Data Permanently</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                Permanently deletes the container and wipes its world volume. This cannot be undone.
              </p>
            </button>
          </div>

          {needsTypedConfirm && (
            <div className="pt-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Type <span className="font-mono font-semibold">{server.name}</span> to confirm permanent deletion
              </label>
              <input
                type="text"
                autoFocus
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={server.name}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0A0E17] border border-rose-300 dark:border-rose-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>
          )}
        </div>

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
            type="button"
            disabled={!confirmed || submitting}
            onClick={handleRemove}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            {submitting ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {submitting
              ? 'Removing...'
              : keepVolume
              ? 'Remove & Keep World'
              : 'Remove & Delete Data'}
          </button>
        </div>
      </div>
    </div>
  );
}
