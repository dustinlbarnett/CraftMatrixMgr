import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';

/**
 * Safely updates the [servers] table and `try` order in velocity.toml while
 * ensuring `lobby` always remains the default entry point.
 */
export function upsertServerInVelocityToml(
  rawToml: string,
  serverName: string,
  address: string,
  ensureLobbyFirst = true
): string {
  const doc = (parseToml(rawToml) || {}) as Record<string, unknown>;
  const servers =
    doc.servers && typeof doc.servers === 'object' && !Array.isArray(doc.servers)
      ? ({ ...(doc.servers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  servers[serverName] = address;

  const existingTry = Array.isArray(servers.try)
    ? (servers.try as unknown[]).filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];

  if (ensureLobbyFirst) {
    const filtered = existingTry.filter((v) => v !== 'lobby');
    if (servers.lobby || serverName === 'lobby') {
      servers.try = ['lobby', ...filtered];
    } else if (filtered.length > 0) {
      servers.try = filtered;
    } else {
      servers.try = [serverName];
    }
  } else {
    servers.try = existingTry.length > 0 ? existingTry : [serverName];
  }

  doc.servers = servers;
  return stringifyToml(doc);
}

export function removeServerFromVelocityToml(rawToml: string, serverName: string): string {
  if (serverName === 'lobby') {
    throw new Error('Cannot remove the required lobby server from velocity.toml');
  }
  const doc = (parseToml(rawToml) || {}) as Record<string, unknown>;
  const servers =
    doc.servers && typeof doc.servers === 'object' && !Array.isArray(doc.servers)
      ? ({ ...(doc.servers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  delete servers[serverName];

  const existingTry = Array.isArray(servers.try)
    ? (servers.try as unknown[]).filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0 && v !== serverName
      )
    : [];
  const deduped = existingTry.filter((v) => v !== 'lobby');
  servers.try = servers.lobby ? ['lobby', ...deduped] : deduped;

  doc.servers = servers;
  return stringifyToml(doc);
}
