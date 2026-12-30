import type { AiFallbackEndpoint, AiProtocol, ImageRoutingMode, OpenAiConfig } from '../types';

export interface AiEndpointTarget {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  priority: number;
}

let roundRobinCursor = 0;

function getCandidates(config: OpenAiConfig): AiEndpointTarget[] {
  const primary: AiEndpointTarget = {
    id: '__primary__',
    name: '当前 AI 接口',
    protocol: config.protocol || 'openai',
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    priority: config.aiPriority ?? 10,
  };
  const fallbacks = (config.aiFallbackEndpoints || [])
    .filter((endpoint) =>
      endpoint.enabled &&
      endpoint.rotationEnabled !== false &&
      endpoint.baseUrl.trim() &&
      endpoint.model.trim()
    )
    .map((endpoint: AiFallbackEndpoint) => ({
      id: endpoint.id,
      name: endpoint.name,
      protocol: endpoint.protocol,
      baseUrl: endpoint.baseUrl,
      apiKey: endpoint.apiKey,
      model: endpoint.model,
      priority: endpoint.priority,
    }));
  return [
    ...(primary.baseUrl.trim() && primary.model.trim() ? [primary] : []),
    ...fallbacks,
  ];
}

function orderCandidates(
  candidates: AiEndpointTarget[],
  mode: ImageRoutingMode | undefined
): AiEndpointTarget[] {
  if (mode === 'single') return candidates.filter((item) => item.id === '__primary__').slice(0, 1);
  if (mode === 'random') {
    const shuffled = [...candidates];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }
  if (mode === 'round-robin') {
    if (candidates.length <= 1) return candidates;
    const start = roundRobinCursor % candidates.length;
    roundRobinCursor += 1;
    return [...candidates.slice(start), ...candidates.slice(0, start)];
  }
  return [...candidates].sort((a, b) => a.priority - b.priority);
}

const FAILOVER_STATUSES = new Set([401, 403, 404, 408, 429, 500, 502, 503, 504]);

/**
 * Sends one prompt-extraction request through the configured AI endpoint pool.
 * Only explicit HTTP failures trigger failover; ambiguous network failures are not
 * retried because the upstream provider may already have accepted the request.
 */
export async function fetchAiWithRotation(
  config: OpenAiConfig,
  buildBody: (endpoint: AiEndpointTarget) => Record<string, unknown>,
  logSource: string
): Promise<{ response: Response; endpoint: AiEndpointTarget }> {
  const candidates = orderCandidates(getCandidates(config), config.aiRoutingMode || 'priority');
  if (candidates.length === 0) {
    throw new Error('没有可用的 AI 提炼接口，请检查当前接口或轮换接口配置');
  }

  for (let index = 0; index < candidates.length; index += 1) {
    const endpoint = candidates[index];
    const response = await fetch('/api/proxy/openai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-log-source': encodeURIComponent(logSource),
      },
      body: JSON.stringify(buildBody(endpoint)),
    });
    if (response.ok || !FAILOVER_STATUSES.has(response.status) || index === candidates.length - 1) {
      return { response, endpoint };
    }
    try {
      await response.body?.cancel();
    } catch {
      // The response is already discarded; proceed to the next configured endpoint.
    }
  }

  throw new Error('AI 接口轮换未能找到可用端点');
}
