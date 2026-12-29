import fs from 'node:fs';
import path from 'node:path';

const input = process.argv[2];
const output = process.argv[3] || 'public/vendor/twintail/twintail-v5.6.31.embedded.js';
if (!input) {
  console.error('Usage: node scripts/patch-twintail-embedded.mjs <twin-tail-plugin.json> [output.js]');
  process.exit(2);
}

const sourceJson = JSON.parse(fs.readFileSync(input, 'utf8'));
if (typeof sourceJson.content !== 'string' || !sourceJson.content.includes('function prepareRequest(')) {
  throw new Error('Input is not the expected TwinTail userscript JSON (content/prepareRequest missing)');
}
let source = sourceJson.content.replace(/\r\n/g, '\n');

const patches = [
  ['    function hostWindows() {\n        const chain = [];',
   `    function hostWindows() {
        try {
            if (window.__TWINTAIL_EMBEDDED_HOST__?.mode === 'embedded') return [window];
        } catch (_) {}
        const chain = [];`],
  ['    function settingsStorage() {\n        try {',
   `    function embeddedHost() {
        try {
            const host = window.__TWINTAIL_EMBEDDED_HOST__;
            return host && host.mode === 'embedded' ? host : null;
        } catch (_) { return null; }
    }

    function settingsStorage() {
        const embedded = embeddedHost();
        if (embedded?.storage && typeof embedded.storage.getItem === 'function'
            && typeof embedded.storage.setItem === 'function') return embedded.storage;
        try {`],
  ['    function readBackendStore() {\n        const pair = resolveBackendContext();',
   '    function readBackendStore() {\n        if (embeddedHost()) return null;\n        const pair = resolveBackendContext();'],
  ['    function readScriptDataStore() {\n        const api = resolveScriptVariableApi();',
   '    function readScriptDataStore() {\n        if (embeddedHost()) return null;\n        const api = resolveScriptVariableApi();'],
  ['    function exposeApi() {\n        const host = rootWindow();',
   '    function exposeApi() {\n        const host = embeddedHost() ? window : rootWindow();'],
  ['    function readLiveChatMessages() {\n        const pools = [];',
   `    function readLiveChatMessages() {
        const embedded = embeddedHost();
        if (embedded) {
            try {
                const supplied = embedded.getChatMessages?.();
                return Array.isArray(supplied) ? supplied : [];
            } catch (_) { return []; }
        }
        const pools = [];`],
  ['    function resolveStContext() {\n        for (const win of hostWindows()) {',
   `    function resolveStContext() {
        const embedded = embeddedHost();
        if (embedded) {
            try { return embedded.getContext?.() || null; } catch (_) { return null; }
        }
        for (const win of hostWindows()) {`],
  ['    function syncSliceToBackend(slice, value, updatedAt = Date.now()) {\n        if (!runtime.localSliceUpdatedAt',
   '    function syncSliceToBackend(slice, value, updatedAt = Date.now()) {\n        if (embeddedHost()) return false;\n        if (!runtime.localSliceUpdatedAt'],
  [`        if (!lrlDryCollectOnly) {
            normalizeModes();
            syncStPostProcessingForToolTransport();
        }`,
   `        if (!lrlDryCollectOnly) {
            normalizeModes();
            if (!embeddedHost()) syncStPostProcessingForToolTransport();
        }`],
  ['    function syncFetchInstallation() {\n        if (runtime.disposed) return false;',
   `    function syncFetchInstallation() {
        // Embedded yuedu mode owns provider transport; never install the userscript fetch interceptor.
        if (embeddedHost()) return false;
        if (runtime.disposed) return false;`],
  ['    function syncStPostProcessingForToolTransport() {\n        try {',
   `    function syncStPostProcessingForToolTransport() {
        // SillyTavern settings and DOM controls do not exist in the embedded yuedu host.
        if (embeddedHost()) return false;
        try {`],
  ['    function autoEnsureCompanionTavernRegex() {\n        try {',
   '    function autoEnsureCompanionTavernRegex() {\n        if (embeddedHost()) return false;\n        try {'],
  ['    function syncLauncherAppearance() {\n        const btn = runtime.launcher;',
   '    function syncLauncherAppearance() {\n        if (embeddedHost()) return false;\n        const btn = runtime.launcher;'],
  ['    function updateFabStatus() {\n        const el = runtime.panel?.querySelector?.(\'[data-role="fabStatus"]\');',
   '    function updateFabStatus() {\n        if (embeddedHost()) return false;\n        const el = runtime.panel?.querySelector?.(\'[data-role="fabStatus"]\');'],
  ['    function syncLauncherEntries(options = {}) {\n        if (runtime.settings.entryFloatingEnabled !== false) {',
   '    function syncLauncherEntries(options = {}) {\n        if (embeddedHost()) return false;\n        if (runtime.settings.entryFloatingEnabled !== false) {'],
  ['    function syncConfigPanel() {\n        syncLauncherAppearance();',
   '    function syncConfigPanel() {\n        if (embeddedHost()) return false;\n        syncLauncherAppearance();'],
  ['        const res = applySchemaSetting(\'uiTheme\', preset.id, { ...options, updateFab: true, notice: `界面主题已切换为「${preset.name}」` });\n        stopAllUiThemeFx();',
   '        const res = applySchemaSetting(\'uiTheme\', preset.id, { ...options, updateFab: true, notice: `界面主题已切换为「${preset.name}」` });\n        if (embeddedHost()) return res;\n        stopAllUiThemeFx();'],
  ['        before: v => {\n            if (!v) {\n                stopAllUiThemeFx();',
   '        before: v => {\n            if (embeddedHost()) return;\n            if (!v) {\n                stopAllUiThemeFx();'],
  ['    function openConfigPanel() {\n        if (!mountConfigPanel()) return false;',
   '    function openConfigPanel() {\n        if (embeddedHost()) return false;\n        if (!mountConfigPanel()) return false;'],
  ['    function init() {\n        const host = rootWindow();',
   `    function initEmbedded() {
        const host = embeddedHost();
        if (!host) throw new Error('TwinTail embedded host adapter is missing');
        if (!host.storage || typeof host.storage.getItem !== 'function' || typeof host.storage.setItem !== 'function') {
            throw new Error('TwinTail embedded storage must implement getItem/setItem');
        }
        runtime.embeddedMode = true;
        loadSettings();
        loadPaddingLibrary();
        try { loadRunHistory(); } catch (err) { console.warn(\`[\${SCRIPT_NAME}] 读取请求日志失败\`, err); }
        exposeApi();
        return true;
    }

    function init() {
        if (embeddedHost()) return initEmbedded();
        const host = rootWindow();`],
];

for (const [before, after] of patches) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(`Expected one patch anchor, found ${count}: ${before.slice(0, 90)}`);
  source = source.replace(before, after);
}

const header = [
  '/*',
  ' * TwinTail v5.6.31 embedded build for yuedu.',
  ' * Upstream userscript logic preserved with an opt-in embedded host branch.',
  ' * Ordinary userscript startup remains unchanged.',
  ' * Source: https://github.com/wslzwliao/yuedu/blob/twintail-source-review/-_v5.6.31.json',
  ' */',
  '',
].join('\n');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, header + source, 'utf8');
console.log(`Patched TwinTail embedded build written to ${output}`);
