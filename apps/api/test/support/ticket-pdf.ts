import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { ticketQr } from "~/features/ticket-delivery/ticket-pdf";

const moduleSize = 6;

/** Intl formatting uses non-breaking spaces; compare them as ordinary spaces. */
export function plainSpaces(text: string) {
  return text.replaceAll(/[\u00A0\u202F]/g, " ");
}

/**
 * Read back a rendered Ticket: its text lines in drawing order and the QR module grid rebuilt
 * from the filled rectangles, so tests can check what a scanner would read.
 */
export async function readTicketPdf(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const pages = pdf.getPages();
  const contents = pages[0]?.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const operators = streams
    .map((ref) => {
      const stream = ref && pdf.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error("Unexpected PDF content stream");
      return new TextDecoder("windows-1252").decode(decodePDFRawStream(stream).decode());
    })
    .join("\n");

  const text = Array.from(operators.matchAll(/<([0-9A-F]*)> Tj/g), ([, hex = ""]) =>
    plainSpaces(new TextDecoder("windows-1252").decode(Uint8Array.from(Buffer.from(hex, "hex")))),
  );

  const rectangles = Array.from(
    operators.matchAll(/(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re/g),
    (match) => match.slice(1).map(Number) as [number, number, number, number],
  ).filter(([, , , height]) => height === moduleSize);
  const left = Math.min(...rectangles.map(([x]) => x));
  const top = Math.max(...rectangles.map(([, y, , height]) => y + height));
  const size = Math.max(
    ...rectangles.map(([x, , width]) => Math.round((x - left + width) / moduleSize)),
  );
  const qr = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [x, y, width, height] of rectangles) {
    const row = Math.round((top - y - height) / moduleSize);
    const start = Math.round((x - left) / moduleSize);
    for (let column = start; column < start + width / moduleSize; column++) {
      const cells = qr[row];
      if (cells) cells[column] = true;
    }
  }

  return { pageCount: pages.length, title: pdf.getTitle(), text, qr };
}

/** The module grid a QR encoder produces for this payload. */
export function expectedQr(payload: string) {
  const modules = ticketQr(payload);
  return Array.from({ length: modules.size }, (_, row) =>
    Array.from({ length: modules.size }, (_, column) => Boolean(modules.get(row, column))),
  );
}
