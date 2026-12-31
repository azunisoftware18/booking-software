import test from "node:test";
import assert from "node:assert/strict";
import PDFDocument from "pdfkit";
import prisma from "../db/db.js";
import TicketService from "./ticket.service.js";

const date = new Date("2026-12-31T10:45:00Z");
const booking = {
  id: "booking-1234567890",
  bookingType: "ANNEXURE",
  totalAmount: 75,
  createdAt: date,
  slotDateTime: date,
  location: { name: "Science Park", city: "Jaipur" },
  place: { name: "Theater" },
  activityQrCode: "activity",
  annexureItems: ["C2", "C1"].map((option) => ({
    placeId: option,
    place: { name: option, annexureOption: option },
    slotDateTime: date,
    persons: 1,
    amount: 20,
    securityDeposit: 0,
  })),
  tickets: [15, 20].map((price, index) => ({
    id: "ticket-" + index,
    typeId: String(index),
    type: { name: index ? "Person" : "Student", price },
    qrCode: "entry-" + index,
  })),
};

for (const format of ["thermal", "a4"]) {
  test(format + " receipt and entry ticket show the same mixed entry fee", async (t) => {
    const original = prisma.booking.findUnique;
    t.after(() => { prisma.booking.findUnique = original; });
    prisma.booking.findUnique = async () => booking;
    const printed = t.mock.method(PDFDocument.prototype, "text");
    const pdf = await TicketService.generatePDF(booking.id, { format });
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    // Thermal layout also renders a separate document to measure receipt height.
    const finalDocument = printed.mock.calls.at(-1).this;
    const lines = printed.mock.calls
      .filter((call) => call.this === finalDocument)
      .map((call) => call.arguments[0]);
    assert.ok(lines.includes("Combined total: Rs 75.00"));
    assert.ok(lines.includes("Entry fee"));
    const totalIndex = lines.indexOf("Combined total: Rs 75.00");
    assert.ok(lines.slice(0, totalIndex).includes("Rs 35.00"));
    assert.ok(lines.slice(totalIndex).includes("Rs 35.00"));
    assert.ok(!lines.includes("Rs 30.00"));
  });
}

test("entry fee excludes deposits and both electricity charges", () => {
  assert.equal(TicketService._getEntryFee({
    ...booking,
    totalAmount: 850,
    otherActivityElectricityAmount: 15,
    annexureItems: [{
      ...booking.annexureItems[0],
      place: { annexureOption: "A2" },
      durationHours: 4,
      amount: 200,
      securityDeposit: 100,
    }],
  }), 35);
});
