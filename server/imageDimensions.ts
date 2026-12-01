import { HONEST_USER_AGENT, safeFetch } from './security';

export interface ImageDimensions {
  width: number;
  height: number;
}

export function parseImageDimensionsFromBuffer(
  buf: Buffer,
  contentType: string = ''
): ImageDimensions | undefined {
  if (buf.length < 10) return undefined;

  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }

  // 2. GIF: GIF87a / GIF89a, width@6 (LE), height@8 (LE)
  if (
    buf.length >= 10 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height };
  }

  // 3. WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      if (buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        if (width > 0 && height > 0) return { width, height };
      }
    } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      if (width > 0 && height > 0) return { width, height };
    }
  }

  // 4. BMP: BM
  if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
    const dibSize = buf.readUInt32LE(14);
    if (dibSize === 12 && buf.length >= 22) {
      const width = buf.readUInt16LE(18);
      const height = buf.readUInt16LE(20);
      if (width > 0 && height > 0) return { width, height };
    } else if (dibSize >= 40) {
      const width = Math.abs(buf.readInt32LE(18));
      const height = Math.abs(buf.readInt32LE(22));
      if (width > 0 && height > 0) return { width, height };
    }
  }

  // 5. JPEG: FF D8
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) {
        offset++;
      }
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset++;

      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buf.length) break;
      const segLength = buf.readUInt16BE(offset);
      if (segLength < 2) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
      }

      offset += segLength;
    }
  }

  // 6. SVG: <svg ... width="" height="" / viewBox="">
  if (contentType.includes('svg') || buf.toString('utf8', 0, Math.min(buf.length, 512)).includes('<svg')) {
    const svgText = buf.toString('utf8', 0, Math.min(buf.length, 4096));
    const svgTagMatch = svgText.match(/<svg\b[^>]*>/i);
    if (svgTagMatch) {
      const tag = svgTagMatch[0];
      const wMatch = tag.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i);
      const hMatch = tag.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i);
      if (wMatch && hMatch) {
        const width = Math.round(parseFloat(wMatch[1]));
        const height = Math.round(parseFloat(hMatch[1]));
        if (width > 0 && height > 0) return { width, height };
      }
      const vbMatch = tag.match(/\bviewBox\s*=\s*["']\s*[0-9.-]+[\s,]+[0-9.-]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)\s*["']/i);
      if (vbMatch) {
        const width = Math.round(parseFloat(vbMatch[1]));
        const height = Math.round(parseFloat(vbMatch[2]));
        if (width > 0 && height > 0) return { width, height };
      }
    }
  }

  return undefined;
}

export async function fetchImageDimensions(imageUrl: string): Promise<ImageDimensions | undefined> {
  if (!imageUrl) return undefined;

  if (imageUrl.startsWith('data:image/svg+xml')) {
    const commaIdx = imageUrl.indexOf(',');
    if (commaIdx !== -1) {
      const raw = imageUrl.slice(commaIdx + 1);
      const decoded = imageUrl.includes(';base64,')
        ? Buffer.from(raw, 'base64')
        : Buffer.from(decodeURIComponent(raw), 'utf8');
      return parseImageDimensionsFromBuffer(decoded, 'image/svg+xml');
    }
    return undefined;
  }

  if (imageUrl.startsWith('data:')) {
    const commaIdx = imageUrl.indexOf(',');
    if (commaIdx !== -1 && imageUrl.includes(';base64,')) {
      const buf = Buffer.from(imageUrl.slice(commaIdx + 1, commaIdx + 4096), 'base64');
      return parseImageDimensionsFromBuffer(buf);
    }
    return undefined;
  }

  try {
    const origin = new URL(imageUrl).origin;
    const response = await safeFetch(imageUrl, {
      headers: {
        'User-Agent': HONEST_USER_AGENT,
        'Accept': 'image/*,*/*;q=0.8',
        'Referer': `${origin}/`,
        'Range': 'bytes=0-65535',
      },
      signal: AbortSignal.timeout(8000),
      requireAllowlist: true,
    });

    if (!response.ok && response.status !== 206) {
      return undefined;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!response.body) {
      const arr = await response.arrayBuffer();
      return parseImageDimensionsFromBuffer(Buffer.from(arr), contentType);
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const MAX_BYTES = 131072; // 128 KB no máximo

    while (totalBytes < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      totalBytes += value.byteLength;

      const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const dims = parseImageDimensionsFromBuffer(combined, contentType);
      if (dims) {
        await reader.cancel().catch(() => {});
        return dims;
      }
    }

    await reader.cancel().catch(() => {});
    const finalBuf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    return parseImageDimensionsFromBuffer(finalBuf, contentType);
  } catch {
    return undefined;
  }
}

export async function populateDimensionsBatch<T extends { imageUrl: string; dimensions?: ImageDimensions }>(
  items: T[],
  concurrency: number = 6
): Promise<void> {
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      if (!item || item.dimensions) continue;
      const dims = await fetchImageDimensions(item.imageUrl);
      if (dims) {
        item.dimensions = dims;
      }
    }
  });

  await Promise.all(workers);
}
