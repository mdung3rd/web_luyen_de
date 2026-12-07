import type JSZip from 'jszip';
import type { ExtractedImageAsset } from '../types/ai';

export interface ImageExtractHelpers {
  compressImage: (blob: Blob, maxSide?: number, quality?: number) => Promise<string>;
  sha256: (data: string) => Promise<string>;
}

const IMAGE_FILE_REGEX = /\.(png|jpe?g|webp|gif|bmp)$/i;

export function filterRepeatedLogoAssets(
  assets: ExtractedImageAsset[],
  repeatThreshold = 2,
  maxAssets = 12,
): ExtractedImageAsset[] {
  const counts = new Map<string, number>();
  for (const asset of assets) {
    counts.set(asset.sha256, (counts.get(asset.sha256) ?? 0) + 1);
  }

  const seen = new Set<string>();
  const kept: ExtractedImageAsset[] = [];

  for (const asset of assets) {
    const freq = counts.get(asset.sha256) ?? 0;
    if (freq >= repeatThreshold) continue;
    if (seen.has(asset.sha256)) continue;
    seen.add(asset.sha256);
    kept.push(asset);
    if (kept.length >= maxAssets) break;
  }

  return kept.map((asset, idx) => ({
    ...asset,
    id: `IMG_${idx + 1}`,
  }));
}

function pickCaptionHint(text: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && !/^\[(?:Trang|Slide)\s+\d+\]$/i.test(l));
  const figureLine = lines.find((l) =>
    /^(?:hình|sơ đồ|bản đồ|biểu đồ|bảng|fig\.?|figure)\b/i.test(l),
  );
  return (figureLine || lines[0] || '').slice(0, 120);
}

export async function extractImagesFromDocxZip(
  zip: JSZip,
  fileName: string,
  helpers: ImageExtractHelpers,
): Promise<ExtractedImageAsset[]> {
  const mediaNames = Object.keys(zip.files)
    .filter((name) => name.startsWith('word/media/') && IMAGE_FILE_REGEX.test(name))
    .sort();

  const raw: ExtractedImageAsset[] = [];
  for (let i = 0; i < mediaNames.length && raw.length < 24; i += 1) {
    try {
      const entry = zip.file(mediaNames[i]);
      if (!entry) continue;
      const bytes = await entry.async('uint8array');
      if (bytes.byteLength < 3500) continue; // skip tiny icons/bullets
      const ext = mediaNames[i].split('.').pop()?.toLowerCase() ?? 'png';
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
      const copied = new Uint8Array(bytes.byteLength);
      copied.set(bytes);
      const blob = new Blob([copied.buffer], { type: mime });
      const dataUrl = await helpers.compressImage(blob, 900, 0.72);
      const sha256 = await helpers.sha256(dataUrl);
      raw.push({
        id: `raw-${i + 1}`,
        label: `${fileName} — Hình ${i + 1}`,
        dataUrl,
        sha256,
        captionHint: `Hình minh họa ${i + 1} trong ${fileName}`,
      });
    } catch {
      // Skip unsupported image formats like .emf/.wmf safely
    }
  }

  return filterRepeatedLogoAssets(raw, 2, 12);
}

export async function extractImagesFromPptxZip(
  zip: JSZip,
  fileName: string,
  slideTexts: Map<number, string>,
  helpers: ImageExtractHelpers,
): Promise<ExtractedImageAsset[]> {
  const relEntries = Object.keys(zip.files)
    .map((name) => {
      const m = name.match(/^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/);
      return m ? { name, slideNumber: Number(m[1]) } : null;
    })
    .filter((x): x is { name: string; slideNumber: number } => x !== null)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  const raw: ExtractedImageAsset[] = [];
  const parser = new DOMParser();

  for (const rel of relEntries) {
    try {
      const xml = await zip.file(rel.name)!.async('text');
      const doc = parser.parseFromString(xml, 'application/xml');
      const relNodes = Array.from(doc.getElementsByTagName('Relationship'));

      for (const node of relNodes) {
        const target = node.getAttribute('Target') ?? '';
        if (!IMAGE_FILE_REGEX.test(target)) continue;
        const normalizedPath = target.replace(/^\.\.\//, 'ppt/');
        const mediaEntry = zip.file(normalizedPath);
        if (!mediaEntry) continue;
        const bytes = await mediaEntry.async('uint8array');
        if (bytes.byteLength < 3500) continue;
        const ext = normalizedPath.split('.').pop()?.toLowerCase() ?? 'png';
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
        const copied = new Uint8Array(bytes.byteLength);
        copied.set(bytes);
        const blob = new Blob([copied.buffer], { type: mime });
        const dataUrl = await helpers.compressImage(blob, 900, 0.72);
        const sha256 = await helpers.sha256(dataUrl);
        raw.push({
          id: `slide-${rel.slideNumber}-${raw.length + 1}`,
          label: `Slide ${rel.slideNumber} — ${fileName}`,
          pageOrSlide: `Slide ${rel.slideNumber}`,
          captionHint: pickCaptionHint(slideTexts.get(rel.slideNumber) ?? ''),
          dataUrl,
          sha256,
        });
      }
    } catch {
      // Continue safely on malformed slide rels
    }
  }

  return filterRepeatedLogoAssets(raw, 2, 12);
}

interface PdfImageObjectLike {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
  kind?: number;
}

export async function extractImagesFromPdfPage(
  page: {
    getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
    objs: { has: (name: string) => boolean; get: (name: string) => unknown };
  },
  pageNumber: number,
  pdfjsOPS: Record<string, number>,
  pageTextHint: string,
  fileName: string,
  helpers: ImageExtractHelpers,
): Promise<ExtractedImageAsset[]> {
  const results: ExtractedImageAsset[] = [];

  try {
    const opList = await page.getOperatorList();
    const paintOp = pdfjsOPS.paintImageXObject;
    const paintRepeatOp = pdfjsOPS.paintImageXObjectRepeat;
    const imageNames = new Set<string>();

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      if (fn === paintOp || fn === paintRepeatOp) {
        const arg = opList.argsArray[i]?.[0];
        if (typeof arg === 'string') imageNames.add(arg);
      }
    }

    for (const name of imageNames) {
      if (!page.objs.has(name)) continue;
      let imgObj: PdfImageObjectLike | null = null;
      try {
        imgObj = page.objs.get(name) as PdfImageObjectLike | null;
      } catch {
        continue;
      }
      if (!imgObj || !imgObj.width || !imgObj.height) continue;
      // Skip tiny header logos, icons, and decorative strips
      if (imgObj.width < 160 || imgObj.height < 130) continue;
      const aspect = imgObj.width / imgObj.height;
      if (aspect > 6 || aspect < 0.16) continue;

      const scale = Math.min(1, 900 / Math.max(imgObj.width, imgObj.height));
      const w = Math.max(1, Math.round(imgObj.width * scale));
      const h = Math.max(1, Math.round(imgObj.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      if (imgObj.bitmap) {
        ctx.drawImage(imgObj.bitmap, 0, 0, w, h);
      } else if (imgObj.data) {
        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = imgObj.width;
        srcCanvas.height = imgObj.height;
        const srcCtx = srcCanvas.getContext('2d');
        if (!srcCtx) continue;

        const pixelCount = imgObj.width * imgObj.height;
        const rgba = new Uint8ClampedArray(pixelCount * 4);
        const src = imgObj.data;

        if (src.length === pixelCount * 4) {
          rgba.set(src);
        } else if (src.length === pixelCount * 3) {
          for (let p = 0, q = 0; p < src.length; p += 3, q += 4) {
            rgba[q] = src[p];
            rgba[q + 1] = src[p + 1];
            rgba[q + 2] = src[p + 2];
            rgba[q + 3] = 255;
          }
        } else if (src.length === pixelCount) {
          for (let p = 0, q = 0; p < src.length; p += 1, q += 4) {
            rgba[q] = src[p];
            rgba[q + 1] = src[p];
            rgba[q + 2] = src[p];
            rgba[q + 3] = 255;
          }
        } else {
          continue;
        }

        srcCtx.putImageData(new ImageData(rgba, imgObj.width, imgObj.height), 0, 0);
        ctx.drawImage(srcCanvas, 0, 0, w, h);
      } else {
        continue;
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const sha256 = await helpers.sha256(dataUrl);
      results.push({
        id: `pdf-p${pageNumber}-${results.length + 1}`,
        label: `Trang ${pageNumber} — ${fileName}`,
        pageOrSlide: `Trang ${pageNumber}`,
        captionHint: pickCaptionHint(pageTextHint),
        dataUrl,
        sha256,
      });
    }
  } catch {
    // Gracefully skip pages whose image XObjects cannot be decoded
  }

  return results;
}
