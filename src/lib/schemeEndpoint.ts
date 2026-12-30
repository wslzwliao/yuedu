import type { ImageEndpoint, ImageScheme } from '../types';

/**
 * Resolve the endpoint assigned to a style scheme.
 * A configured scheme endpoint is a strict binding: if it is missing, disabled,
 * or has no URL, return undefined instead of silently borrowing another endpoint.
 * Schemes without a binding follow the caller's preferred endpoint, then the
 * first enabled endpoint.
 */
export function resolveSchemeEndpoint(
  scheme: Pick<ImageScheme, 'endpointId'> | undefined,
  endpoints: ImageEndpoint[],
  preferredEndpointId?: string
): ImageEndpoint | undefined {
  const isUsable = (endpoint: ImageEndpoint | undefined): endpoint is ImageEndpoint =>
    Boolean(endpoint && endpoint.enabled && endpoint.url.trim());

  if (scheme?.endpointId?.trim()) {
    return endpoints.find((endpoint) => endpoint.id === scheme.endpointId && isUsable(endpoint));
  }

  const preferred = endpoints.find(
    (endpoint) => endpoint.id === preferredEndpointId && isUsable(endpoint)
  );
  return preferred || endpoints.find(isUsable);
}
