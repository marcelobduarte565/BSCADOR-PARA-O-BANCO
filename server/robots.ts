import { HONEST_USER_AGENT, safeFetch } from './security';

interface RobotRule {
  allow: boolean;
  pattern: string;
}

export class RobotsPolicy {
  private rules: RobotRule[] = [];

  constructor(rules: RobotRule[] = []) {
    this.rules = rules;
  }

  isAllowed(urlStr: string): boolean {
    if (this.rules.length === 0) return true;

    let pathWithQuery = '/';
    try {
      const u = new URL(urlStr);
      pathWithQuery = u.pathname + u.search;
    } catch {
      return true;
    }

    // Precedência padrão de robots.txt: regra mais longa que casa vence (Allow empata a favor de Allow)
    let matchedRule: RobotRule | null = null;
    for (const rule of this.rules) {
      if (!rule.pattern) continue;
      if (matchesRobotsPattern(pathWithQuery, rule.pattern)) {
        if (
          !matchedRule ||
          rule.pattern.length > matchedRule.pattern.length ||
          (rule.pattern.length === matchedRule.pattern.length && rule.allow)
        ) {
          matchedRule = rule;
        }
      }
    }

    return matchedRule ? matchedRule.allow : true;
  }
}

function matchesRobotsPattern(path: string, pattern: string): boolean {
  const hasEndAnchor = pattern.endsWith('$');
  const raw = hasEndAnchor ? pattern.slice(0, -1) : pattern;
  const escaped = raw
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  const regex = new RegExp('^' + escaped + (hasEndAnchor ? '$' : ''));
  return regex.test(path);
}

export function parseRobotsTxt(content: string): RobotsPolicy {
  const lines = content.split(/\r?\n/);
  const wildcardRules: RobotRule[] = [];
  const specificRules: RobotRule[] = [];

  let currentAgents: string[] = [];
  let seenDirectiveInBlock = false;

  for (const rawLine of lines) {
    const lineWithoutComment = rawLine.split('#')[0].trim();
    if (!lineWithoutComment) {
      currentAgents = [];
      seenDirectiveInBlock = false;
      continue;
    }

    const colonIdx = lineWithoutComment.indexOf(':');
    if (colonIdx === -1) continue;

    const field = lineWithoutComment.slice(0, colonIdx).trim().toLowerCase();
    const value = lineWithoutComment.slice(colonIdx + 1).trim();

    if (field === 'user-agent') {
      if (seenDirectiveInBlock) {
        currentAgents = [];
        seenDirectiveInBlock = false;
      }
      currentAgents.push(value.toLowerCase());
      continue;
    }

    if (field === 'disallow' || field === 'allow') {
      seenDirectiveInBlock = true;
      if (!value && field === 'disallow') continue; // Disallow vazio libera tudo

      const isWildcard = currentAgents.includes('*');
      const isSpecific = currentAgents.some((a) => a.includes('buscadorbancoimagens'));

      if (isSpecific) {
        specificRules.push({ allow: field === 'allow', pattern: value });
      } else if (isWildcard) {
        wildcardRules.push({ allow: field === 'allow', pattern: value });
      }
    }
  }

  return new RobotsPolicy(specificRules.length > 0 ? specificRules : wildcardRules);
}

export async function fetchRobotsPolicy(origin: string): Promise<{ policy: RobotsPolicy; found: boolean }> {
  try {
    const robotsUrl = `${origin}/robots.txt`;
    const response = await safeFetch(robotsUrl, {
      headers: {
        'User-Agent': HONEST_USER_AGENT,
        'Accept': 'text/plain,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(6000),
      requireAllowlist: false,
    });

    if (!response.ok) {
      return { policy: new RobotsPolicy(), found: false };
    }

    const text = await response.text();
    return { policy: parseRobotsTxt(text), found: true };
  } catch {
    return { policy: new RobotsPolicy(), found: false };
  }
}
