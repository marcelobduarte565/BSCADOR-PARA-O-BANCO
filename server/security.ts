import dns from 'node:dns/promises';
import net from 'node:net';

export const HONEST_USER_AGENT = 'BuscadorBancoImagens/1.0 (uso educacional)';

// Allowlist de domínios descobertos durante a varredura atual
const allowedDomains = new Set<string>();

export function clearAllowedDomains() {
  allowedDomains.clear();
}

export function addAllowedDomain(urlOrHost: string) {
  try {
    const hostname = urlOrHost.includes('://')
      ? new URL(urlOrHost).hostname
      : urlOrHost;
    if (hostname) {
      allowedDomains.add(hostname.toLowerCase());
    }
  } catch {
    // ignora URLs inválidas
  }
}

export function isDomainAllowed(hostname: string): boolean {
  return allowedDomains.has(hostname.toLowerCase());
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();

  // IPv4-mapped IPv6 (ex.: ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) {
      return isPrivateOrReservedIp(v4);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true; // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true; // fc00::/7 ULA
    }
    if (normalized.startsWith('ff')) {
      return true; // multicast
    }
    return false;
  }

  return true;
}

export async function validateSafeExternalUrl(
  rawUrl: string,
  options: { requireAllowlist?: boolean } = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL inválida');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocolo não permitido (apenas HTTP/HTTPS)');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === '169.254.169.254' ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Host local ou reservado não permitido');
  }

  if (options.requireAllowlist && !isDomainAllowed(hostname)) {
    throw new Error(`Domínio "${hostname}" não pertence à varredura atual`);
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Endereço IP privado ou reservado não permitido');
    }
    return parsed;
  }

  const lookups = await dns.lookup(hostname, { all: true }).catch(() => []);
  if (!lookups || lookups.length === 0) {
    throw new Error(`Não foi possível resolver o host: ${hostname}`);
  }

  for (const entry of lookups) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('Destino resolve para endereço IP privado ou local');
    }
  }

  return parsed;
}

export async function safeFetch(
  rawUrl: string,
  options: RequestInit & { requireAllowlist?: boolean; maxRedirects?: number } = {}
): Promise<globalThis.Response> {
  const { requireAllowlist = false, maxRedirects = 4, ...fetchOptions } = options;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safeUrl = await validateSafeExternalUrl(currentUrl, {
      requireAllowlist: hop === 0 ? requireAllowlist : false,
    });

    const response = await fetch(safeUrl.href, {
      ...fetchOptions,
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return response;
      }
      const nextUrl = new URL(location, safeUrl.href).href;
      // Garante que redirecionamentos para domínios fora da allowlist em proxy/download não violem o isolamento
      await validateSafeExternalUrl(nextUrl, { requireAllowlist });
      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new Error('Muitos redirecionamentos');
}
