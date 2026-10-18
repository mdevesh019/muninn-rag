import type { DomainConfig } from "@/core/domain";

import { secDomain } from "./sec-10k";

// The only place app code picks a domain (PLAN.md §2).
export const registry: Record<string, DomainConfig> = {
  "sec-10k": secDomain,
};

/** The domain registered as `id`; throws a readable error listing the known ids. */
export function getDomain(id: string): DomainConfig {
  const domain = registry[id];
  if (!domain) {
    throw new Error(`Unknown domain "${id}". Known domains: ${Object.keys(registry).join(", ")}`);
  }
  return domain;
}
