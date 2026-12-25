import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  Power,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  OfficialSoftwareProject,
  SoftwareUpgradeResult,
  SoftwareUpgradeStatus,
} from '../types/velocity';

interface SoftwareUpgradeCardProps {
  title: string;
  targetLabel: string;
  pluginName: 'craftmatrix-proxy' | 'craftmatrix-server';
  bridgeConnected: boolean;
  onCheckUpdates: () => Promise<SoftwareUpgradeStatus>;
  onUpgrade: (payload: {
    version: string;
    build?: number;
    targetJar: string;
  }) => Promise<SoftwareUpgradeResult>;
  onShutdownToRestart?: () => Promise<unknown>;
  defaultProjectLabel?: string;
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatProjectName(project: OfficialSoftwareProject | null, fallback: string): string {
  switch (project) {
    case 'velocity':
      return 'Velocity';
    case 'paper':
      return 'Paper';
    case 'folia':
      return 'Folia';
    case 'purpur':
      return 'Purpur';
    default:
      return fallback;
  }
}

export function SoftwareUpgradeCard({
  title,
  targetLabel,
  pluginName,
  bridgeConnected,
  onCheckUpdates,
  onUpgrade,
  onShutdownToRestart,
  defaultProjectLabel = 'Server software',
}: SoftwareUpgradeCardProps) {
  const [status, setStatus] = useState<SoftwareUpgradeStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [shuttingDown, setShuttingDown] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState('');
  const [targetJar, setTargetJar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SoftwareUpgradeResult | null>(null);

  const checkUpdates = useCallback(async () => {
    setChecking(true);
    setError(null);
    setConfirming(false);
    try {
      const next = await onCheckUpdates();
      setStatus(next);
      setSelectedVersion((prev) => {
        if (prev && next.availableVersions.some((v) => v.version === prev)) {
          return prev;
        }
        return next.latestVersion || next.availableVersions[0]?.version || '';
      });
      setTargetJar((prev) => {
        if (prev.trim()) return prev;
        if (next.detectedJarFileName) return next.detectedJarFileName;
        if (next.rootJars.length > 0) return next.rootJars[0];
        if (next.project === 'velocity') return 'velocity.jar';
        if (next.project === 'purpur') return 'purpur.jar';
        if (next.project === 'folia') return 'folia.jar';
        return 'paper.jar';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check official sources for updates');
    } finally {
      setChecking(false);
    }
  }, [onCheckUpdates]);

  useEffect(() => {
    void checkUpdates();
  }, [checkUpdates]);

  const handleConfirmUpgrade = async () => {
    if (!status?.supported || !selectedVersion.trim() || !targetJar.trim()) return;
    setUpgrading(true);
    setError(null);
    setResult(null);
    setConfirming(false);
    try {
      const buildToUse =
        selectedVersion === status.latestVersion && status.latestBuild !== null
          ? status.latestBuild
          : undefined;
      const upgradeRes = await onUpgrade({
        version: selectedVersion.trim(),
        build: buildToUse,
        targetJar: targetJar.trim(),
      });
      setResult(upgradeRes);
      void checkUpdates();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Official upgrade failed');
    } finally {
      setUpgrading(false);
    }
  };

  const handleShutdownClick = async () => {
    if (!onShutdownToRestart) return;
    setShuttingDown(true);
    setError(null);
    try {
      await onShutdownToRestart();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initiate shutdown');
    } finally {
      setShuttingDown(false);
    }
  };

  const canRunUpgrade = Boolean(
    status?.supported &&
      bridgeConnected &&
      status.upgradeSupportedByBridge &&
      selectedVersion.trim() &&
      targetJar.trim() &&
      !upgrading
  );

  const projectTitle = formatProjectName(status?.project ?? null, status?.projectLabel || defaultProjectLabel);

  return (
    <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-xl">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Downloads verified {projectTitle} JARs directly from official release APIs, creates a <span className="font-mono">.bak</span> backup, and transfers in chunks over <span className="font-mono">{pluginName}</span>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void checkUpdates()}
          disabled={checking || upgrading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#0A0E17] dark:hover:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-60 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          {checking ? 'Checking...' : 'Check Updates'}
        </button>
      </div>

      {status && !status.supported && (
        <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div>
            Automated official upgrades are available for <span className="font-medium text-slate-800 dark:text-slate-200">Velocity, Paper, Folia, and Purpur</span>. Detected software ({status.currentRaw || 'unknown'}) does not match an official supported API, so no third-party mirrors are used.
          </div>
        </div>
      )}

      {status?.supported && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Installed</div>
              <div className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {status.currentVersion
                  ? `${status.currentVersion}${status.currentBuild !== null ? ` (b${status.currentBuild})` : ''}`
                  : status.currentRaw || 'Unknown'}
              </div>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Latest Official</div>
              <div className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {status.latestVersion
                  ? `${status.latestVersion}${status.latestBuild !== null ? ` (b${status.latestBuild})` : ''}`
                  : checking
                  ? 'Checking...'
                  : '—'}
              </div>
              {status.latestFileSize ? (
                <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                  {formatBytes(status.latestFileSize)}
                  {status.latestBuildChannel ? ` · ${status.latestBuildChannel}` : ''}
                </div>
              ) : null}
            </div>

            <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Source &amp; Status</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium">
                {status.error ? (
                  <span className="text-rose-600 dark:text-rose-400">Check failed</span>
                ) : status.outdated ? (
                  <>
                    <ArrowUpCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="text-amber-600 dark:text-amber-400">Update available</span>
                  </>
                ) : status.latestVersion ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="text-emerald-600 dark:text-emerald-400">Up to date</span>
                  </>
                ) : (
                  <span className="text-slate-500">—</span>
                )}
              </div>
              {status.sourceName && (
                <div className="mt-0.5 text-[10px] text-slate-500 flex items-center gap-1 truncate">
                  {status.sourceUrl ? (
                    <a
                      href={status.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200 underline decoration-slate-300 dark:decoration-slate-700"
                    >
                      <span>{status.sourceName}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  ) : (
                    <span>{status.sourceName}</span>
                  )}
                </div>
              )}
            </div>
          </div>

          {!bridgeConnected ? (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Connect <span className="font-mono">{pluginName}</span> on {targetLabel} to detect server JAR files and perform automated official upgrades.
              </span>
            </div>
          ) : !status.upgradeSupportedByBridge ? (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                The installed <span className="font-mono">{pluginName}</span> JAR on {targetLabel} does not yet support automated upgrades. Download the updated companion JAR from this panel, replace it on the host, and restart {targetLabel}.
              </span>
            </div>
          ) : null}

          {status.error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
              {status.error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Target {projectTitle} Version
              </label>
              <select
                value={selectedVersion}
                onChange={(e) => {
                  setSelectedVersion(e.target.value);
                  setConfirming(false);
                }}
                disabled={checking || upgrading || status.availableVersions.length === 0}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500 cursor-pointer disabled:opacity-60"
              >
                {status.availableVersions.length === 0 ? (
                  <option value="">No versions loaded</option>
                ) : (
                  status.availableVersions.map((opt) => (
                    <option key={opt.version} value={opt.version}>
                      {opt.version}
                      {opt.version === status.latestVersion && status.latestBuild !== null
                        ? ` (latest · b${status.latestBuild})`
                        : opt.isSnapshot
                        ? ' (snapshot)'
                        : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Target Server JAR Filename
              </label>
              {status.rootJars.length > 0 ? (
                <select
                  value={targetJar}
                  onChange={(e) => {
                    setTargetJar(e.target.value);
                    setConfirming(false);
                  }}
                  disabled={upgrading}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500 cursor-pointer disabled:opacity-60"
                >
                  {status.rootJars.map((jar) => (
                    <option key={jar} value={jar}>
                      {jar}
                      {jar === status.detectedJarFileName ? ' (running JAR)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={targetJar}
                  onChange={(e) => {
                    setTargetJar(e.target.value);
                    setConfirming(false);
                  }}
                  placeholder={status.project === 'velocity' ? 'velocity.jar' : 'server.jar'}
                  disabled={upgrading}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                />
              )}
              <p className="text-[11px] text-slate-500 mt-1">
                Verified with {status.checksumAlgorithm?.toUpperCase() || 'checksum'} and backed up to{' '}
                <span className="font-mono">{targetJar || 'server.jar'}.bak</span> before replacing.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}

          {result && (
            <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 space-y-2.5">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <div className="space-y-1">
                  <div className="font-medium">{result.message}</div>
                  <div className="font-mono text-[11px] text-emerald-800/80 dark:text-emerald-300/80 break-all">
                    {result.checksumAlgorithm.toUpperCase()}: {result.checksum} · {formatBytes(result.sizeBytes)}
                  </div>
                </div>
              </div>
              {onShutdownToRestart && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleShutdownClick()}
                    disabled={shuttingDown}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    {shuttingDown ? 'Shutting down...' : `Shut Down ${targetLabel} to Restart`}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-slate-500">
              Restart {targetLabel} after installation to load the upgraded JAR.
            </div>
            <div className="flex items-center gap-2">
              {confirming ? (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    disabled={upgrading}
                    className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#0A0E17] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmUpgrade()}
                    disabled={!canRunUpgrade}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    Confirm Upgrade to {selectedVersion}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  disabled={!canRunUpgrade}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <ArrowUpCircle className={`w-3.5 h-3.5 ${upgrading ? 'animate-pulse' : ''}`} />
                  {upgrading ? 'Downloading & Installing...' : `Upgrade ${projectTitle}`}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
