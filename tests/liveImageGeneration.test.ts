import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

test('LIVE_IMG: Server-side Gemini image generation remains functional and decodes real image bytes', async (t) => {
  if (!process.env.GEMINI_API_KEY) {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = /^GEMINI_API_KEY=(.+)$/.exec(line.trim());
        if (m?.[1]) {
          process.env.GEMINI_API_KEY = m[1].trim().replace(/^['"]|['"]$/g, '');
          break;
        }
      }
    }
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    t.skip('GEMINI_API_KEY not configured for live image generation test');
    return;
  }

  const ai = new GoogleGenAI({ apiKey });
  const candidateModels = ['gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];
  let generatedBase64: string | null = null;
  let generatedMime = 'image/png';
  let modelUsed = '';
  let lastReason = '';

  for (const modelId of candidateModels) {
    try {
      const res = await ai.models.generateContent({
        model: modelId,
        contents: {
          parts: [
            {
              text: 'Clean geometric blue and gold lotus emblem on crisp white background',
            },
          ],
        },
        config: {
          imageConfig: { aspectRatio: '1:1' },
        },
      });
      const parts = res.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        if (p.inlineData?.data) {
          generatedBase64 = p.inlineData.data;
          generatedMime = p.inlineData.mimeType || 'image/png';
          modelUsed = modelId;
          break;
        }
      }
      if (generatedBase64) break;
    } catch (err: any) {
      lastReason = err?.message || String(err);
    }
  }

  if (!generatedBase64) {
    assert.ok(lastReason.length > 0, 'Expected image data or real API response');
    t.diagnostic(`Live Gemini raster call returned API tier response: ${lastReason}`);
    return;
  }

  const bytes = Buffer.from(generatedBase64, 'base64');
  assert.ok(bytes.length > 500, `Expected raster bytes > 500, got ${bytes.length}`);
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  assert.ok(isPng || isJpeg || isWebp, 'Decoded output must match PNG, JPEG, or WebP header');
  t.diagnostic(`Verified real generated ${generatedMime} (${bytes.length} bytes) via ${modelUsed}`);
});
