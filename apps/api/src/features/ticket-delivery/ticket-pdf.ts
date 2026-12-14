import {
  closePath,
  fill,
  PDFDocument,
  type PDFFont,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingRgbColor,
  StandardFonts,
} from "pdf-lib";
import QRCode from "qrcode";
import {
  formatEventStart,
  formatLocation,
  paymentSummary,
  type TicketDeliveryContent,
  ticketCopy,
} from "./copy";

const pageSize: [number, number] = [595.28, 841.89];
const margin = 56;
const qrModuleSize = 6;
const ink = rgb(0.1, 0.1, 0.12);
const muted = rgb(0.38, 0.38, 0.42);

/** The QR payload is the opaque scan code alone, so a scan reveals nothing about the guest. */
export function ticketQr(scanCode: string) {
  return QRCode.create(scanCode, { errorCorrectionLevel: "M" }).modules;
}

/** Replace characters the standard PDF font cannot encode instead of failing the delivery. */
function encodable(font: PDFFont, text: string) {
  const supported = new Set(font.getCharacterSet());
  return Array.from(text.normalize("NFC").replaceAll(/[ -​  ]/g, " "))
    .map((char) => (supported.has(char.codePointAt(0) ?? 0) ? char : "?"))
    .join("");
}

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawQr(page: PDFPage, scanCode: string, left: number, top: number) {
  const modules = ticketQr(scanCode);
  const operators = [pushGraphicsState(), setFillingRgbColor(0, 0, 0)];
  for (let row = 0; row < modules.size; row++) {
    let column = 0;
    while (column < modules.size) {
      if (!modules.get(row, column)) {
        column++;
        continue;
      }
      const start = column;
      while (column < modules.size && modules.get(row, column)) column++;
      operators.push(
        rectangle(
          left + start * qrModuleSize,
          top - (row + 1) * qrModuleSize,
          (column - start) * qrModuleSize,
          qrModuleSize,
        ),
        closePath(),
        fill(),
      );
    }
  }
  operators.push(popGraphicsState());
  page.pushOperators(...operators);
  return modules.size * qrModuleSize;
}

/** Render one printable Ticket that the guest can share on its own. */
export async function renderTicketPdf(
  content: TicketDeliveryContent,
  ticket: TicketDeliveryContent["tickets"][number],
  supportEmail: string,
) {
  const copy = ticketCopy(content.locale);
  const count = content.tickets.length;
  const label = copy.ticketLabel(ticket.number, count);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${label} · ${content.event.title}`);
  pdf.setLanguage(content.locale === "sv" ? "sv-SE" : "en-GB");
  pdf.setCreator("CSK Bookie");
  pdf.setProducer("CSK Bookie");

  const page = pdf.addPage(pageSize);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = pageSize[0] - margin * 2;
  let y = pageSize[1] - margin;

  function write(text: string, font: PDFFont, size: number, color = ink, gap = 6) {
    for (const line of wrap(font, encodable(font, text), size, width)) {
      y -= size;
      page.drawText(line, { x: margin, y, size, font, color });
      y -= gap;
    }
  }

  write(`${label} · ${ticket.priceClassName}`, bold, 14, muted, 14);
  write(content.event.title, bold, 26, ink, 12);
  write(`${copy.when}: ${formatEventStart(content)}`, regular, 13);
  write(`${copy.where}: ${formatLocation(content)}`, regular, 13, ink, 24);

  y -= drawQr(page, ticket.scanCode, margin, y) + 24;

  write(`${copy.reference}: ${content.booking.reference}`, bold, 14, ink, 10);
  write(`${copy.payment}: ${paymentSummary(content)}`, regular, 12, ink, 10);
  write(copy.admitsOne, regular, 12, ink, 24);
  write(`${copy.help} ${supportEmail}`, regular, 10, muted);

  return pdf.save();
}
