import { ordinaryLine } from "../../support/pricing-fixtures";
import { expect, test } from "bun:test";
import type { TicketDeliveryContent } from "~/features/ticket-delivery/copy";
import { composeTicketEmail } from "~/features/ticket-delivery/email";
import { renderTicketPdf } from "~/features/ticket-delivery/ticket-pdf";
import { expectedQr, plainSpaces, readTicketPdf } from "../../support/ticket-pdf";

const settings = { from: "CSK Bookie <bookie@example.test>", supportEmail: "help@example.test" };

function content(overrides: Partial<TicketDeliveryContent> = {}): TicketDeliveryContent {
  return {
    locale: "sv",
    recipient: { name: "Ada Lind", email: "ada@example.com" },
    booking: { reference: "ABCDEFGH23", lines: [ordinaryLine(3)], currency: "SEK" },
    event: {
      title: "Vårkonsert",
      summary: "Sånger om våren <och> sommaren",
      paymentNote: "Swisha eller betala kontant i dörren.",
      location: { venue: "Konserthuset", address: "Götaplatsen 8, Göteborg" },
      startsAt: new Date("2027-02-12T18:00:00Z"),
      timeZone: "Europe/Stockholm",
    },
    tickets: [
      { number: 1, priceClassName: "Ordinary", scanCode: "1d3b7a2e-0000-4000-8000-000000000001" },
      { number: 2, priceClassName: "Ordinary", scanCode: "1d3b7a2e-0000-4000-8000-000000000002" },
      { number: 3, priceClassName: "Ordinary", scanCode: "1d3b7a2e-0000-4000-8000-000000000003" },
    ],
    ...overrides,
  };
}

test("renders a Swedish Ticket whose QR holds only the scan code", async () => {
  const delivery = content();
  const ticket = delivery.tickets[1]!;
  const pdf = await readTicketPdf(await renderTicketPdf(delivery, ticket, settings.supportEmail));

  expect(pdf.pageCount).toBe(1);
  expect(pdf.title).toBe("Biljett 2 av 3 · Vårkonsert");
  expect(pdf.text).toEqual([
    "Biljett 2 av 3 · Ordinary",
    "Vårkonsert",
    "Tid: fredag 12 februari 2027 kl. 19:00",
    "Plats: Konserthuset, Götaplatsen 8, Göteborg",
    "Bokningsreferens: ABCDEFGH23",
    "Betalning: 375,00 kr betalas i entrén, en gång för hela sällskapet",
    "Visa QR-koden i entrén. Biljetten gäller för en person.",
    "Frågor? help@example.test",
  ]);
  expect(pdf.qr).toEqual(expectedQr(ticket.scanCode));
  expect(pdf.qr).not.toEqual(expectedQr(delivery.tickets[0]!.scanCode));
});

test("renders an English Ticket with free admission", async () => {
  const delivery = content({
    locale: "en",
    booking: { reference: "ABCDEFGH23", lines: [ordinaryLine(3, 0)], currency: "SEK" },
  });
  const pdf = await readTicketPdf(
    await renderTicketPdf(delivery, delivery.tickets[0]!, settings.supportEmail),
  );

  expect(pdf.text).toEqual([
    "Ticket 1 of 3 · Ordinary",
    "Vårkonsert",
    "When: Friday, 12 February 2027 at 19:00",
    "Where: Konserthuset, Götaplatsen 8, Göteborg",
    "Booking reference: ABCDEFGH23",
    "Payment: Free admission",
    "Show the QR code at the entrance. This ticket admits one person.",
    "Questions? help@example.test",
  ]);
});

test("replaces characters the PDF font cannot encode instead of failing", async () => {
  const delivery = content({ event: { ...content().event, title: "Łódź ✨ konsert" } });
  const pdf = await readTicketPdf(
    await renderTicketPdf(delivery, delivery.tickets[0]!, settings.supportEmail),
  );

  expect(pdf.text[1]).toBe("?ód? ? konsert");
});

test("composes one Swedish email with a separate PDF per Ticket", async () => {
  const email = await composeTicketEmail(content(), settings);

  expect(email).toMatchObject({
    from: settings.from,
    replyTo: settings.supportEmail,
    to: "ada@example.com",
    subject: "Dina biljetter till Vårkonsert",
  });
  expect(email.text).toContain("Hej Ada Lind!");
  expect(email.text).toContain("Bokningsreferens: ABCDEFGH23");
  expect(email.text).toContain("Antal biljetter: 3");
  expect(email.text).toContain("Plats: Konserthuset, Götaplatsen 8, Göteborg");
  expect(plainSpaces(email.text)).toContain(
    "375,00 kr betalas i entrén, en gång för hela sällskapet",
  );
  expect(email.text).toContain("Sånger om våren <och> sommaren");
  expect(email.text).toContain("help@example.test");
  expect(email.html).toContain('<html lang="sv">');
  expect(email.html).toContain("Sånger om våren &lt;och&gt; sommaren");
  expect(email.text).toContain("Swisha eller betala kontant i dörren.");
  expect(email.attachments.map(({ filename }) => filename)).toEqual([
    "biljett-1-av-3-ABCDEFGH23.pdf",
    "biljett-2-av-3-ABCDEFGH23.pdf",
    "biljett-3-av-3-ABCDEFGH23.pdf",
  ]);
  for (const [index, attachment] of email.attachments.entries()) {
    const pdf = await readTicketPdf(attachment.content);
    expect(attachment.contentType).toBe("application/pdf");
    expect(pdf.text[0]).toBe(`Biljett ${index + 1} av 3 · Ordinary`);
    expect(pdf.qr).toEqual(expectedQr(content().tickets[index]!.scanCode));
  }
});

test("leaves out the payment note when nothing is due at the door", async () => {
  const email = await composeTicketEmail(
    content({ booking: { ...content().booking, paidOnline: true } }),
    settings,
  );

  expect(email.text).not.toContain("Swisha eller betala kontant i dörren.");
  expect(email.html).not.toContain("Swisha eller betala kontant i dörren.");
});

test("composes the English email in the saved delivery language", async () => {
  const email = await composeTicketEmail(content({ locale: "en" }), settings);

  expect(email.subject).toBe("Your tickets for Vårkonsert");
  expect(email.text).toContain("Hi Ada Lind,");
  expect(email.text).toContain("Booking reference: ABCDEFGH23");
  expect(plainSpaces(email.text)).toContain(
    "SEK 375.00 due at the door, paid once for the whole party",
  );
  expect(email.html).toContain('<html lang="en">');
  expect(email.attachments.map(({ filename }) => filename)).toEqual([
    "ticket-1-of-3-ABCDEFGH23.pdf",
    "ticket-2-of-3-ABCDEFGH23.pdf",
    "ticket-3-of-3-ABCDEFGH23.pdf",
  ]);
});
