/**
 * Validate whether an image endpoint can preserve NovelAI native character slots.
 * TwinTail frames may contain per-character captions and coordinates; never silently drop them.
 */
export function validateNativeCharacterSlotCompatibility(
  payloadFormat: string,
  model: string,
  charCaptions: unknown,
): string | null {
  if (!Array.isArray(charCaptions) || charCaptions.length === 0) return null;
  if (payloadFormat !== 'novelai') {
    return '当前生图端点格式不支持 NovelAI 原生角色槽位。请将端点格式切换为 NovelAI 兼容格式，或移除本帧角色槽位后重试。';
  }
  const normalizedModel = String(model || '');
  const supportsV4Slots =
    normalizedModel.includes('nai-diffusion-4') ||
    normalizedModel.includes('nai-diffusion-5');
  if (!supportsV4Slots) {
    return '当前模型不支持 NovelAI V4/V5 原生角色槽位。请切换到 NovelAI 4/4.5/5 模型后重试。';
  }
  return null;
}
