export interface PlainTextFilterOptions {
  charName?: string;
  userName?: string;
  sessionKey?: string;
  forceNsfwSignal?: boolean;
  skipEnGateway?: boolean;
  decodeCompact?: boolean;
  restoreZhuyin?: boolean;
  legacyCharHeuristic?: boolean;
  stripBrailleBlank?: boolean;
}

export interface PlainTextFilterResult {
  text: string;
  changed: boolean;
  sanitizationHits: number;
  nsfwMasked: boolean;
  restorePlan: unknown;
  forwardAgeMap: Map<number, number>;
  cacheSig: string;
}

export interface ProxyLexiconBuckets {
  readonly minorStrict: readonly string[];
  readonly school: readonly string[];
  readonly identityWeak: readonly string[];
  readonly nsfwCore: readonly string[];
  readonly gatewayCjk: readonly string[];
  readonly gatewayEn: readonly string[];
  readonly contextual: readonly string[];
  readonly zhuyinExtra: readonly string[];
}

export function filterPlainText(input: string, options?: PlainTextFilterOptions): PlainTextFilterResult;
export function restorePlainText(input: string, resultOrPlan?: unknown, options?: PlainTextFilterOptions): string;
export function maskSensitiveTerms(input: string, options?: PlainTextFilterOptions): string;
export function getProxyLexiconBuckets(): ProxyLexiconBuckets;
export function clearShushanSessionCache(sessionKey?: string): void;
