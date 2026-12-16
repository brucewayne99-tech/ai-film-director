const sizes = (portrait, landscape, square) => ({ '9:16': portrait, '16:9': landscape, '1:1': square });
const qwen = sizes('768*1360', '1360*768', '1024*1024');
const gpt = sizes('1024x1536', '1536x1024', '1024x1024');

// لإضافة موديل: سطر جديد بمعرّفه من icreat.ai وشكل الطلب تبعه
export const MODELS = {
  'google/gemini-3-1-flash-image/text-to-image': (aspect) => ({ aspect_ratio: aspect, image_size: '1K' }),
  'aliyun/qwen-image-2-1-turbo': (aspect) => ({ size: qwen[aspect] }),
  'aliyun/qwen-image-2-1-pro': (aspect) => ({ size: qwen[aspect] }),
  'openai/gpt-image-2': (aspect) => ({ size: gpt[aspect], quality: 'high' }),
};

export function buildImage(input) {
  const model = String(input.model ?? '');
  const prompt = String(input.prompt ?? '').trim();
  const aspect = ['9:16', '16:9', '1:1'].includes(input.aspect) ? input.aspect : '9:16';
  if (!Object.hasOwn(MODELS, model)) throw new Error('الموديل مش مدعوم');
  if (!prompt) throw new Error('اكتب البرومبت');
  if (prompt.length > 8192) throw new Error('البرومبت طويل كثير');
  // البرومبت بيتبعت زي ما كتبه المستخدم، بدون أي إعادة صياغة
  return { path: model, body: { prompt, ...MODELS[model](aspect) } };
}
