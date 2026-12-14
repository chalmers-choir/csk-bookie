export const imageContentTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageContentType = (typeof imageContentTypes)[number];

export interface ImageFacts {
  contentType: ImageContentType;
  width: number;
  height: number;
}

function ascii(bytes: Uint8Array, offset: number, text: string) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function sized(contentType: ImageContentType, width: number, height: number): ImageFacts | null {
  return width > 0 && height > 0 ? { contentType, width, height } : null;
}

function inspectPng(bytes: Uint8Array, view: DataView) {
  if (bytes.length < 24 || !ascii(bytes, 12, "IHDR")) return null;
  return sized("image/png", view.getUint32(16), view.getUint32(20));
}

/** Start-of-frame markers carry the size. Others (DHT C4, JPG C8, DAC CC) don't. */
function isStartOfFrame(marker: number) {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function inspectJpeg(bytes: Uint8Array, view: DataView) {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = view.getUint16(offset + 2);
    if (length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (offset + 9 > bytes.length) return null;
      return sized("image/jpeg", view.getUint16(offset + 7), view.getUint16(offset + 5));
    }
    offset += 2 + length;
  }
  return null;
}

function inspectWebp(bytes: Uint8Array, view: DataView) {
  if (ascii(bytes, 12, "VP8 ")) {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    return sized(
      "image/webp",
      view.getUint16(26, true) & 0x3fff,
      view.getUint16(28, true) & 0x3fff,
    );
  }
  if (ascii(bytes, 12, "VP8L")) {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return sized("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(bytes, 12, "VP8X")) {
    if (bytes.length < 30) return null;
    const width = bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16);
    const height = bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16);
    return sized("image/webp", width + 1, height + 1);
  }
  return null;
}

/**
 * The type and pixel size of a JPEG, PNG or WebP file, read from its header bytes. Anything else,
 * including a file cut off before its size, is null. It does not decode the pixels.
 */
export function inspectImage(bytes: Uint8Array): ImageFacts | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    return inspectPng(bytes, view);
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return inspectJpeg(bytes, view);
  }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return inspectWebp(bytes, view);
  return null;
}

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** APP1 holds EXIF and XMP, COM holds comments. JFIF (APP0), ICC (APP2) and Adobe (APP14) stay. */
function isJpegMetadata(marker: number) {
  return marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && ![0xe2, 0xee].includes(marker));
}

function stripJpeg(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    // Start of scan: the rest is entropy-coded image data.
    if (marker === 0xda) return joined([...kept, bytes.subarray(offset)]);
    const end = offset + 2 + view.getUint16(offset + 2);
    if (end > bytes.length) return null;
    if (!isJpegMetadata(marker)) kept.push(bytes.subarray(offset, end));
    offset = end;
  }
  return null;
}

const pngMetadata = ["eXIf", "tEXt", "zTXt", "iTXt", "tIME"];

function stripPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const end = offset + 12 + view.getUint32(offset);
    if (end > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!pngMetadata.includes(type)) kept.push(bytes.subarray(offset, end));
    if (type === "IEND") return joined(kept);
    offset = end;
  }
  return null;
}

const vp8xExifFlag = 0x08;
const vp8xXmpFlag = 0x04;

function stripWebp(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (end > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (type !== "EXIF" && type !== "XMP ") kept.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (offset !== bytes.length) return null;
  const out = joined([bytes.subarray(0, 12), ...kept]);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  if (ascii(out, 12, "VP8X")) out[20] = out[20]! & ~(vp8xExifFlag | vp8xXmpFlag);
  return out;
}

/**
 * The image without EXIF, XMP or comments, which can carry where and with what a photo was
 * taken. The pixels and colour profile are kept as they are. Null when the file's structure
 * can't be walked. The browser already re-encodes; this covers uploads that skip it.
 */
export function stripMetadata(
  bytes: Uint8Array,
  contentType: ImageContentType,
): Uint8Array<ArrayBuffer> | null {
  if (contentType === "image/jpeg") return stripJpeg(bytes);
  if (contentType === "image/png") return stripPng(bytes);
  return stripWebp(bytes);
}
