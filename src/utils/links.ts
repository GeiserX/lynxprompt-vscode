import { LinkMapping } from "../types";

/**
 * Whether a link can be to a blueprint of `server`. Links from earlier
 * versions name no server, so they match any; a push asks before it uses one.
 */
export function isLinkTo(server: string | undefined, link: LinkMapping): boolean {
  return !link.server || link.server === server;
}
