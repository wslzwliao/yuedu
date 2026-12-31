import type { ApiLogOutcome } from '../types';

/**
 * Forward compact feature diagnostics to the built-in API log panel.
 * Never pass novel text, full prompts, model reasoning, or credentials here.
 */
export function recordClientDiagnostic(input: {
  source: string;
  stage: string;
  outcome?: ApiLogOutcome;
  summary: string;
  detail?: string;
  requestId?: string;
  bookId?: string;
  chapterId?: string;
  model?: string;
}) {
  const detail = [
    input.stage ? '阶段: ' + input.stage : '',
    input.requestId ? '任务: ' + input.requestId : '',
    input.bookId ? '书籍: ' + input.bookId : '',
    input.chapterId ? '章节: ' + input.chapterId : '',
    input.detail || '',
  ].filter(Boolean).join(' · ');
  void fetch('/api/proxy/logs/client', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'plugin',
      action: 'diagnostic',
      method: 'CLIENT',
      target: '(本地功能)',
      outcome: input.outcome || 'success',
      source: input.source,
      summary: input.summary,
      detail,
      model: input.model,
    }),
  }).catch(() => {
    // Diagnostics must never interrupt reading, generation, or persistence.
  });
}
