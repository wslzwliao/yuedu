# Plugin capability migration

This document describes the reader-side implementation in this branch. It distinguishes implemented behavior from host-specific or intentionally excluded behavior.

## Request and provider pipeline

The existing /api/proxy/openai route remains as a compatibility entry point. The selected provider protocol is sent as protocol and normalized by src/lib/providerProtocols.ts.

Supported protocols:

- openai: Chat Completions (/v1/chat/completions)
- responses: OpenAI Responses (/v1/responses)
- gemini: native Gemini generateContent
- anthropic: native Anthropic Messages (/v1/messages)

ConfigView persists the protocol alongside the existing base URL, key and model. Model-list discovery supports OpenAI-compatible, Gemini and Anthropic model-list endpoints; some third-party relays may not expose these endpoints.

Suggested Base URLs: OpenAI Chat Completions / Responses use https://api.openai.com/v1; Gemini uses https://generativelanguage.googleapis.com/v1beta; Anthropic uses https://api.anthropic.com.

The adapters preserve system/developer messages, text and supported image parts, and historical function/tool-call messages. The audit sanitizer scans text segments inside multimodal messages; the legacy plain-text proxy remains scoped to plain string messages. Provider responses are normalized by requestPipeline.ts; common tool-call envelopes and provider finish reasons are recognized. API keys are passed only in request headers and are not added to run history.

## Response completeness

- Responses ending with a provider max-token/length finish reason are retried with a larger token budget, within the existing retry limit.
- Empty responses continue to use the existing retry behavior.
- responseRecovery.ts removes known internal helper tail blocks and closes JSON only when the truncated structure can be parsed after closure.
- Prompt and character JSON parsers use the same truncated-JSON recovery helper.
- Tool-call responses are returned as structured toolCalls instead of being treated as empty text; structurally recoverable truncated JSON arguments are closed before return.
- The route remains non-streaming. SSE delta assembly and incremental partial tool-argument recovery are not implemented in this branch.

## Character continuity memory

characterMemory.ts stores per-book records keyed by bookId + characterId, separate from the existing editable character cards.

- Records contain aliases, appearance, personality, history, current status, first/last chapter, lock state and bounded revisions.
- Automatic prompt extraction and manual character extraction both update the memory store.
- Relevant memories are inserted into extraction context.
- The character settings page exposes the memory records and lock/delete controls.
- Deleting a book also deletes its continuity memories.

Locked records retain their memory fields when a new extraction is applied. Existing character cards remain the canonical editable identity records.

## Run history

runHistory.ts persists bounded task records in localStorage. Prompt extraction and image generation create records; success and failure update them. The Logs page has a separate Task History view with filters, input/output previews and error details. The app marks leftover pending/running records as interrupted once during startup; ordinary refreshes do not change active records.

## Existing modules reused

- auditFilterReaderAdapter.ts, auditFilter.ts, auditFilterLexicon.ts and plainTextProxy.js remain the existing audit/text-processing path.
- promptSecurity.ts remains the prompt-injection isolation layer.
- Existing character extraction, prompt parsing, IndexedDB and server API logs are extended rather than replaced.

## Deliberate exclusions

The migration does not add prompt generators or request transformations intended to bypass a model provider's safety/content policy, nor does it rewrite system prompts to disable provider restrictions. Host-specific SillyTavern world-book, regex, chat-floor and session APIs are not copied; their reader-relevant context is represented through book/chapter/character data instead.

## Validation

The branch workflow runs TypeScript checking, production build, migration regression tests, prompt-security tests, audit-core tests and core tests.
