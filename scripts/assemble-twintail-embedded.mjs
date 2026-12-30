import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const sourceDir = path.join(root, 'vendor/twintail/source');
const output = path.join(root, 'public/vendor/twintail/twintail-v5.6.31.embedded.js');
const partNames = Array.from({ length: 8 }, (_, i) =>
  `part-${String(i + 1).padStart(2, '0')}.txt`
);

const chunks = partNames.map((name) => {
  const file = path.join(sourceDir, name);
  if (!fs.existsSync(file)) throw new Error(`Missing TwinTail source chunk: ${file}`);
  return fs.readFileSync(file, 'utf8');
});
const source = chunks.join('').replace(/\r\n/g, '\n');
if (!source.startsWith('/* TwinTail v5.6.31 yuedu embedded build')
  || !source.includes('function initEmbedded()')
  || !source.includes('function prepareRequest(')
  || !source.includes('setPluginEnabled,')
  || !source.includes('setExternalPluginEnabled,')
  || !source.includes('setPluginLrlEnabled,')
  || !source.includes('setPluginLrlScope,')
  || !source.includes('setPluginEscapeSync,')
  || !source.includes('body.__yueduGoogleNativeBridge === true')
  || !source.includes('bodyObj.__yueduGoogleNativeBridge === true')
  || !source.includes('bodyObj.__yueduGoogleNativeBridge !== true')
  || !source.includes('function syncFetchInstallation() {\n        // Embedded yuedu mode owns provider transport; never install the userscript fetch interceptor.')
  || !source.includes('function syncStPostProcessingForToolTransport() {\n        // SillyTavern settings and DOM controls do not exist in the embedded yuedu host.')
  || !source.includes('function autoEnsureCompanionTavernRegex() {\n        if (embeddedHost()) return false;')
  || !source.includes('function syncLauncherAppearance() {\n        if (embeddedHost()) return false;')
  || !source.includes('function updateFabStatus() {\n        if (embeddedHost()) return false;')
  || !source.includes('function syncLauncherEntries(options = {}) {\n        if (embeddedHost()) return false;')
  || !source.includes('function syncConfigPanel() {\n        if (embeddedHost()) return false;')
  || !source.includes('function openConfigPanel() {\n        if (embeddedHost()) return false;')
  || !source.includes("const res = applySchemaSetting('uiTheme', preset.id, { ...options, updateFab: true, notice: `界面主题已切换为「${preset.name}」` });\n        if (embeddedHost()) return res;")
  || !source.includes('before: v => {\n            if (embeddedHost()) return;\n            if (!v) {\n                stopAllUiThemeFx();')) {
  throw new Error('Assembled TwinTail source failed integrity checks');
}
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, source, 'utf8');
console.log(`Assembled ${chunks.length} TwinTail source chunks (${source.length} chars): ${output}`);
