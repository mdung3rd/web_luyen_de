import type { ExtractedImageAsset } from '../types/ai';
import {
  extractImagesFromDocxZip,
  extractImagesFromPdfPage,
  extractImagesFromPptxZip,
  filterRepeatedLogoAssets,
} from './docImageExtractor';
import {
  estimateTokenCount,
  normalizeExtractedText,
  stripRepeatedPdfLines,
} from './textOptimizer';

async function loadPdfJs() {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  return pdfjsLib;
}

export interface ImagePageInput {
  id: string;
  label: string;
  dataUrl: string;
  sha256: string;
}

export interface ParsedDocument {
  id: string;
  name: string;
  sizeBytes: number;
  kind: 'text' | 'word' | 'pdf' | 'spreadsheet' | 'slides' | 'image' | 'markup';
  extractedText: string;
  pendingImages: ImagePageInput[];
  extractedAssets: ExtractedImageAsset[];
  charCount: number;
  estimatedTokens: number;
  warnings: string[];
}

export const SUPPORTED_ACCEPT_ATTR =
  '.doc,.docx,.pdf,.xls,.xlsx,.ods,.csv,.tsv,.pptx,.html,.htm,.rtf,.txt,.md,.json,.xml,.yaml,.yml,.log,.png,.jpg,.jpeg,.webp,.bmp,.gif,.svg,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/html,application/rtf,text/rtf,text/plain,image/png,image/jpeg,image/webp,image/bmp,image/gif,image/svg+xml';

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'gif',
  'svg',
]);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'json',
  'xml',
  'yaml',
  'yml',
  'log',
]);

function bytesOf(data: string | Uint8Array): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

export async function computeSha256(data: string | Uint8Array): Promise<string> {
  const bytes = bytesOf(data);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const copied = new Uint8Array(bytes.byteLength);
      copied.set(bytes);
      const digest = await subtle.digest('SHA-256', copied.buffer);
      return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    } catch {
      // Fallback for environments where subtle.digest is unavailable.
    }
  }

  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể giải mã hình ảnh.'));
    };
    image.src = url;
  });
}

export async function compressImageBlobToDataUrl(
  blob: Blob,
  maxSide = 960,
  quality = 0.72,
): Promise<string> {
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let bitmap: ImageBitmap | undefined;

  if (typeof createImageBitmap === 'function') {
    bitmap = await createImageBitmap(blob);
    source = bitmap;
    width = bitmap.width;
    height = bitmap.height;
  } else {
    const image = await loadImage(blob);
    source = image;
    width = image.naturalWidth;
    height = image.naturalHeight;
  }

  if (!width || !height) {
    bitmap?.close();
    throw new Error('Hình ảnh không có kích thước hợp lệ.');
  }

  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap?.close();
    throw new Error('Không thể tạo canvas để xử lý hình ảnh.');
  }

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  bitmap?.close();
  return canvas.toDataURL('image/jpeg', quality);
}

function decodeText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function isReadableUnicodeCode(code: number): boolean {
  return (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0x00c0 && code <= 0x024f) ||
    (code >= 0x1e00 && code <= 0x1eff)
  );
}

function readableDocText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const runs: string[] = [];

  // Extract UTF-16LE Unicode segments (preserves Vietnamese diacritics in legacy .doc)
  let u16 = '';
  const flushU16 = () => {
    const cleaned = u16.replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 6 && /[a-zA-ZÀ-ỹ]/.test(cleaned)) runs.push(cleaned);
    u16 = '';
  };

  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (isReadableUnicodeCode(code)) {
      u16 += String.fromCharCode(code);
    } else {
      flushU16();
    }
  }
  flushU16();

  if (runs.join('\n').length >= 120) {
    return runs.join('\n');
  }

  let ascii = '';
  const asciiRuns: string[] = [];
  const flushAscii = () => {
    const cleaned = ascii.replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 4 && /[a-zA-Z]/.test(cleaned)) asciiRuns.push(cleaned);
    ascii = '';
  };

  for (const value of bytes) {
    if ((value >= 0x20 && value <= 0x7e) || value === 0x09 || value === 0x0a || value === 0x0d) {
      ascii += String.fromCharCode(value);
    } else {
      flushAscii();
    }
  }
  flushAscii();
  return asciiRuns.join('\n');
}

function decodeRtf(input: string): string {
  let output = '';
  let depth = 0;
  let skipGroupDepth: number | null = null;
  let unicodeFallback = 0;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (char === '{') {
      depth += 1;
      if (skipGroupDepth === null && /\\\*(?:\\[a-z]+)?\s*$/i.test(output)) {
        skipGroupDepth = depth;
      }
      continue;
    }
    if (char === '}') {
      if (skipGroupDepth === depth) skipGroupDepth = null;
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (skipGroupDepth !== null) continue;

    if (char === '\\') {
      const next = input[i + 1];
      if (next === '\\' || next === '{' || next === '}') {
        if (unicodeFallback > 0) unicodeFallback -= 1;
        else output += next;
        i += 1;
      } else if (next === "'") {
        const hex = input.slice(i + 2, i + 4);
        const code = Number.parseInt(hex, 16);
        if (unicodeFallback > 0) unicodeFallback -= 1;
        else if (Number.isFinite(code)) output += String.fromCharCode(code);
        i += 3;
      } else if (next === '~') {
        output += '\u00a0';
        i += 1;
      } else if (next === '-') {
        output += '\u00ad';
        i += 1;
      } else if (next === '_') {
        output += '\u2011';
        i += 1;
      } else if (next === '\n' || next === '\r') {
        i += 1;
      } else if (/[a-z]/i.test(next ?? '')) {
        let end = i + 1;
        while (end < input.length && /[a-z]/i.test(input[end])) end += 1;
        const word = input.slice(i + 1, end).toLowerCase();
        let number = '';
        if (input[end] === '-') {
          number += '-';
          end += 1;
        }
        while (end < input.length && /\d/.test(input[end])) {
          number += input[end];
          end += 1;
        }
        if (input[end] === ' ') end += 1;

        const n = number ? Number.parseInt(number, 10) : 0;
        if (word === 'u') {
          if (unicodeFallback > 0) unicodeFallback -= 1;
          else output += String.fromCharCode(n < 0 ? n + 65536 : n);
          unicodeFallback = 1;
        } else if (word === 'uc') {
          unicodeFallback = n;
        } else if (word === 'par' || word === 'line') {
          output += '\n';
        } else if (word === 'tab') {
          output += '\t';
        } else if (
          ['emdash', 'endash', 'bullet', 'lquote', 'rquote', 'ldblquote', 'rdblquote'].includes(
            word,
          )
        ) {
          output +=
            {
              emdash: '\u2014',
              endash: '\u2013',
              bullet: '\u2022',
              lquote: '\u2018',
              rquote: '\u2019',
              ldblquote: '\u201c',
              rdblquote: '\u201d',
            }[word] ?? '';
        }
        i = end - 1;
      } else if (next) {
        i += 1;
      }
      continue;
    }

    if (char === '\r' || char === '\n') continue;
    if (unicodeFallback > 0) {
      unicodeFallback -= 1;
      continue;
    }
    output += char;
  }

  return output.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function pdfPageText(items: unknown[]): string {
  const lines: Array<{ y: number; x: number; text: string }> = [];
  for (const item of items as Array<{ str?: string; transform?: number[] }>) {
    const text = item.str?.trim();
    if (!text) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    lines.push({ y, x, text });
  }

  lines.sort((a, b) => b.y - a.y || a.x - b.x);
  const grouped: Array<{ y: number; parts: Array<{ x: number; text: string }> }> = [];
  for (const item of lines) {
    let line = grouped.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, parts: [] };
      grouped.push(line);
    }
    line.parts.push({ x: item.x, text: item.text });
  }

  return grouped
    .map((line) =>
      line.parts
        .sort((a, b) => a.x - b.x)
        .map((part) => part.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n');
}

type PdfPageLike = Awaited<
  ReturnType<
    Awaited<ReturnType<Awaited<ReturnType<typeof loadPdfJs>>['getDocument']>['promise']>['getPage']
  >
>;

async function renderPdfPage(page: PdfPageLike): Promise<string> {
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(1.5, 1400 / Math.max(baseViewport.width, baseViewport.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Không thể tạo canvas để kết xuất trang PDF.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.78);
}

function extractXmlTextNodes(xmlDoc: Document): string {
  const byTag = Array.from(xmlDoc.getElementsByTagName('a:t'));
  const nodes =
    byTag.length > 0
      ? byTag
      : Array.from(
          xmlDoc.getElementsByTagNameNS(
            'http://schemas.openxmlformats.org/drawingml/2006/main',
            't',
          ),
        );
  return nodes
    .map((node) => node.textContent ?? '')
    .filter(Boolean)
    .join(' ');
}

function makeDocument(
  file: File,
  kind: ParsedDocument['kind'],
  extractedText: string,
  warnings: string[] = [],
  pendingImages: ImagePageInput[] = [],
  extractedAssets: ExtractedImageAsset[] = [],
): ParsedDocument {
  const text = normalizeExtractedText(extractedText);
  return {
    id: `${file.name}-${file.lastModified}-${file.size}-${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    sizeBytes: file.size,
    kind,
    extractedText: text,
    pendingImages,
    extractedAssets,
    charCount: text.length,
    estimatedTokens: estimateTokenCount(text),
    warnings,
  };
}

function unsupportedFormatError(): Error {
  return new Error(
    'Định dạng tệp chưa được hỗ trợ. Hỗ trợ: Word (.docx/.doc), PDF, Ảnh (.png/.jpg/.webp...), PowerPoint (.pptx), Excel (.xlsx/.xls/.csv), HTML, RTF, Text/Markdown/JSON.',
  );
}

export async function parseUploadedFile(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<ParsedDocument> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type.toLowerCase();
  const report = (message: string) => onProgress?.(message);
  const buffer = await file.arrayBuffer();

  const imageHelpers = {
    compressImage: compressImageBlobToDataUrl,
    sha256: computeSha256,
  };

  if (IMAGE_EXTENSIONS.has(extension) || mime.startsWith('image/')) {
    if (extension === 'svg' || mime === 'image/svg+xml') {
      const source = decodeText(buffer);
      const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
      if (parsed.querySelector('parsererror')) {
        throw new Error('Không thể phân tích tệp SVG.');
      }
      const svgBlob = new Blob([source], { type: 'image/svg+xml' });
      const dataUrl = await compressImageBlobToDataUrl(svgBlob);
      const sha256 = await computeSha256(dataUrl);
      return makeDocument(
        file,
        'image',
        '',
        [],
        [{ id: `${file.name}-image`, label: file.name, dataUrl, sha256 }],
        [{ id: 'IMG_1', label: file.name, captionHint: file.name, dataUrl, sha256 }],
      );
    }

    report(`Đang nén ảnh ${file.name}…`);
    const dataUrl = await compressImageBlobToDataUrl(file);
    const sha256 = await computeSha256(dataUrl);
    return makeDocument(
      file,
      'image',
      '',
      [],
      [{ id: `${file.name}-image`, label: file.name, dataUrl, sha256 }],
      [{ id: 'IMG_1', label: file.name, captionHint: file.name, dataUrl, sha256 }],
    );
  }

  if (extension === 'pdf' || mime === 'application/pdf') {
    report(`Đang phân tích PDF ${file.name}…`);
    const pdfjsLib = await loadPdfJs();
    const document = await pdfjsLib.getDocument({ data: buffer }).promise;
    const pageTexts: string[] = [];
    const pendingImages: ImagePageInput[] = [];
    const rawPdfAssets: ExtractedImageAsset[] = [];
    let scannedPages = 0;
    let totalChars = 0;

    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      report(`Đang đọc PDF ${file.name} (${pageNumber}/${document.numPages})…`);
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = pdfPageText(content.items as unknown[]);
      pageTexts.push(text.trim() ? `[Trang ${pageNumber}]\n${text}` : '');
      const count = text.replace(/\s/g, '').length;
      totalChars += count;

      if (count < 35) {
        scannedPages += 1;
        const dataUrl = await renderPdfPage(page);
        const sha256 = await computeSha256(dataUrl);
        pendingImages.push({
          id: `${file.name}-page-${pageNumber}`,
          label: `${file.name} — trang ${pageNumber}`,
          dataUrl,
          sha256,
        });
        rawPdfAssets.push({
          id: `pdf-scan-${pageNumber}`,
          label: `${file.name} — Trang ${pageNumber}`,
          pageOrSlide: `Trang ${pageNumber}`,
          captionHint: `Hình/sơ đồ tại Trang ${pageNumber} (${file.name})`,
          dataUrl,
          sha256,
        });
      } else if (rawPdfAssets.length < 36) {
        const pageAssets = await extractImagesFromPdfPage(
          page,
          pageNumber,
          pdfjsLib.OPS,
          text,
          file.name,
          imageHelpers,
        );
        rawPdfAssets.push(...pageAssets);
      }
    }

    const averageChars = document.numPages ? totalChars / document.numPages : 0;
    const warnings: string[] = [];
    if (scannedPages > 0) {
      warnings.push(
        `${scannedPages} trang PDF dạng ảnh sẽ được hệ thống tự động đọc khi tạo đề.`,
      );
    }
    if (averageChars < 35 && document.numPages > 0 && scannedPages === 0) {
      warnings.push('PDF có rất ít văn bản trích xuất được; hãy kiểm tra lại nội dung.');
    }

    const filteredAssets = filterRepeatedLogoAssets(rawPdfAssets, 2, 12);

    return makeDocument(
      file,
      'pdf',
      stripRepeatedPdfLines(pageTexts),
      warnings,
      pendingImages,
      filteredAssets,
    );
  }

  if (extension === 'docx' || mime.includes('wordprocessingml')) {
    report(`Đang đọc Word ${file.name}…`);
    const [mammothMod, JSZipMod] = await Promise.all([
      import('mammoth'),
      import('jszip'),
    ]);
    const mammoth = mammothMod.default;
    const result = await mammoth.extractRawText({ arrayBuffer: buffer });
    let docxAssets: ExtractedImageAsset[] = [];
    try {
      const zip = await JSZipMod.default.loadAsync(buffer);
      docxAssets = await extractImagesFromDocxZip(zip, file.name, imageHelpers);
    } catch {
      // Non-fatal: keep text even if image extraction fails
    }
    return makeDocument(file, 'word', result.value, [], [], docxAssets);
  }

  if (extension === 'doc' || mime === 'application/msword') {
    const text = readableDocText(buffer);
    const warnings =
      text.replace(/\s/g, '').length < 100
        ? ['Tệp .doc cũ khó đọc đầy đủ; khuyến nghị lưu lại thành .docx hoặc .pdf.']
        : ['Đã trích xuất tệp .doc cũ (nên dùng .docx để giữ bố cục chuẩn hơn).'];
    return makeDocument(file, 'word', text, warnings);
  }

  if (
    ['csv', 'tsv'].includes(extension) ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return makeDocument(file, 'spreadsheet', decodeText(buffer));
  }

  if (['xlsx', 'xls', 'ods'].includes(extension) || mime.includes('spreadsheet')) {
    report(`Đang đọc bảng tính ${file.name}…`);
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheets = workbook.SheetNames.map((name) => {
      const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[name], { blankrows: false });
      return csv.trim() ? `## Sheet: ${name}\n${csv}` : '';
    }).filter(Boolean);
    return makeDocument(file, 'spreadsheet', sheets.join('\n\n'));
  }

  if (extension === 'pptx' || mime.includes('presentationml')) {
    report(`Đang đọc slide ${file.name}…`);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(buffer);
    const slideEntries = Object.keys(zip.files)
      .map((name) => {
        const match = name.match(/^ppt\/slides\/slide(\d+)\.xml$/);
        return match ? { name, number: Number(match[1]) } : null;
      })
      .filter((item): item is { name: string; number: number } => item !== null)
      .sort((a, b) => a.number - b.number);

    const sections: string[] = [];
    const slideTexts = new Map<number, string>();
    const parser = new DOMParser();
    for (const slide of slideEntries) {
      const slideXml = await zip.file(slide.name)!.async('text');
      const slideDoc = parser.parseFromString(slideXml, 'application/xml');
      const slideText = extractXmlTextNodes(slideDoc);
      slideTexts.set(slide.number, slideText);
      sections.push(`[Slide ${slide.number}]${slideText ? `\n${slideText}` : ''}`);

      const notesName = `ppt/notesSlides/notesSlide${slide.number}.xml`;
      const notesFile = zip.file(notesName);
      if (notesFile) {
        const notesXml = await notesFile.async('text');
        const notesDoc = parser.parseFromString(notesXml, 'application/xml');
        const notesText = extractXmlTextNodes(notesDoc);
        if (notesText.trim()) sections.push(`[Ghi chú Slide ${slide.number}]\n${notesText}`);
      }
    }
    let pptxAssets: ExtractedImageAsset[] = [];
    try {
      pptxAssets = await extractImagesFromPptxZip(zip, file.name, slideTexts, imageHelpers);
    } catch {
      // Non-fatal
    }
    return makeDocument(file, 'slides', sections.join('\n\n'), [], [], pptxAssets);
  }

  if (extension === 'html' || extension === 'htm' || mime === 'text/html') {
    const parsed = new DOMParser().parseFromString(decodeText(buffer), 'text/html');
    parsed.querySelectorAll('script,style,noscript,svg').forEach((node) => node.remove());
    return makeDocument(
      file,
      'markup',
      parsed.body.innerText || parsed.body.textContent || '',
    );
  }

  if (extension === 'rtf' || mime === 'application/rtf' || mime === 'text/rtf') {
    return makeDocument(file, 'markup', decodeRtf(decodeText(buffer)));
  }

  if (TEXT_EXTENSIONS.has(extension) || mime.startsWith('text/')) {
    return makeDocument(file, 'text', decodeText(buffer));
  }

  const decoded = decodeText(buffer);
  let suspicious = 0;
  for (const byte of new Uint8Array(buffer)) {
    if (byte === 0 || byte < 0x09 || (byte > 0x0d && byte < 0x20)) suspicious += 1;
  }
  if (buffer.byteLength > 0 && suspicious / buffer.byteLength > 0.05) {
    throw unsupportedFormatError();
  }
  if (!decoded.trim()) throw unsupportedFormatError();
  return makeDocument(file, 'text', decoded);
}
