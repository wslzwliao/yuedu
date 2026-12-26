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

export function filterPlainText(input: string, options?: PlainTextFilterOptions): PlainTextFilterResult;
export function restorePlainText(input: string, resultOrPlan?: unknown, options?: PlainTextFilterOptions): string;
export function maskSensitiveTerms(input: string, options?: PlainTextFilterOptions): string;
export function clearShushanSessionCache(sessionKey?: string): void;
