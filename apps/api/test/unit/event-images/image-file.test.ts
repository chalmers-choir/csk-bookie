import { expect, test } from "bun:test";
import {
  type ImageContentType,
  inspectImage,
  stripMetadata,
} from "~/features/event-images/image-file";

function fixture(name: string) {
  return Bun.file(new URL(`../../fixtures/images/${name}`, import.meta.url)).bytes();
}

test.each<[string, ImageContentType]>([
  ["photo.jpg", "image/jpeg"],
  ["photo.png", "image/png"],
  ["photo-lossy.webp", "image/webp"],
  ["photo-lossless.webp", "image/webp"],
  ["photo-alpha.webp", "image/webp"],
])("reads the type and size of %s from its bytes", async (name, contentType) => {
  expect(inspectImage(await fixture(name))).toEqual({ contentType, width: 30, height: 20 });
});

test("refuses bytes that are not a JPEG, PNG or WebP image", async () => {
  expect(inspectImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe(
    null,
  );
  expect(inspectImage(new Uint8Array())).toBe(null);
});

test("refuses an image cut off before its size", async () => {
  const png = await fixture("photo.png");
  expect(inspectImage(png.subarray(0, 20))).toBe(null);
  const jpeg = await fixture("photo.jpg");
  expect(inspectImage(jpeg.subarray(0, 40))).toBe(null);
});

function concat(...parts: Uint8Array[]) {
  return new Uint8Array(parts.flatMap((part) => Array.from(part)));
}

test.each<[string, string, ImageContentType]>([
  ["photo-exif.png", "photo.png", "image/png"],
  ["photo-exif.webp", "photo-alpha.webp", "image/webp"],
])("strips EXIF, XMP and comments from %s and keeps the image", async (name, clean, type) => {
  expect(stripMetadata(await fixture(name), type)).toEqual(await fixture(clean));
});

test("strips EXIF, XMP and comments from a JPEG and keeps the image", async () => {
  const jpeg = await fixture("photo.jpg");
  // photo.jpg is JFIF (20 bytes) then a 17-byte encoder comment, then the image.
  const withoutComment = concat(jpeg.subarray(0, 20), jpeg.subarray(37));
  expect(stripMetadata(await fixture("photo-exif.jpg"), "image/jpeg")).toEqual(withoutComment);
});

test("leaves an image without metadata as it is", async () => {
  const png = await fixture("photo.png");
  expect(stripMetadata(png, "image/png")).toEqual(png);
});

test("refuses an image whose metadata can't be walked", async () => {
  const png = await fixture("photo-exif.png");
  expect(stripMetadata(png.subarray(0, 60), "image/png")).toBe(null);
});
