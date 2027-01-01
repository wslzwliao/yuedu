import type { ImageEndpoint, ImageScheme } from '../types';

/**
 * Resolve the endpoint assigned to a style scheme.
 * Keep a usable explicit binding as the first choice. If that endpoint was
 * removed, disabled, or lost its URL, recover gracefully by trying the caller's
 * preferred endpoint and then the first usable endpoint. This does not mutate
 * the scheme's saved endpointId, so restoring the original endpoint restores
 * the original preference automatically.
 */
export function resolveSchemeEndpoint(
  scheme: Pick<ImageScheme, 'endpointId'> | undefined,
  endpoints: ImageEndpoint[],
  preferredEndpointId?: string
): ImageEndpoint | undefined {
  const isUsable = (endpoint: ImageEndpoint | undefined): endpoint is ImageEndpoint =>
    Boolean(endpoint && endpoint.enabled && endpoint.url.trim());

  const bound = scheme?.endpointId?.trim()
    ? endpoints.find((endpoint) => endpoint.id === scheme.endpointId && isUsable(endpoint))
    : undefined;
  if (bound) return bound;

  const preferred = endpoints.find(
    (endpoint) => endpoint.id === preferredEndpointId && isUsable(endpoint)
  );
  return preferred || endpoints.find(isUsable);
}
