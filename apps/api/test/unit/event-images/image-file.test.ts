import { expect, test } from "bun:test";
import { type ImageContentType, inspectImage } from "~/features/event-images/image-file";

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
