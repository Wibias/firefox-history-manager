"use strict";

function pregQuote(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

function globToRegex(glob) {
  const escaped = pregQuote(glob).replace(/\\\*/g, ".*").replace(/\\\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function stripUrlPrefix(url) {
  try {
    return url.replace(/^(https?|file):\/\/(www[a-z0-9]?\.)?/i, "");
  } catch {
    return "";
  }
}

function normalizeHostname(hostname) {
  return String(hostname ?? "").replace(/^www[a-z0-9]?\./i, "").toLowerCase();
}

function getHostname(url) {
  try {
    return normalizeHostname(new URL(url).hostname);
  } catch {
    return "";
  }
}

function isSubdomainWildcardPattern(pattern) {
  const trimmed = String(pattern ?? "").trim();
  if (!trimmed.startsWith("*") || !trimmed.endsWith("*") || trimmed.length <= 2) {
    return false;
  }

  const core = trimmed.slice(1, -1);
  return core.length > 0 && !core.includes("*") && !core.includes("?");
}

function extractDomainFromSubdomainPattern(pattern) {
  return normalizeHostname(String(pattern).trim().slice(1, -1));
}

function hostnameMatchesSubdomainRoot(hostname, rootDomain) {
  const host = normalizeHostname(hostname);
  const root = normalizeHostname(rootDomain);
  if (!host || !root) return false;
  return host === root || host.endsWith(`.${root}`);
}

function isWebPage(url) {
  return /^https?:/i.test(url ?? "");
}

// A trailing-star rule with a hostname and no path is a domain rule,
// not a string-prefix rule. In particular, example.com* must not match
// example.com.evil.test or a URL containing user credentials.
function domainOnlyRuleRoot(pattern) {
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\*$/i.exec(pattern);
  return match ? normalizeHostname(match[1]) : null;
}

function matchesRule(url, pattern) {
  if (!url || !pattern) return false;

  const trimmed = String(pattern).trim();
  if (isSubdomainWildcardPattern(trimmed)) {
    return hostnameMatchesSubdomainRoot(
      getHostname(url),
      extractDomainFromSubdomainPattern(trimmed)
    );
  }

  const domainRoot = domainOnlyRuleRoot(trimmed);
  if (domainRoot !== null) return getHostname(url) === domainRoot;

  return globToRegex(trimmed).test(stripUrlPrefix(url));
}

function domainRule(hostname, includeSubdomains) {
  if (includeSubdomains) {
    return `*${hostname}*`;
  }
  return `${hostname}*`;
}

function pathRuleDiffersFromDomain(url) {
  if (!url) return false;
  const domainPattern = urlToRule(url, "domain").pattern;
  const pathPattern = urlToRule(url, "path").pattern;
  return domainPattern.toLowerCase() !== pathPattern.toLowerCase();
}

function isHomepageUrl(url) {
  if (!url) return false;
  try {
    const path = new URL(url).pathname.replace(/\/$/, "") || "";
    return path === "";
  } catch {
    return false;
  }
}

function urlToRule(url, scope) {
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/^www[a-z0-9]?\./i, "");
  const path = parsed.pathname.replace(/\/$/, "") || "";

  switch (scope) {
    case "subdomains":
      return { pattern: `*${host}*`, label: `${host} (+ Subdomains)` };
    case "path":
      return {
        pattern: `${host}${path}*`,
        label: path ? `${host}${path}*` : `${host}/*`
      };
    case "domain":
    default:
      return { pattern: `${host}*`, label: host };
  }
}

function getActiveRules(rules) {
  return rules.filter((rule) => rule.enabled);
}

function urlMatchesAnyRule(url, rules) {
  return getActiveRules(rules).some((rule) => matchesRule(url, rule.pattern));
}

function hostnameMatchesPattern(hostname, pattern) {
  if (!hostname || !pattern) return false;

  const trimmed = String(pattern).trim();
  if (isSubdomainWildcardPattern(trimmed)) {
    return hostnameMatchesSubdomainRoot(hostname, extractDomainFromSubdomainPattern(trimmed));
  }

  const normalizedHost = normalizeHostname(hostname);
  const domainRoot = domainOnlyRuleRoot(trimmed);
  if (domainRoot !== null) return normalizedHost === domainRoot;
  const testUrl = `https://${normalizedHost}/`;
  if (globToRegex(trimmed).test(stripUrlPrefix(testUrl))) return true;

  if (!trimmed.endsWith("*")) return false;

  const root = normalizeHostname(trimmed.replace(/\*+$/g, "").replace(/^\*+/g, ""));
  if (!root || trimmed.includes("*", 1)) return false;

  return normalizedHost === root;
}

function findSubdomainsRuleForUrl(url, rules) {
  if (!url || !Array.isArray(rules)) return null;
  const { pattern } = urlToRule(url, "subdomains");
  return (
    rules.find(
      (rule) => rule.enabled && rule.pattern.toLowerCase() === pattern.toLowerCase()
    ) ?? null
  );
}

function findDomainOnlyRuleForUrl(url, rules) {
  if (!url || !Array.isArray(rules)) return null;
  const { pattern } = urlToRule(url, "domain");
  return (
    rules.find(
      (rule) => rule.enabled && rule.pattern.toLowerCase() === pattern.toLowerCase()
    ) ?? null
  );
}

function subdomainsRuleSupersedesDomainForUrl(url, rules) {
  return Boolean(findSubdomainsRuleForUrl(url, rules));
}

function findRuleForScope(url, rules, scope) {
  if (!url || !Array.isArray(rules)) return null;
  if (scope === "path" && !pathRuleDiffersFromDomain(url)) return null;
  if (scope === "domain" && subdomainsRuleSupersedesDomainForUrl(url, rules)) return null;

  const { pattern } = urlToRule(url, scope);
  return (
    rules.find(
      (rule) => rule.enabled && rule.pattern.toLowerCase() === pattern.toLowerCase()
    ) ?? null
  );
}

function resolveAutoDelete(url, settings, options = {}) {
  const activeRules = getActiveRules(settings.autoDeleteRules);
  const matched = activeRules.some((rule) => matchesRule(url, rule.pattern));
  const mode = settings.autoDeleteMode === "whitelist" ? "whitelist" : "blacklist";

  let decision;

  if (mode === "whitelist") {
    if (activeRules.length === 0) {
      decision = { mode, matched, willDelete: false, reason: "empty-whitelist" };
    } else {
      decision = {
        mode,
        matched,
        willDelete: !matched,
        reason: matched ? "whitelisted" : "not-whitelisted"
      };
    }
  } else {
    decision = {
      mode,
      matched,
      willDelete: matched,
      reason: matched ? "blacklisted" : "not-listed"
    };
  }

  if (options.isNsfw?.(url)) {
    if (mode === "whitelist" && matched && !decision.willDelete) {
      return decision;
    }

    return {
      ...decision,
      matched: true,
      willDelete: true,
      reason: "nsfw",
      nsfw: true
    };
  }

  return decision;
}
