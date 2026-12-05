export async function runLocalOcr(
  imageDataUrl: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('vie+eng', 1, {
    logger: (msg) => {
      if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
        onProgress?.(Math.round(msg.progress * 100));
      }
    },
  });

  try {
    const result = await worker.recognize(imageDataUrl);
    return result.data.text.trim();
  } finally {
    await worker.terminate();
  }
}
