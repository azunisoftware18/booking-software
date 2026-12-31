import prisma from "../db/db.js";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { ApiError } from "../utils/ApiError.js";
import {
  ELECTRICITY_CHARGE_BY_OPTION,
  ELECTRICITY_RATE_PER_UNIT,
  SECURITY_DEPOSIT_BY_OPTION,
} from "./annexurePricing.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOGO_PATH_CANDIDATES = [
  path.resolve(__dirname, "../../../frontend/public/ticklogo.png"),
  path.resolve(__dirname, "../../../frontend/public/logo.jpg"),
  path.resolve(__dirname, "../../uploads/ticklogo.png"),
];

const getTicketLogoPath = () =>
  LOGO_PATH_CANDIDATES.find((logoPath) => fs.existsSync(logoPath));
const indiaDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const indiaTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
});

class TicketService {
  static getPaymentReference(booking) {
    return booking?.paymentId || "N/A";
  }

  static async getAllTickets() {
    const tickets = await prisma.ticket.findMany({
      include: {
        booking: {
          select: {
            id: true,
            txnId: true,
            paymentId: true,
            name: true,
            email: true,
            phone: true,
            status: true,
            totalAmount: true,
            slotDateTime: true,
            place: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        type: {
          select: {
            id: true,
            name: true,
            price: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return tickets;
  }

  static async generatePDF(bookingId, { format = "thermal" } = {}) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        place: true,
        location: {
          select: {
            name: true,
            address: true,
            city: true,
            state: true,
            email: true,
            contactNumber: true,
          },
        },
        tickets: { include: { type: true } },
        annexureItems: { include: { place: true } },
      },
    });

    if (!booking) throw new Error("Booking not found");

    const isCombinedAnnexureBooking =
      booking.bookingType === "ANNEXURE" &&
      Array.isArray(booking.tickets) &&
      booking.tickets.length > 0;
    const isElectricityOnlyBooking =
      booking.bookingType === "ENTRY_FEE" &&
      Array.isArray(booking.tickets) &&
      booking.tickets.length === 0 &&
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const isEntryFeeBooking =
      booking.bookingType === "ENTRY_FEE" || isCombinedAnnexureBooking;
    const thermalPageWidth = (80 * 72) / 25.4;
    const thermalPageSize = [thermalPageWidth, 430];
    const hasAnnexureReceipt =
      booking.bookingType === "ANNEXURE" || isElectricityOnlyBooking;
    let activityQrImage = null;
    if (hasAnnexureReceipt && booking.activityQrCode) {
      activityQrImage = await QRCode.toDataURL(booking.activityQrCode, {
        width: 400,
        margin: 1,
      });
    }

    let thermalReceiptPageSize = thermalPageSize;
    if (format !== "a4" && hasAnnexureReceipt) {
      const measureDoc = new PDFDocument({
        margin: 0,
        size: [thermalPageWidth, 10000],
      });
      measureDoc.on("data", () => {});
      const receiptHeight = TicketService._drawThermalAnnexureReceipt(
        measureDoc,
        booking,
        activityQrImage,
        [thermalPageWidth, 10000],
      );
      measureDoc.end();
      thermalReceiptPageSize = [thermalPageWidth, receiptHeight];
    }

    const initialPageSize =
      format === "a4"
        ? "A4"
        : booking.bookingType === "ANNEXURE" || isElectricityOnlyBooking
          ? thermalReceiptPageSize
          : thermalPageSize;
    const doc = new PDFDocument({ margin: 0, size: initialPageSize });
    const buffers = [];
    doc.on("data", buffers.push.bind(buffers));
    const pdfPromise = new Promise((resolve) =>
      doc.on("end", () => resolve(Buffer.concat(buffers)))
    );

    if (
      (booking.bookingType === "ANNEXURE" && !isCombinedAnnexureBooking) ||
      isElectricityOnlyBooking
    ) {
      if (format === "a4") {
        TicketService._drawAnnexureReceipt(doc, booking, activityQrImage);
      } else {
        TicketService._drawThermalAnnexureReceipt(
          doc,
          booking,
          activityQrImage,
          thermalReceiptPageSize,
        );
      }
      doc.end();
      return pdfPromise;
    }

    if (isCombinedAnnexureBooking) {
      if (format === "a4") {
        TicketService._drawAnnexureReceipt(doc, booking, activityQrImage);
      } else {
        TicketService._drawThermalAnnexureReceipt(
          doc,
          booking,
          activityQrImage,
          thermalReceiptPageSize,
        );
      }
      doc.addPage({
        size: format === "a4" ? "A4" : thermalPageSize,
        margin: 0,
      });
    }

    const isGroupBooking = !isEntryFeeBooking && booking.tickets.length > 1;
    const entryFeeTicketGroups = isEntryFeeBooking
      ? [
          ...booking.tickets
            .reduce((groups, ticket) => {
              const group = groups.get(ticket.typeId) || [];
              group.push(ticket);
              groups.set(ticket.typeId, group);
              return groups;
            }, new Map())
            .values(),
        ].map((tickets) => ({
          ticket: tickets[0],
          quantity: tickets.length,
        }))
      : null;
    const ticketsToPrint = isEntryFeeBooking
      ? booking.bookingType === "ENTRY_FEE" && entryFeeTicketGroups.length > 0
        ? [
            {
              ticket: entryFeeTicketGroups[0].ticket,
              quantity: booking.tickets.length,
            },
          ]
        : entryFeeTicketGroups
      : isGroupBooking
        ? [booking.tickets[0]]
        : booking.tickets;

    const qrImages = await Promise.all(
      ticketsToPrint.map((item) =>
        QRCode.toDataURL(
          isEntryFeeBooking ? item.ticket.qrCode : item.qrCode,
          { width: 600, margin: 4, errorCorrectionLevel: "H" }
        )
      )
    );

    const colors = {
      royalBlue: "#0b2149",
      gold: "#b8860b",
      jaipurDark: "#994113",
      sandstone: "#f5efe6",
      gray: "#8a8a8a",
    };

    const isEntryFeeVisit = isEntryFeeBooking;
    const hasScheduledSlot =
      Boolean(booking.slotDateTime) && !isEntryFeeVisit;
    const slot = new Date(booking.slotDateTime || booking.createdAt);
    const visitTime = isEntryFeeVisit
      ? new Date(booking.createdAt)
      : slot;
    const dateTimeZone = booking.slotDateTime ? "UTC" : "Asia/Kolkata";
    const displayTimeZone = hasScheduledSlot ? "UTC" : "Asia/Kolkata";
    const formattedDate = slot.toLocaleDateString("en-IN", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: dateTimeZone,
    });
    const formattedTime = visitTime.toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: displayTimeZone,
    });
    const gstBreakdown = booking.tickets.reduce(
      (summary, ticket) => {
        const type = ticket.type;
        const taxPercent = Number(type.taxPercent || 0);
        const total = Math.round(Number(type.price) * 100) / 100;
        const base =
          taxPercent > 0
            ? Math.round((total / (1 + taxPercent / 100)) * 100) / 100
            : total;
        const tax = Math.round((total - base) * 100) / 100;
        const cgst = Math.round((tax / 2) * 100) / 100;

        if (taxPercent > 0) {
          summary.base += base;
          summary.cgst += cgst;
          summary.sgst += Math.round((tax - cgst) * 100) / 100;
          summary.rates.add(taxPercent / 2);
        }

        return summary;
      },
      { base: 0, cgst: 0, sgst: 0, rates: new Set() }
    );
    gstBreakdown.base = Math.round(gstBreakdown.base * 100) / 100;
    gstBreakdown.cgst = Math.round(gstBreakdown.cgst * 100) / 100;
    gstBreakdown.sgst = Math.round(gstBreakdown.sgst * 100) / 100;
    gstBreakdown.rates = [...gstBreakdown.rates]
      .map((rate) => `${rate}%`)
      .join(", ");

    if (isEntryFeeBooking) {
  // Combine all entry fee tickets into one ticket.
  const combinedQuantity = ticketsToPrint.reduce(
    (total, item) => total + Number(item.quantity || 1),
    0
  );

  // Use the first ticket for the combined entry fee ticket.
  const firstTicket = ticketsToPrint[0];

  if (firstTicket) {
    TicketService._drawEntryFeeTicket(doc, {
      booking,
      ticket: firstTicket.ticket,
      quantity: combinedQuantity,
      ticketSummary:
        entryFeeTicketGroups.length > 1
          ? entryFeeTicketGroups
              .map(
                ({ ticket, quantity }) =>
                  `${ticket.type?.name || "Entry Fee"} x ${quantity}`
              )
              .join(" | ")
          : null,
      qrImage: qrImages[0],
      formattedDate,
      formattedTime,
      index: 0,
      total: 1,
      cardY: format === "a4" ? 24 : 8,
      cardHeight: doc.page.height - (format === "a4" ? 48 : 16),
      colors,
      format,
    });
  }
} else {
  // Existing flow for optional activities and other bookings.
  for (let i = 0; i < ticketsToPrint.length; i++) {
    if (i > 0) {
      doc.addPage();
    }

    TicketService._drawTicketPage(doc, {
      booking,
      ticket: ticketsToPrint[i],
      tickets: booking.tickets,
      qrImage: qrImages[i],
      formattedDate,
      formattedTime,
      colors,
      gstBreakdown,
      index: i,
      total: ticketsToPrint.length,
      isGroupBooking,
    });
  }
}

doc.end();
return pdfPromise;
  }


static async generateAnnexureRefundPDF(booking) {
  const receiptHeight = await TicketService._renderAnnexureRefundPDF(
    booking,
    { measureOnly: true },
  );
  return TicketService._renderAnnexureRefundPDF(booking, {
    pageHeight: receiptHeight,
  });
}

static async _renderAnnexureRefundPDF(
  booking,
  { measureOnly = false, pageHeight } = {},
) {
  if (!booking.refundDetails?.items?.length || !booking.refundedAt) {
    throw ApiError.notFound("Refund receipt not found");
  }

  // 72mm thermal paper
  const pageWidth = (72 * 72) / 25.4;
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;

  const colors = {
    navy: "#0b2149",
    brown: "#994113",
    muted: "#64748b",
    text: "#333333",
    border: "#999999",
  };

  const bookingItems = booking.annexureItems || [];
  const items = booking.refundDetails.items.map((refundItem) => {
    const sourceItems = bookingItems.filter((bookingItem) =>
      refundItem.placeId
        ? String(bookingItem.placeId) === String(refundItem.placeId)
        : (bookingItem.place?.name || "") ===
          (refundItem.placeName || ""),
    );
    const firstValue = (field) =>
      sourceItems.find((bookingItem) => {
        const value = bookingItem[field];
        return (
          value !== null &&
          value !== undefined &&
          (typeof value !== "string" || value.trim() !== "")
        );
      })?.[field];
    const textValue = (value, field) =>
      typeof value === "string" && value.trim() !== ""
        ? value
        : firstValue(field) ?? value;

    return {
      ...refundItem,
      placeOrSchoolName: textValue(
        refundItem.placeOrSchoolName,
        "placeOrSchoolName",
      ),
      programAddress: textValue(refundItem.programAddress, "programAddress"),
      audienceSize:
        refundItem.audienceSize ?? firstValue("audienceSize"),
      staffCount: refundItem.staffCount ?? firstValue("staffCount"),
      programType: textValue(refundItem.programType, "programType"),
      otherProgramType: textValue(
        refundItem.otherProgramType,
        "otherProgramType",
      ),
      vipPersonName: textValue(refundItem.vipPersonName, "vipPersonName"),
      vipPersonPosition: textValue(
        refundItem.vipPersonPosition,
        "vipPersonPosition",
      ),
      termsAndConditionsAccepted:
        refundItem.termsAndConditionsAccepted === true ||
        sourceItems.some(
          (bookingItem) => bookingItem.termsAndConditionsAccepted === true,
        ),
    };
  });

  const formatAmount = (amount) =>
    `Rs ${Number(amount ?? 0).toFixed(2)}`;

  const formatDate = (date) => {
    if (!date) return "—";

    const parsed = new Date(date);

    return Number.isNaN(parsed.getTime())
      ? "—"
      : parsed.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "UTC",
        });
  };

  const refundVenueNames = [
    ...new Set(items.map((item) => item.placeName).filter(Boolean)),
  ];

  const doc = new PDFDocument({
    margin: 0,
    size: [pageWidth, measureOnly ? 10000 : pageHeight],
  });

  const buffers = [];
  let cursorY = 10;

  doc.on("data", (buffer) => {
    if (!measureOnly) buffers.push(buffer);
  });

  const pdfPromise = new Promise((resolve, reject) => {
    doc.on("end", () =>
      resolve(measureOnly ? cursorY + margin : Buffer.concat(buffers)),
    );
    doc.on("error", reject);
  });

  const drawLine = () => {
    doc
      .moveTo(margin, cursorY)
      .lineTo(pageWidth - margin, cursorY)
      .lineWidth(0.6)
      .strokeColor(colors.border)
      .stroke();

    cursorY += 8;
  };

  const writeText = (value, options = {}) => {
    const {
      font = "Helvetica-Bold",
      fontSize = 8,
      color = colors.text,
      align = "left",
      gap = 3,
    } = options;

    const text = String(value ?? "—");

    doc.font(font).fontSize(fontSize).fillColor(color);

    const height = doc.heightOfString(text, {
      width: contentWidth,
      lineGap: 1,
      align,
    });

    doc.text(text, margin, cursorY, {
      width: contentWidth,
      lineGap: 1,
      align,
    });

    cursorY += height + gap;
  };

  const writeField = (label, value) => {
    writeText(label.toUpperCase(), {
      fontSize: 6.5,
      color: colors.muted,
      gap: 1,
    });

    writeText(
      value === null || value === undefined || value === ""
        ? "—"
        : value,
      {
        font: "Helvetica-Bold",
        fontSize: 8,
        color: colors.text,
        gap: 5,
      }
    );
  };

  const writeAmountRow = (label, amount) => {
    const labelWidth = contentWidth - 57;

    doc.font("Helvetica-Bold").fontSize(7);

    const labelHeight = doc.heightOfString(String(label), {
      width: labelWidth,
      lineGap: 1,
    });

    const rowHeight = Math.max(11, labelHeight);

    doc
      .font("Helvetica-Bold")
      .fontSize(7)
      .fillColor(colors.text)
      .text(String(label), margin, cursorY, {
        width: labelWidth,
        lineGap: 1,
      });

    doc
      .font("Helvetica-Bold")
      .fontSize(7)
      .fillColor(colors.text)
      .text(formatAmount(amount), margin, cursorY, {
        width: contentWidth,
        align: "right",
      });

    cursorY += rowHeight + 4;
  };

  // HEADER
  const logoPath = getTicketLogoPath();

  if (logoPath) {
    doc.image(logoPath, (pageWidth - 115) / 2, cursorY, {
      fit: [115, 42],
      align: "center",
      valign: "center",
    });

    cursorY += 48;
  }

  writeText("VENUE REFUND RECEIPT", {
    font: "Helvetica-Bold",
    fontSize: 11,
    color: colors.navy,
    align: "center",
    gap: 4,
  });

  writeText(`Location: ${booking.location?.name || "—"}`, {
    fontSize: 7,
    color: colors.muted,
    align: "center",
  });

  drawLine();

  // BOOKING DETAILS
  writeText("BOOKING DETAILS", {
    font: "Helvetica-Bold",
    fontSize: 8,
    color: colors.navy,
    gap: 6,
  });

  writeField("Booking ID", booking.id);
  writeField("Contact Number", booking.phone);
  writeField("Payment Method", booking.paymentMethod);
  writeField("Payment ID", TicketService.getPaymentReference(booking));
  writeField("Status", booking.status);
  writeField("Original Payment", formatAmount(booking.totalAmount));
  writeField(
    "Refund Date",
    new Date(booking.refundedAt).toLocaleString("en-IN")
  );
  writeField("Venue", refundVenueNames.join(", "));
  writeField(
    "Venue Contact",
    booking.location?.contactNumber ||
      booking.location?.email ||
      "—"
  );

  drawLine();

  // REFUND CALCULATION
  writeText("REFUND CALCULATION", {
    font: "Helvetica-Bold",
    fontSize: 8,
    color: colors.navy,
    gap: 8,
  });

  for (let index = 0; index < items.length; index++) {
    const item = items[index];

    // ITEM HEADING
    writeText(
      `${item.annexure || "Annexure"} - ${item.annexureOption || "Option"}`,
      {
        font: "Helvetica-Bold",
        fontSize: 9,
        color: colors.navy,
        gap: 4,
      }
    );

    writeField("Venue", item.placeName);

    // Auditorium / program details
    if (item.placeOrSchoolName) {
      writeField("School / Institution", item.placeOrSchoolName);
    }

    const firstDate = item.dates?.[0]
      ? formatDate(item.dates[0])
      : "—";

    const lastDate = item.dates?.length
      ? formatDate(item.dates[item.dates.length - 1])
      : firstDate;

    writeField(
      "Dates",
      firstDate === lastDate
        ? firstDate
        : `${firstDate} to ${lastDate}`
    );

    const bookingDetails =
      item.durationHours != null
        ? `${item.durationHours} hours  ${
            item.days === 1 ? "" : ""
          }`
        : `${item.persons ?? "—"} persons | ${
            item.students ?? "—"
          } students | ${item.days} ${
            item.days === 1 ? "day" : "days"
          }`;

    writeField("Booking Details", bookingDetails);

    if (item.durationHours != null) {
      writeField("Address", item.programAddress);

      const programType =
        item.programType === "Others" && item.otherProgramType
          ? `${item.programType}: ${item.otherProgramType}`
          : item.programType;

      writeField("Program Type", programType);
      writeField("Students / Audience", item.audienceSize);
      writeField("No. of Staff", item.staffCount);
      // writeField("VIP Person", item.vipPersonName);
      // writeField("VIP Person Position", item.vipPersonPosition);

      writeField(
        "Terms and Conditions",
        item.termsAndConditionsAccepted
          ? "Accepted"
          : "Not accepted"
      );
    }

    writeText("CHARGES & REFUND BREAKDOWN", {
      font: "Helvetica-Bold",
      fontSize: 7.5,
      color: colors.brown,
      gap: 5,
    });

    const electricityRatePerUnit =
      item.electricityRatePerUnit || ELECTRICITY_RATE_PER_UNIT;

    const electricityUnits =
      item.electricityUnits ??
      (
        Number(electricityRatePerUnit) > 0
          ? Number(item.electricityCharge || 0) /
            Number(electricityRatePerUnit)
          : 0
      );

    const damageCoveredByDeposit =
      item.damageCoveredByDeposit ??
      Math.min(
        Number(item.securityDepositHeld || 0),
        Number(item.damageDeduction || 0)
      );

    const damageCollection =
      item.damageCollection ??
      Math.max(
        0,
        Number(item.damageDeduction || 0) -
          Number(item.securityDepositHeld || 0)
      );

    const depositAfterDamage = Math.max(
      0,
      Number(item.securityDepositHeld || 0) -
        Number(item.damageDeduction || 0)
    );

    const electricityOverageFromDeposit =
      item.electricityOverageFromDeposit ??
      Math.min(
        depositAfterDamage,
        Number(item.electricityOverage || 0)
      );

    const electricityCollection =
      item.electricityCollection ??
      Math.max(
        0,
        Number(item.electricityOverage || 0) -
          depositAfterDamage
      );

    const rows = [
      ["Venue charges (not refunded)", item.venueCharges],
      ["Security deposit held", item.securityDepositHeld],
      // electricity held
      ["Electricity held", item.electricityHeld],
      ["Damage assessed", item.damageDeduction],
      ["Damage covered by security deposit", -damageCoveredByDeposit],
      ["Damage amount to collect", damageCollection],
      [
        `Electricity consumed (${Number(electricityUnits).toFixed(2)} units x Rs ${electricityRatePerUnit}/unit)`,
        -item.electricityCharge,
      ],
      [
        "Electricity overage settled from deposit",
        -electricityOverageFromDeposit,
      ],
      ["Electricity amount to collect", electricityCollection],
      ["Security deposit refunded", item.securityDepositRefund],
      
      ["Electricity refunded", item.electricityRefund],
    ];

    rows.forEach(([label, amount]) => {
      writeAmountRow(label, amount);
    });

    if (index < items.length - 1) {
      drawLine();
    }
  }

  // FINAL SUMMARY
  drawLine();

  writeText("FINAL SUMMARY", {
    font: "Helvetica-Bold",
    fontSize: 8,
    color: colors.navy,
    gap: 7,
  });

  writeText(`TOTAL REFUND: ${formatAmount(booking.refundAmount)}`, {
    font: "Helvetica-Bold",
    fontSize: 9,
    color: colors.brown,
    align: "right",
    gap: 7,
  });

  const collectionAmount = Number(
    booking.refundDetails.collectionAmount ??
      items.reduce((total, item) => {
        const damageCollection =
          item.damageCollection ??
          Math.max(
            0,
            Number(item.damageDeduction || 0) -
              Number(item.securityDepositHeld || 0)
          );

        const depositAfterDamage = Math.max(
          0,
          Number(item.securityDepositHeld || 0) -
            Number(item.damageDeduction || 0)
        );

        const electricityOverage =
          item.electricityOverage ??
          Math.max(
            0,
            Number(item.electricityCharge || 0) -
              Number(item.electricityHeld || 0)
          );

        const electricityCollection =
          item.electricityCollection ??
          Math.max(0, electricityOverage - depositAfterDamage);

        return total + damageCollection + electricityCollection;
      }, 0)
  );

  writeText(
    `TOTAL AMOUNT TO COLLECT: ${formatAmount(collectionAmount)}`,
    {
      font: "Helvetica-Bold",
      fontSize: 8,
      color: colors.brown,
      align: "right",
      gap: 8,
    }
  );

  drawLine();

  writeText("Thank You", {
    font: "Helvetica-Bold",
    fontSize: 8,
    color: colors.navy,
    align: "center",
    gap: 3,
  });

  writeText("Please retain this receipt for your records.", {
    fontSize: 6.5,
    color: colors.muted,
    align: "center",
    gap: 5,
  });

  doc.end();

  return pdfPromise;
}


  static _getEntryFee(booking) {
    // Preserve the amount paid even if ticket types have since been repriced.
    const venueTotal = booking.bookingType === "ANNEXURE"
      ? TicketService._getAnnexureReceiptItems(booking).reduce(
          (sum, item) => sum + item.itemTotal, 0
        )
      : 0;
    const amount = Number(booking.totalAmount) - venueTotal -
      Number(booking.otherActivityElectricityAmount || 0);
    return Math.round(amount * 100) / 100;
  }

  static _getAnnexureReceiptItems(booking) {
    const groupedItems = new Map();
    for (const item of booking.annexureItems || []) {
      const time = new Date(item.slotDateTime).toISOString().slice(11, 16);
      const key = [
        item.placeId,
        time,
        item.durationHours ?? "",
        item.persons ?? 0,
        item.students ?? 0,
      ].join(":");
      const group = groupedItems.get(key) || {
        ...item,
        amount: 0,
        securityDeposit: 0,
        hasStoredSecurityDeposit: true,
        slotDates: [],
      };
      group.amount += Number(item.amount || 0);
      if (item.securityDeposit == null) {
        group.hasStoredSecurityDeposit = false;
      } else {
        group.securityDeposit += Number(item.securityDeposit);
      }
      group.slotDates.push(item.slotDateTime);
      groupedItems.set(key, group);
    }

    return Array.from(groupedItems.values())
      .map((item) => {
        const sortedDates = item.slotDates.sort(
          (first, second) => new Date(first) - new Date(second),
        );
        const option = item.place?.annexureOption;
        const dayCount = sortedDates.length;
        const venueCharges = Number(item.amount || 0);
        const securityDeposit = item.hasStoredSecurityDeposit
          ? item.securityDeposit
          : (SECURITY_DEPOSIT_BY_OPTION[option] || 0) * dayCount;
        const electricity =
          (ELECTRICITY_CHARGE_BY_OPTION[option]?.[item.durationHours] || 0) *
          dayCount;

        return {
          ...item,
          firstSlotDateTime: sortedDates[0],
          lastSlotDateTime: sortedDates[sortedDates.length - 1],
          dayCount,
          venueCharges,
          securityDeposit,
          electricity,
          itemTotal: venueCharges + securityDeposit + electricity,
        };
      });
  }

  static _drawAnnexureReceipt(doc, booking, activityQrImage) {
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const margin = 42;
    const contentWidth = pageWidth - margin * 2;
    const colors = {
      navy: "#0b2149",
      brown: "#994113",
      gold: "#b8860b",
      text: "#333333",
      muted: "#64748b",
      border: "#e2e8f0",
      background: "#f8fafc",
      cream: "#f8f5ef",
    };
    const venueNames = [
      ...new Set(
        (booking.annexureItems || [])
          .map((item) => item.place?.name)
          .filter(Boolean)
      ),
    ];
    const isElectricityOnlyBooking =
      booking.bookingType === "ENTRY_FEE" &&
      !booking.tickets?.length &&
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const receiptTitle = isElectricityOnlyBooking
      ? "Electricity Charges Receipt"
      : venueNames.join(", ") || booking.place?.name || "Venue Booking";
    let cursorY = 0;

    const drawHeader = () => {
      const logoPath = getTicketLogoPath();
      if (logoPath)
        doc.image(logoPath, (pageWidth - 155) / 2, 12, {
          fit: [155, 60],
          align: "center",
          valign: "center",
        });
      doc
        .font("Helvetica-Bold")
        .fontSize(14)
        .fillColor(colors.navy)
        .text(receiptTitle, margin, 72, {
          width: contentWidth,
          height: 20,
          align: "center",
          ellipsis: true,
        });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(colors.muted)
        .text(`Location: ${booking.location?.name || "—"}`, margin, 98, {
          width: contentWidth,
          align: "center",
        });
      cursorY = 132;
    };

    const drawField = (label, value, x, y, width) => {
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor(colors.muted)
        .text(label.toUpperCase(), x, y, { width });
      doc
        .font("Helvetica-Bold")
        .fontSize(10)
        .fillColor(colors.text)
        .text(String(value || "—"), x, y + 12, {
          width,
          height: 14,
          lineBreak: false,
          ellipsis: true,
        });
    };
    const normalizeDetailValue = (value) => String(value ?? "").trim() || "—";
    const measureVenueDetail = (value, width) => {
      doc.font("Helvetica-Bold").fontSize(9);
      return (
        12 +
        doc.heightOfString(normalizeDetailValue(value), {
          width,
          lineGap: 1,
        })
      );
    };
    const drawVenueDetail = (label, value, x, y, width) => {
      const normalizedValue = normalizeDetailValue(value);
      doc
        .font("Helvetica")
        .fontSize(7)
        .fillColor(colors.muted)
        .text(label.toUpperCase(), x, y, { width });
      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(colors.text)
        .text(normalizedValue, x, y + 10, { width, lineGap: 1 });
      return measureVenueDetail(normalizedValue, width);
    };

    drawHeader();

    const locationDetails = [
      booking.location?.name,
      booking.location?.city,
      booking.location?.state,
      booking.location?.address,
    ].filter(Boolean);
    const columnGap = 18;
    const columnWidth = (contentWidth - columnGap) / 2;
    const rightColumnX = margin + columnWidth + columnGap;
    const bookingDetailsCardHeight = activityQrImage ? 294 : 196;

    doc
      .roundedRect(margin, cursorY, contentWidth, bookingDetailsCardHeight, 8)
      .fillAndStroke(colors.background, colors.border);
    doc
      .font("Helvetica-Bold")
      .fontSize(11)
      .fillColor(colors.navy)
      .text("Booking and payment details", margin + 14, cursorY + 12);
    drawField(
      "Booking ID",
      String(booking.id || "")
        .slice(-12)
        .toUpperCase(),
      margin + 14,
      cursorY + 34,
      columnWidth - 14
    );
    drawField(
      "Contact number",
      booking.phone,
      rightColumnX,
      cursorY + 34,
      columnWidth - 14
    );
    drawField(
      "Payment method",
      booking.paymentMethod,
      margin + 14,
      cursorY + 64,
      columnWidth - 14
    );
    drawField(
      "Booking status",
      booking.status,
      rightColumnX,
      cursorY + 64,
      columnWidth - 14
    );
    drawField(
      "Selected location",
      locationDetails.join(", "),
      margin + 14,
      cursorY + 94,
      contentWidth - 28
    );

    drawField(
      "Transaction ID",
      booking.txnId,
      margin + 14,
      cursorY + 124,
      columnWidth - 14
    );
    drawField(
      "Payment ID",
      TicketService.getPaymentReference(booking),
      rightColumnX,
      cursorY + 124,
      columnWidth - 14
    );
    const bookedAt = new Date(booking.createdAt);
    drawField(
      "Booking date",
      Number.isNaN(bookedAt.getTime())
        ? "—"
        : indiaDateFormatter.format(bookedAt),
      margin + 14,
      cursorY + 154,
      columnWidth - 14
    );
    drawField(
      "Booking time",
      Number.isNaN(bookedAt.getTime())
        ? "—"
        : indiaTimeFormatter.format(bookedAt),
      rightColumnX,
      cursorY + 154,
      columnWidth - 14
    );

    if (activityQrImage) {
      const qrSize = 92;
      const qrY = cursorY + 181;
      doc.image(activityQrImage, (pageWidth - qrSize) / 2, qrY, {
        fit: [qrSize, qrSize],
      });
      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(colors.navy)
        .text("Activity entry QR", margin, qrY + qrSize + 2, {
          width: contentWidth,
          align: "center",
        });
    }

    // drawField(
    //   "Venue contact",
    //   [booking.location?.contactNumber, booking.location?.email]
    //     .filter(Boolean)
    //     .join(" · "),
    //   margin + 14,
    //   cursorY + 184,
    //   contentWidth - 28
    // );

    cursorY += bookingDetailsCardHeight + 18;

    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .fillColor(colors.navy)
      .text(
        isElectricityOnlyBooking
          ? "Electricity charge details"
          : "Selected annexure options",
        margin,
        cursorY
      );
    cursorY += 22;

    const receiptItems = TicketService._getAnnexureReceiptItems(booking);

    let venueChargesTotal = 0;
    let securityDepositTotal = 0;
    let electricityTotal = 0;

    for (const item of receiptItems) {
      const detailColumnWidth = (contentWidth - 42) / 2;
      const detailLeftX = margin + 14;
      const detailRightX = detailLeftX + detailColumnWidth + 14;
      const fullDetailWidth = contentWidth - 28;
      const hasVenueDetails =
        item.durationHours != null &&
        [
          item.placeOrSchoolName,
          item.programAddress,
          item.audienceSize,
          item.staffCount,
          item.programType,
          item.vipPersonName,
          item.vipPersonPosition,
        ].some((value) => value !== null && value !== undefined && value !== "");
      const programType =
        item.programType === "Others" && item.otherProgramType
          ? `${item.programType}: ${item.otherProgramType}`
          : item.programType;
      const detailRows = hasVenueDetails
        ? [
            [
              {
                label: "School / Institution",
                value: item.placeOrSchoolName,
                x: detailLeftX,
                width: fullDetailWidth,
              },
            ],
            [
              {
                label: "Address",
                value: item.programAddress,
                x: detailLeftX,
                width: fullDetailWidth,
              },
            ],
            [
              {
                label: "Program type",
                value: programType,
                x: detailLeftX,
                width: detailColumnWidth,
              },
              {
                label: "Students / audience",
                value: item.audienceSize,
                x: detailRightX,
                width: detailColumnWidth,
              },
            ],
            [
              {
                label: "No. of staff",
                value: item.staffCount,
                x: detailLeftX,
                width: detailColumnWidth,
              },
              {
                label: "VIP person",
                value: item.vipPersonName,
                x: detailRightX,
                width: detailColumnWidth,
              },
             
            ],
            [
               {
                label: "VIP person position",
                value: item.vipPersonPosition,
                x: detailRightX,
                width: detailColumnWidth,
              },
              {
                label: "Terms and conditions",
                value: item.termsAndConditionsAccepted
                  ? "Accepted"
                  : "Accepted",
                x: detailLeftX,
                width: fullDetailWidth,
              },
            ],
          ]
        : [];
      const detailsHeight = detailRows.reduce(
        (height, row) =>
          height +
          Math.max(
            ...row.map((field) =>
              measureVenueDetail(field.value, field.width),
            ),
          ) +
          5,
        0,
      );
      const cardHeight = hasVenueDetails ? 150 + detailsHeight : 158;
      if (cursorY + cardHeight > pageHeight - margin) {
        doc.addPage();
        drawHeader();
        doc
          .font("Helvetica-Bold")
          .fontSize(13)
          .fillColor(colors.navy)
          .text("Selected annexure options", margin, cursorY);
        cursorY += 22;
      }

      const dateOptions = {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "UTC",
      };
      const startDate = new Date(item.firstSlotDateTime).toLocaleDateString(
        "en-IN",
        dateOptions
      );
      const endDate = new Date(item.lastSlotDateTime).toLocaleDateString(
        "en-IN",
        dateOptions
      );
      const dateRange =
        startDate === endDate ? startDate : `${startDate} to ${endDate}`;
      const slot = new Date(item.firstSlotDateTime);
      const time = slot.toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "UTC",
      });
      const timeText = ["C", "D"].includes(
        String(item.place?.annexure || "").toUpperCase()
      )
        ? ""
        : ` · ${time}`;
      const { dayCount, venueCharges, securityDeposit, electricity, itemTotal } =
        item;
      const bookingDetails =
        item.durationHours != null
          ? `Duration: ${item.durationHours} hours · ${dayCount} ${dayCount === 1 ? "day" : "days"}`
          : `Persons: ${item.persons} · Students: ${item.students}`;
      const option = item.place.annexureOption;

      venueChargesTotal += venueCharges;
      securityDepositTotal += securityDeposit;
      electricityTotal += electricity;

      doc
        .roundedRect(margin, cursorY, contentWidth, cardHeight, 8)
        .fillAndStroke(colors.cream, colors.gold);
      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .fillColor(colors.navy)
        .text(
          `${item.place.annexure || "Annexure"}${option ? ` - ${option}` : ""}`,
          margin + 14,
          cursorY + 10,
          { width: contentWidth - 28 }
        );
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(colors.text)
        .text(`Venue: ${item.place.name}`, margin + 14, cursorY + 29, {
          width: contentWidth - 28,
          height: 14,
        })
        .text(
          `Program Date: ${dateRange}${timeText} `,
          margin + 14,
          cursorY + 47,
          { width: contentWidth - 28, height: 14 }
        )
        .text(bookingDetails, margin + 14, cursorY + 65, {
          width: contentWidth - 28,
          height: 14,
        });

      let detailY = cursorY + 84;
      for (const row of detailRows) {
        const rowHeights = row.map((field) =>
          drawVenueDetail(
            field.label,
            field.value,
            field.x,
            detailY,
            field.width,
          ),
        );
        detailY += Math.max(...rowHeights) + 5;
      }

      const priceY = hasVenueDetails ? detailY + 3 : cursorY + 87;
      const priceColumnWidth = (contentWidth - 42) / 2;
      const priceRightX = margin + 14 + priceColumnWidth + 14;
      drawField(
        "Venue charges",
        `Rs ${venueCharges.toFixed(2)}`,
        margin + 14,
        priceY,
        priceColumnWidth
      );
      drawField(
        "Security deposit",
        `Rs ${securityDeposit.toFixed(2)}`,
        priceRightX,
        priceY,
        priceColumnWidth
      );
      drawField(
        "Electricity",
        `Rs ${electricity.toFixed(2)}`,
        margin + 14,
        priceY + 25,
        priceColumnWidth
      );
      drawField(
        "Option total",
        `Rs ${itemTotal.toFixed(2)}`,
        priceRightX,
        priceY + 25,
        priceColumnWidth
      );
      cursorY += cardHeight + 10;
    }

    const hasActivityElectricityCharge =
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const activityElectricityAmount = Number(
      booking.otherActivityElectricityAmount || 0,
    );
    if (hasActivityElectricityCharge) {
      const chargeCardHeight = 66;
      const bookedAt = new Date(booking.createdAt);
      const visitDateValue = booking.otherActivityElectricityVisitDate;
      const visitDate = visitDateValue ? new Date(visitDateValue) : null;
      const bookingDateTime = Number.isNaN(bookedAt.getTime())
        ? "—"
        : `${indiaDateFormatter.format(bookedAt)} ${indiaTimeFormatter.format(bookedAt)}`;
      const visitDateText = !visitDate || Number.isNaN(visitDate.getTime())
        ? "—"
        : indiaDateFormatter.format(visitDate);
      if (cursorY + chargeCardHeight > pageHeight - margin) {
        doc.addPage();
        drawHeader();
      }
      doc
        .roundedRect(margin, cursorY, contentWidth, chargeCardHeight, 8)
        .fillAndStroke("#fff7ed", "#fed7aa")
        .font("Helvetica-Bold")
        .fontSize(10)
        .fillColor(colors.navy)
        .text("Other Activities electricity charge", margin + 14, cursorY + 8, {
          width: contentWidth - 120,
        })
        .font("Helvetica")
        .fontSize(9)
        .fillColor(colors.text)
        .text(
          `${booking.otherActivityElectricityName} · ${booking.otherActivityElectricityUnits} units x Rs ${booking.otherActivityElectricityRatePerUnit || ELECTRICITY_RATE_PER_UNIT}/unit`,
          margin + 14,
          cursorY + 25,
          { width: contentWidth - 28, ellipsis: true },
        )
        .text(
          `Booking date/time: ${bookingDateTime} · Program date: ${visitDateText}`,
          margin + 14,
          cursorY + 43,
          { width: contentWidth - 28, ellipsis: true },
        )
        .font("Helvetica-Bold")
        .fontSize(10)
        .fillColor(colors.navy)
        .text(
          `Rs ${activityElectricityAmount.toFixed(2)}`,
          margin + 14,
          cursorY + 8,
          { width: contentWidth - 28, align: "right" },
        );
      cursorY += chargeCardHeight + 10;
    }

    const summaryRows = isElectricityOnlyBooking
      ? [["Other Activities electricity", activityElectricityAmount]]
      : [
          ["Venue charges", venueChargesTotal],
          ["Security deposit", securityDepositTotal],
          ["Electricity (Rs.15 per unit)", electricityTotal],
        ];
    if (hasActivityElectricityCharge && !isElectricityOnlyBooking) {
      summaryRows.push([
        "Other Activities electricity",
        activityElectricityAmount,
      ]);
    }
    if (booking.tickets?.length) {
      summaryRows.push(["Entry fee", TicketService._getEntryFee(booking)]);
    }
    const extraHeight = (summaryRows.length - 3) * 19;
    const totalSummaryHeight = isElectricityOnlyBooking
      ? 78
      : 105 + extraHeight;
    if (cursorY + totalSummaryHeight > pageHeight - margin) {
      doc.addPage();
      drawHeader();
    }

    doc
      .roundedRect(margin, cursorY, contentWidth, totalSummaryHeight, 8)
      .fillAndStroke("#fff7ed", "#fed7aa");
    summaryRows.forEach(([label, amount], index) => {
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(colors.text)
        .text(
          label,
          margin + 14,
          cursorY + (isElectricityOnlyBooking ? 12 : 13 + index * 19),
        );
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(colors.text)
        .text(
          `Rs ${Number(amount).toFixed(2)}`,
          margin + 14,
          cursorY + (isElectricityOnlyBooking ? 12 : 13 + index * 19),
          { width: contentWidth - 28, align: "right" }
        );
    });

    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .fillColor(colors.brown)
      .text(
        `Combined total: Rs ${Number(booking.totalAmount).toLocaleString(
          "en-IN",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }
        )}`,
        margin + 14,
        cursorY +
          (isElectricityOnlyBooking
            ? 49
            : 73 + extraHeight),
        { width: contentWidth - 28, align: "right" }
      );
  }

  static _drawThermalAnnexureReceipt(doc, booking, activityQrImage, pageSize) {
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const margin = 12;
    const contentWidth = pageWidth - margin * 2;
    const colors = {
      navy: "#0b2149",
      brown: "#994113",
      gold: "#b8860b",
      text: "#333333",
      muted: "#64748b",
      border: "#e2e8f0",
      background: "#f8fafc",
      cream: "#f8f5ef",
    };
    const venueNames = [
      ...new Set(
        (booking.annexureItems || [])
          .map((item) => item.place?.name)
          .filter(Boolean),
      ),
    ];
    const isElectricityOnlyBooking =
      booking.bookingType === "ENTRY_FEE" &&
      !booking.tickets?.length &&
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const receiptTitle = isElectricityOnlyBooking
      ? "Electricity Charges Receipt"
      : venueNames.join(", ") || booking.place?.name || "Venue Booking";
    let cursorY = 12;

    const normalizeValue = (value) => String(value ?? "").trim() || "—";
    const measureField = (value, width = contentWidth) => {
      doc.font("Helvetica-Bold").fontSize(8);
      return 7 + doc.heightOfString(normalizeValue(value), { width }) + 1;
    };
    const drawField = (label, value, x, y, width = contentWidth) => {
      const normalizedValue = normalizeValue(value);
      doc
        .font("Helvetica")
        .fontSize(6)
        .fillColor(colors.muted)
        .text(label.toUpperCase(), x, y, { width });
      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(colors.text)
        .text(normalizedValue, x, y + 7, { width });
      return measureField(normalizedValue, width);
    };
    const drawHeader = () => {
      const logoPath = getTicketLogoPath();
      if (logoPath) {
        doc.image(
          logoPath,
          (pageWidth - contentWidth) / 2,
          cursorY,
          { fit: [contentWidth, 36] },
        );
      }

      let headerY = cursorY + 40;
      doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.navy);
      const titleHeight = doc.heightOfString(receiptTitle, {
        width: contentWidth,
        align: "center",
      });
      doc.text(receiptTitle, margin, headerY, {
        width: contentWidth,
        align: "center",
      });
      headerY += titleHeight + 5;

      const locationText = `Location: ${booking.location?.name || "—"}`;
      doc.font("Helvetica").fontSize(7).fillColor(colors.muted);
      const locationHeight = doc.heightOfString(locationText, {
        width: contentWidth,
        align: "center",
      });
      doc
        .text(locationText, margin, headerY, {
          width: contentWidth,
          align: "center",
        });
      cursorY = headerY + locationHeight + 10;
    };
    const startNextPage = () => {
      doc.addPage({ size: pageSize, margin: 0 });
      cursorY = 12;
      drawHeader();
    };
    const ensureSpace = (height) => {
      if (cursorY + height > pageHeight - margin) {
        startNextPage();
      }
    };

    drawHeader();

    const locationDetails = [
      booking.location?.name,
      booking.location?.city,
      booking.location?.state,
      booking.location?.address,
    ].filter(Boolean);
    const bookedAt = new Date(booking.createdAt);
    const bookingFields = [
      [
        "Booking ID",
        String(booking.id || "")
          .slice(-12)
          .toUpperCase(),
      ],
      ["Contact number", booking.phone],
      [
        "Payment method / booking status",
        `${booking.paymentMethod || "—"} / ${booking.status || "—"}`,
      ],
      ["Selected location", locationDetails.join(", ")],
      ["Transaction ID", booking.txnId],
      ["Payment ID", TicketService.getPaymentReference(booking)],
      [
        "Booking date / time",
        Number.isNaN(bookedAt.getTime())
          ? "—"
          : `${indiaDateFormatter.format(bookedAt)} · ${indiaTimeFormatter.format(bookedAt)}`,
      ],
    ];
    const bookingDetailsHeight =
      20 +
      bookingFields.reduce(
        (height, [, value]) => height + measureField(value, contentWidth - 18),
        0,
      ) +
      (activityQrImage ? 88 : 0) +
      6;
    ensureSpace(bookingDetailsHeight + 8);

    doc
      .roundedRect(margin, cursorY, contentWidth, bookingDetailsHeight, 6)
      .fillAndStroke(colors.background, colors.border);
    let fieldY = cursorY + 8;
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(colors.navy)
      .text("Booking and payment details", margin + 9, fieldY, {
        width: contentWidth - 18,
      });
    fieldY += 15;
    for (const [label, value] of bookingFields) {
      fieldY += drawField(label, value, margin + 9, fieldY, contentWidth - 18);
    }

    if (activityQrImage) {
      const qrSize = 68;
      const qrY = fieldY + 2;
      doc.image(activityQrImage, (pageWidth - qrSize) / 2, qrY, {
        fit: [qrSize, qrSize],
      });
      doc
        .font("Helvetica-Bold")
        .fontSize(7)
        .fillColor(colors.navy)
        .text("Activity entry QR", margin, qrY + qrSize + 2, {
          width: contentWidth,
          align: "center",
        });
    }
    cursorY += bookingDetailsHeight + 8;

    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor(colors.navy)
      .text(
        isElectricityOnlyBooking
          ? "Electricity charge details"
          : "Selected annexure options",
        margin,
        cursorY,
      );
    cursorY += 17;

    const receiptItems = TicketService._getAnnexureReceiptItems(booking);

    let venueChargesTotal = 0;
    let securityDepositTotal = 0;
    let electricityTotal = 0;

    for (const item of receiptItems) {
      const option = item.place?.annexureOption;
      const {
        dayCount,
        venueCharges,
        securityDeposit,
        electricity,
        itemTotal,
      } = item;
      const dateOptions = {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "UTC",
      };
      const startDate = new Date(item.firstSlotDateTime).toLocaleDateString(
        "en-IN",
        dateOptions,
      );
      const endDate = new Date(item.lastSlotDateTime).toLocaleDateString(
        "en-IN",
        dateOptions,
      );
      const dateRange =
        startDate === endDate ? startDate : `${startDate} to ${endDate}`;
      const time = new Date(item.firstSlotDateTime).toLocaleTimeString(
        "en-IN",
        {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
          timeZone: "UTC",
        },
      );
      const timeText = ["C", "D"].includes(
        String(item.place?.annexure || "").toUpperCase()
      )
        ? ""
        : ` · ${time}`;
      const bookingDetails =
        item.durationHours != null
          ? `Duration: ${item.durationHours} hours`
          : `Persons: ${item.persons} · Students: ${item.students}`;
      const programType =
        item.programType === "Others" && item.otherProgramType
          ? `${item.programType}: ${item.otherProgramType}`
          : item.programType;
      const details = [
        ["Venue", item.place?.name],
        [
          "Program date",
          `${dateRange}${timeText}`,
        ],
        ["Booking details", bookingDetails],
        ["School / Institution", item.placeOrSchoolName],
        ["Address", item.programAddress],
        ["Program type", programType],
        ["Students / audience", item.audienceSize],
        ["No. of staff", item.staffCount],
        ["VIP person", item.vipPersonName],
        ["VIP person position", item.vipPersonPosition],
        [
          "Terms and conditions",
          item.termsAndConditionsAccepted ? "Accepted" : "Accepted",
        ],
      ].filter(([, value]) => value !== null && value !== undefined && value !== "");
      const detailHeight = details.reduce(
        (height, [, value]) => height + measureField(value, contentWidth - 18),
        0,
      );
      const cardHeight = 24 + detailHeight + 50;
      ensureSpace(cardHeight + 10);

      doc
        .roundedRect(margin, cursorY, contentWidth, cardHeight, 6)
        .fillAndStroke(colors.cream, colors.gold);
      let itemY = cursorY + 9;
      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(colors.navy)
        .text(
          `${item.place?.annexure || "Annexure"}${option ? ` - ${option}` : ""}`,
          margin + 9,
          itemY,
          { width: contentWidth - 18 },
        );
      itemY += 17;
      for (const [label, value] of details) {
        itemY += drawField(label, value, margin + 9, itemY, contentWidth - 18);
      }

      const amountRows = [
        ["Venue charges", venueCharges],
        ["Security deposit (Refundable)", securityDeposit],
        ["Electricity Charges (as per consume)", electricity],
        ["Option total", itemTotal],
      ];
      itemY += 2;
      amountRows.forEach(([label, amount], index) => {
        doc
          .font(index === amountRows.length - 1 ? "Helvetica-Bold" : "Helvetica")
          .fontSize(index === amountRows.length - 1 ? 8 : 7)
          .fillColor(index === amountRows.length - 1 ? colors.brown : colors.text)
          .text(label, margin + 9, itemY, { width: contentWidth - 18 });
        doc.text(
          `Rs ${Number(amount).toFixed(2)}`,
          margin + 9,
          itemY,
          { width: contentWidth - 18, align: "right" },
        );
        itemY += 11;
      });
      cursorY += cardHeight + 6;

      venueChargesTotal += venueCharges;
      securityDepositTotal += securityDeposit;
      electricityTotal += electricity;
    }

    const hasActivityElectricityCharge =
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const activityElectricityAmount = Number(
      booking.otherActivityElectricityAmount || 0,
    );
    if (hasActivityElectricityCharge) {
      const chargeCardHeight = 54;
      const bookedAt = new Date(booking.createdAt);
      const visitDateValue = booking.otherActivityElectricityVisitDate;
      const visitDate = visitDateValue ? new Date(visitDateValue) : null;
      const bookingDateTime = Number.isNaN(bookedAt.getTime())
        ? "—"
        : `${indiaDateFormatter.format(bookedAt)} ${indiaTimeFormatter.format(bookedAt)}`;
      const visitDateText = !visitDate || Number.isNaN(visitDate.getTime())
        ? "—"
        : indiaDateFormatter.format(visitDate);
      ensureSpace(chargeCardHeight + 10);
      doc
        .roundedRect(margin, cursorY, contentWidth, chargeCardHeight, 6)
        .fillAndStroke("#fff7ed", "#fed7aa")
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(colors.navy)
        .text("Other Activities electricity charge", margin + 9, cursorY + 7, {
          width: contentWidth - 18,
        })
        .font("Helvetica")
        .fontSize(7)
        .fillColor(colors.text)
        .text(
          `${booking.otherActivityElectricityName} · ${booking.otherActivityElectricityUnits} units x Rs ${booking.otherActivityElectricityRatePerUnit || ELECTRICITY_RATE_PER_UNIT}/unit · Rs ${activityElectricityAmount.toFixed(2)}`,
          margin + 9,
          cursorY + 19,
          { width: contentWidth - 18, ellipsis: true },
        )
        .text(
          `Booking: ${bookingDateTime} · Program: ${visitDateText}`,
          margin + 9,
          cursorY + 33,
          { width: contentWidth - 18, ellipsis: true },
        );
      cursorY += chargeCardHeight + 6;
    }

    const summaryRows = isElectricityOnlyBooking
      ? [["Other Activities electricity", activityElectricityAmount]]
      : [
          ["Venue charges", venueChargesTotal],
          ["Security deposit", securityDepositTotal],
          ["Electricity", electricityTotal],
        ];
    if (hasActivityElectricityCharge && !isElectricityOnlyBooking) {
      summaryRows.push([
        "Other Activities electricity",
        activityElectricityAmount,
      ]);
    }
    if (booking.tickets?.length) {
      summaryRows.push(["Entry fee", TicketService._getEntryFee(booking)]);
    }
    const extraHeight = (summaryRows.length - 3) * 11;
    const summaryHeight = isElectricityOnlyBooking
      ? 58
      : 70 + extraHeight;
    ensureSpace(summaryHeight);
    doc
      .roundedRect(margin, cursorY, contentWidth, summaryHeight, 6)
      .fillAndStroke("#fff7ed", "#fed7aa");
    summaryRows.forEach(([label, amount], index) => {
      const rowY = cursorY + (isElectricityOnlyBooking ? 8 : 8 + index * 11);
      doc
        .font("Helvetica")
        .fontSize(7)
        .fillColor(colors.text)
        .text(label, margin + 9, rowY, { width: contentWidth - 18 });
      doc.text(`Rs ${Number(amount).toFixed(2)}`, margin + 9, rowY, {
        width: contentWidth - 18,
        align: "right",
      });
    });
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(colors.brown)
      .text(
        `Combined total: Rs ${Number(booking.totalAmount).toLocaleString(
          "en-IN",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          },
        )}`,
        margin + 9,
        cursorY +
          (isElectricityOnlyBooking
            ? 35
            : 51 + extraHeight),
        { width: contentWidth - 18, align: "right" },
      );
    return Math.ceil(cursorY + summaryHeight + margin + 12);
  }

  static _drawEntryFeeTicket(
    doc,
    {
      booking,
      ticket,
      quantity,
      ticketSummary,
      qrImage,
      formattedDate,
      formattedTime,
      index,
      total,
      cardY,
      cardHeight,
      colors,
      format,
    }
  ) {
    const pageWidth = doc.page.width;
    const isA4 = format === "a4";
    const cardX = isA4 ? 28 : 12;
    const cardW = pageWidth - cardX * 2;
    const contentX = cardX + (isA4 ? 18 : 10);
    const contentW = cardW - (isA4 ? 36 : 20);
    const hasActivityElectricityCharge =
      booking.bookingType === "ENTRY_FEE" &&
      index === 0 &&
      Number(booking.otherActivityElectricityUnits || 0) > 0;
    const activityElectricityAmount = hasActivityElectricityCharge
      ? Number(booking.otherActivityElectricityAmount || 0)
      : 0;
    const price = TicketService._getEntryFee(booking);

    doc
      .roundedRect(cardX, cardY, cardW, cardHeight, isA4 ? 14 : 8)
      .fillAndStroke("#ffffff", colors.gold);
    doc
      .roundedRect(
        cardX + (isA4 ? 8 : 4),
        cardY + (isA4 ? 8 : 4),
        cardW - (isA4 ? 16 : 8),
        cardHeight - (isA4 ? 16 : 8),
        isA4 ? 10 : 6,
      )
      .dash(3, { space: 3 })
      .lineWidth(0.5)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    const logoPath = getTicketLogoPath();
    if (logoPath) {
      const logoWidth = contentW;
      doc.image(
        logoPath,
        (pageWidth - logoWidth) / 2,
        cardY + (isA4 ? 18 : 10),
        {
          fit: [logoWidth, isA4 ? 120 : 42],
        },
      );
    }

    const officialY = cardY + (isA4 ? 140 : 54);
    const titleY = cardY + (isA4 ? 164 : 68);
    const numberY = cardY + (isA4 ? 199 : 91);
    const dividerY = cardY + (isA4 ? 228 : 107);

    doc
      .font("Helvetica-Bold")
      .fontSize(isA4 ? 10 : 7)
      .fillColor(colors.jaipurDark)
      .text("OFFICIAL BOOKING TICKET", contentX, officialY, {
        width: contentW,
        align: "center",
        characterSpacing: isA4 ? 2 : 1.2,
      })
      .font("Helvetica-Bold")
      .fontSize(isA4 ? 25 : 15)
      .fillColor(colors.royalBlue)
      .text("Entry Ticket", contentX, titleY, {
        width: contentW,
        align: "center",
      })
      .font("Helvetica-Bold")
      .fontSize(isA4 ? 10 : 7)
      .fillColor(colors.jaipurDark)
      .text(
        quantity > 1
          ? `GROUP ENTRY · ${quantity} VISITORS`
          : `TICKET ${index + 1} OF ${total}`,
        contentX,
        numberY,
        {
          width: contentW,
          align: "center",
          characterSpacing: isA4 ? 1.5 : 1,
        },
      );

    doc
      .moveTo(contentX, dividerY)
      .lineTo(contentX + contentW, dividerY)
      .dash(2, { space: 3 })
      .lineWidth(0.6)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    const drawField = (label, value, x, y, width) => {
      doc
        .font("Helvetica-Bold")
        .fontSize(isA4 ? 9 : 6)
        .fillColor(colors.gray)
        .text(label.toUpperCase(), x, y, { width });
      doc
        .font("Helvetica-Bold")
        .fontSize(isA4 ? 14 : 9)
        .fillColor(colors.royalBlue)
        .text(String(value ?? "-"), x, y + (isA4 ? 14 : 8), {
          width,
          height: isA4 ? 26 : 18,
        });
    };

    const fieldGap = isA4 ? 24 : 10;
    const fieldW = (contentW - fieldGap) / 2;
    const rightX = contentX + fieldW + fieldGap;
    const detailsY = cardY + (isA4 ? 266 : 115);
    drawField(
      "Booking ID",
      String(booking.id || "").slice(-12).toUpperCase(),
      contentX,
      detailsY,
      fieldW
    );
    drawField("Phone", booking.phone || "-", rightX, detailsY, fieldW);
    if (isA4) {
      drawField("Date of Visit", formattedDate, contentX, detailsY + 58, fieldW);
      drawField("Visiting Time", formattedTime, rightX, detailsY + 58, fieldW);
      drawField(
        "Ticket Type",
        ticketSummary
          ? "Multiple Ticket Types"
          : `${ticket.type?.name || "Entry Fee"} x ${quantity}`,
        contentX,
        detailsY + 116,
        contentW,
      );
      if (ticketSummary) {
        drawField(
          "Combined Booking Summary",
          ticketSummary,
          contentX,
          detailsY + 248,
          contentW,
        );
      }
      drawField(
        "Entry Fee",
        `Rs ${price.toFixed(2)}`,
        contentX,
        detailsY + 158,
        contentW,
      );
    if (hasActivityElectricityCharge) {
      const bookedAt = new Date(booking.createdAt);
      const visitDate = booking.otherActivityElectricityVisitDate
        ? new Date(booking.otherActivityElectricityVisitDate)
        : null;
      const bookingDateTime = Number.isNaN(bookedAt.getTime())
        ? "—"
        : `${indiaDateFormatter.format(bookedAt)} ${indiaTimeFormatter.format(bookedAt)}`;
      const visitDateText = !visitDate || Number.isNaN(visitDate.getTime())
        ? "—"
        : indiaDateFormatter.format(visitDate);
      drawField(
        "Electricity charges",
        `${booking.otherActivityElectricityName} · ${booking.otherActivityElectricityUnits} units x Rs ${booking.otherActivityElectricityRatePerUnit || ELECTRICITY_RATE_PER_UNIT}/unit · Rs ${activityElectricityAmount.toFixed(2)}`,
        contentX,
        detailsY + 190,
        contentW,
      );
      drawField(
        "Booking date/time · Program date",
        `${bookingDateTime} · ${visitDateText}`,
        contentX,
        detailsY + 215,
        contentW,
      );
      }
    } else {
      drawField(
        "Date of Visit",
        formattedDate,
        contentX,
        cardY + 145,
        contentW,
      );
      drawField(
        "Visiting Time",
        formattedTime,
        contentX,
        cardY + 168,
        contentW,
      );
      drawField(
        "Ticket Type",
        ticketSummary
          ? "Multiple Ticket Types"
          : `${ticket.type?.name || "Entry Fee"} x ${quantity}`,
        contentX,
        cardY + 191,
        contentW,
      );
      if (ticketSummary) {
        drawField(
          "Combined Booking Summary",
          ticketSummary,
          contentX,
          cardY + 237,
          contentW,
        );
      }
      drawField(
        "Entry Fee",
        `Rs ${price.toFixed(2)}`,
        contentX,
        cardY + 214,
        contentW,
      );
      if (hasActivityElectricityCharge) {
        drawField(
          "Other Activities electricity",
          `${booking.otherActivityElectricityUnits} units · Rs ${activityElectricityAmount.toFixed(2)} · Program ${indiaDateFormatter.format(new Date(booking.otherActivityElectricityVisitDate))}`,
          contentX,
          cardY + 262,
          contentW,
        );
      }
    }

    const qrSize = isA4
      ? hasActivityElectricityCharge
        ? 150
        : 190
      : hasActivityElectricityCharge
        ? 68
        : 90;
    const qrX = (pageWidth - qrSize) / 2;
    const qrY = cardY + (isA4 ? (hasActivityElectricityCharge ? 535 : 480) : hasActivityElectricityCharge ? 300 : 268);
    doc.rect(qrX - 5, qrY - 5, qrSize + 10, qrSize + 10).fill("#ffffff");
    doc.image(qrImage, qrX, qrY, { width: qrSize, height: qrSize });

    doc
      .font("Helvetica")
      .fontSize(7)
      .fillColor(colors.gray)
      .text(
        quantity > 1
          ? `Scan once to admit all ${quantity} visitors`
          : "Scan this QR at entry gate",
        contentX,
        qrY + qrSize + (isA4 ? 14 : 7),
        {
          width: contentW,
          align: "center",
        }
      );

    const footerY = cardY + cardHeight - (isA4 ? 42 : 27);
    doc
      .moveTo(contentX, footerY - (isA4 ? 14 : 8))
      .lineTo(contentX + contentW, footerY - (isA4 ? 14 : 8))
      .dash(2, { space: 3 })
      .lineWidth(0.5)
      .strokeColor(colors.gold)
      .stroke()
      .undash()
      .font("Helvetica")
      .fontSize(isA4 ? 9 : 7)
      .fillColor(colors.gray)
      .text(`Ticket ID: ${ticket.id}`, contentX, footerY, {
        width: contentW,
      });
    if (booking.paymentId || booking.txnId) {
      doc
        .font("Helvetica-Bold")
        .fontSize(isA4 ? 8 : 6)
        .fillColor(colors.gray)
        .text(
          `Payment ID: ${TicketService.getPaymentReference(booking)}`,
          contentX,
          footerY + (isA4 ? 14 : 9),
          {
            width: contentW,
            height: isA4 ? 12 : 9,
            lineBreak: false,
            ellipsis: true,
          },
        );
    }
  }

  static _drawTicketPage(
    doc,
    {
      booking,
      ticket,
      tickets,
      qrImage,
      formattedDate,
      formattedTime,
      colors,
      gstBreakdown,
      index,
      total,
      isGroupBooking,
    }
  ) {
    const isEntryFeeBooking = booking.bookingType === "ENTRY_FEE";
    const ticketTypeSummary = tickets.reduce((summary, item) => {
      const typeName = item.type?.name || "Ticket";
      summary.set(typeName, (summary.get(typeName) || 0) + 1);
      return summary;
    }, new Map());
    const ticketTypeLabel = isEntryFeeBooking
      ? "Entry Fee"
      : [...ticketTypeSummary]
          .map(([typeName, quantity]) => `${typeName} x ${quantity}`)
          .join(", ");
    const entryFee = isEntryFeeBooking
  ? tickets.reduce(
      (sum, item) =>
        sum +
        Number(item.type?.price || 0) *
          Number(item.quantity || 1),
      0
    )
  : tickets.reduce(
      (sum, item) => sum + Number(item.type?.price || 0),
      0
    );
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;

    const margin = 30;
    const cardX = margin;
    const cardY = margin;
    const cardW = pageWidth - margin * 2;
    const cardH = pageHeight - margin * 2;

    const leftX = cardX + 40;
    const rightX = cardX + cardW / 2 + 10;
    const colW = cardW / 2 - 60;

    // Background
    doc.rect(0, 0, pageWidth, pageHeight).fill(colors.sandstone);

    // Main white card
    doc.roundedRect(cardX, cardY, cardW, cardH, 20).fill("#ffffff");

    doc
      .roundedRect(cardX, cardY, cardW, cardH, 20)
      .lineWidth(1.2)
      .strokeColor(colors.gold)
      .stroke();

    // Inner border
    doc
      .roundedRect(cardX + 10, cardY + 10, cardW - 20, cardH - 20, 14)
      .dash(3, { space: 3 })
      .lineWidth(0.6)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    // ------------------------------------
    // HEADER + LARGE LOGO
    // ------------------------------------
    const logoWidth = 165;
    const logoHeight = 75;
    const logoX = cardX + 28;
    const logoY = cardY + 28;

    // Logo is optional; a missing file won't break PDF generation.
    const logoPath = getTicketLogoPath();
    if (logoPath) {
      doc.image(logoPath, logoX, logoY, {
        fit: [logoWidth, logoHeight],
        align: "left",
        valign: "center",
      });
    }

    // Centered title below the logo
    let headerY = cardY + 120;

    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor(colors.jaipurDark)
      .text("OFFICIAL BOOKING TICKET", cardX + 20, headerY, {
        width: cardW - 40,
        align: "center",
        characterSpacing: 2.5,
      });

    headerY += 27;

    doc
      .font("Times-Bold")
      .fontSize(18)
      .fillColor(colors.royalBlue)
      .text(
        isEntryFeeBooking
          ? "Entry Ticket"
          : booking.place?.name || "Heritage Monument",
        cardX + 20,
        headerY,
        {
          width: cardW - 40,
          align: "center",
        }
      );

    headerY += 37;

    doc
      .font("Helvetica")
      .fontSize(11)
      .fillColor(colors.gray)
      .text(
        booking.place?.location || "Jaipur, Rajasthan",
        cardX + 20,
        headerY,
        {
          width: cardW - 40,
          align: "center",
        }
      );
    const venueContact = [
      booking.location?.contactNumber,
      booking.location?.email,
    ]
      .filter(Boolean)
      .join(" · ");
    if (venueContact) {
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor(colors.gray)
        .text(`Contact: ${venueContact}`, cardX + 20, headerY + 15, {
          width: cardW - 40,
          align: "center",
        });
    }

    headerY += venueContact ? 42 : 25;

    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor(colors.jaipurDark)
      .text(
        isGroupBooking
          ? `GROUP ENTRY · ${booking.totalSeats} VISITORS`
          : `TICKET ${index + 1} OF ${total}`,
        cardX + 20,
        headerY,
        {
          width: cardW - 40,
          align: "center",
          characterSpacing: 2,
        }
      );
    if (booking.paymentId || booking.txnId) {
      doc
        .font("Helvetica-Bold")
        .fontSize(7)
        .fillColor(colors.jaipurDark)
        .text(
          `Payment ID: ${TicketService.getPaymentReference(booking)}`,
          cardX + 20,
          headerY + 14,
          {
            width: cardW - 40,
            height: 10,
            align: "center",
            lineBreak: false,
            ellipsis: true,
          },
        );
    }

    // Header divider
    let cursorY = headerY + 28;

    doc
      .moveTo(cardX + 40, cursorY)
      .lineTo(cardX + cardW - 40, cursorY)
      .dash(2, { space: 3 })
      .lineWidth(0.7)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    cursorY += 28;

    // ------------------------------------
    // BOOKING INFORMATION
    // ------------------------------------
    const drawField = (x, y, label, value, width = colW) => {
      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(colors.gray)
        .text(label.toUpperCase(), x, y, {
          width,
          characterSpacing: 0.8,
        });

      doc
        .font("Times-Bold")
        .fontSize(12)
        .fillColor(colors.royalBlue)
        .text(String(value ?? "-"), x, y + 14, {
          width,
          height: 30,
          ellipsis: true,
        });
    };

    drawField(
      leftX,
      cursorY,
      "Booking ID",
      String(booking.id || "")
        .slice(-12)
        .toUpperCase()
    );

    drawField(rightX, cursorY, "Phone", booking.phone || "-");

    cursorY += 47;

    drawField(leftX, cursorY, "Date of Visit", formattedDate);
    drawField(rightX, cursorY, "Visiting Time", formattedTime);

    cursorY += 47;

    drawField(leftX, cursorY, "Ticket Type", ticketTypeLabel || "-");
    drawField(rightX, cursorY, "Payment Mode", booking.paymentMethod || "-");

    cursorY += 48;

    drawField(
      leftX,
      cursorY,
      "Entry Fee",
      `Rs ${entryFee.toFixed(2)}`
    );
    drawField(
      rightX,
      cursorY,
      "Venue",
      isEntryFeeBooking ? "Entry Fee" : booking.place?.name || "-"
    );

    cursorY += 48;

    // ------------------------------------
    // VENUE + PAYMENT ID
    // ------------------------------------
    const venueWidth = cardW - 80;

    drawField(
      leftX,
      cursorY,
      "Venue location",
      booking.place?.location || "-",
      venueWidth
    );

    cursorY += 55;

    // Details divider
    doc
      .moveTo(cardX + 40, cursorY)
      .lineTo(cardX + cardW - 40, cursorY)
      .dash(3, { space: 4 })
      .lineWidth(0.7)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    // ------------------------------------
    // FOOTER POSITION
    // Reserve enough room so QR never overlaps the footer.
    // ------------------------------------
    const hasGst =
      Number(gstBreakdown?.base || 0) > 0 ||
      Number(gstBreakdown?.cgst || 0) > 0 ||
      Number(gstBreakdown?.sgst || 0) > 0;

    const footerH = hasGst ? 95 : 75;
    const footerY = cardY + cardH - footerH - 18;

    // Start below the details divider and keep the QR block above the footer.
    const qrSize = Math.min(138, Math.max(70, footerY - cursorY - 34));

    const qrX = (pageWidth - qrSize) / 2;
    const qrY = cursorY + 12;

    // White quiet zone around QR helps scanning.
    doc.rect(qrX - 8, qrY - 8, qrSize + 16, qrSize + 16).fill("#ffffff");

    if (qrImage) {
      doc.image(qrImage, qrX, qrY, {
        width: qrSize,
        height: qrSize,
      });
    }

    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(colors.gray)
      .text(
        isGroupBooking
          ? "Scan once to admit the full group"
          : "Scan this QR at entry gate",
        cardX + 20,
        qrY + qrSize + 10,
        {
          width: cardW - 40,
          align: "center",
        }
      );

    // ------------------------------------
    // FOOTER
    // ------------------------------------
    doc
      .moveTo(cardX + 25, footerY)
      .lineTo(cardX + cardW - 25, footerY)
      .dash(3, { space: 4 })
      .lineWidth(0.8)
      .strokeColor(colors.gold)
      .stroke()
      .undash();

    if (hasGst) {
      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(colors.gray)
        .text(
          `Taxable amount: Rs ${Number(gstBreakdown.base || 0).toFixed(2)}`,
          leftX,
          footerY + 9
        )
        .text(
          `CGST (${gstBreakdown.rates || "0%"}): Rs ${Number(gstBreakdown.cgst || 0).toFixed(2)}`,
          leftX,
          footerY + 22
        )
        .text(
          `SGST (${gstBreakdown.rates || "0%"}): Rs ${Number(gstBreakdown.sgst || 0).toFixed(2)}`,
          leftX,
          footerY + 35
        );
    }

    const totalLabelY = footerY + (hasGst ? 52 : 15);
    const totalAmountY = totalLabelY + 13;

    doc
      .font("Helvetica-Bold")
      .fontSize(8)
      .fillColor(colors.gray)
      .text("TOTAL FARE PAID", leftX, totalLabelY);

    doc
      .font("Times-Bold")
      .fontSize(22)
      .fillColor(colors.royalBlue)
      .text(
        `Rs ${
          isEntryFeeBooking
  ? entryFee.toFixed(2)
  : Number(booking.totalAmount || 0).toFixed(2)
        }`,
        leftX,
        totalAmountY
      );

    // Ticket ID and payment ID are kept away from QR.
    doc
      .font("Courier")
      .fontSize(7)
      .fillColor(colors.gray)
      .text(
        `${isGroupBooking ? "Booking ID" : "Ticket ID"}: ${
          isGroupBooking ? booking.id : ticket.id
        }`,
        cardX + 200,
        footerY + 15,
        {
          width: cardW - 240,
          align: "right",
          ellipsis: true,
        }
      );

    doc
      .font("Helvetica-Oblique")
      .fontSize(8)
      .fillColor(colors.gray)
      .text(
        "Please carry a valid ID proof. This ticket is non-transferable.",
        cardX + 20,
        cardY + cardH - 25,
        {
          width: cardW - 40,
          align: "center",
        }
      );
  }

  static async scanTicket(payload) {
    const { qrCode } = payload;

    let ticket = await prisma.ticket.findFirst({
      where: { OR: [{ qrCode }, { id: qrCode }] },
      include: {
        booking: true,
        type: true,
        place: true,
        user: true,
      },
    });
    let isManualBookingScan = false;

    if (!ticket) {
      const activityBooking = await prisma.booking.findFirst({
        where: { OR: [{ activityQrCode: qrCode }, { id: qrCode }] },
        include: {
          annexureItems: {
            include: { place: true },
          },
          tickets: { include: { type: true } },
        },
      });

      if (!activityBooking) {
        throw ApiError.notFound("Invalid Ticket");
      }

      const isBookingIdSearch = activityBooking.id === qrCode;
      if (isBookingIdSearch && activityBooking.tickets.length > 0) {
        ticket = {
          ...activityBooking.tickets[0],
          booking: activityBooking,
        };
        isManualBookingScan = true;
      } else if (
        isBookingIdSearch &&
        activityBooking.bookingType !== "ANNEXURE"
      ) {
        throw ApiError.notFound("No scannable tickets found for this booking");
      }

      if (ticket) {
        if (activityBooking.status !== "PAID") {
          throw ApiError.badRequest("Payment not completed");
        }
      } else {
        if (activityBooking.status !== "PAID") {
          throw ApiError.badRequest("Payment not completed");
        }

        const scannedAt = new Date();
        const updated = await prisma.booking.updateMany({
          where: {
            id: activityBooking.id,
            status: "PAID",
            activityScannedAt: null,
          },
          data: { activityScannedAt: scannedAt },
        });
        if (updated.count !== 1) {
          throw ApiError.badRequest("Activity booking already scanned");
        }

        return {
          ticket: { id: activityBooking.id, status: "SCANNED" },
          booking: { ...activityBooking, activityScannedAt: scannedAt },
          type: {
            name: [
              ...new Set(
                activityBooking.annexureItems.map((item) => item.place.name)
              ),
            ].join(", "),
          },
          groupSize: activityBooking.totalSeats,
        };
      }
    }

    // booking unpaid
    if (ticket.booking.status !== "PAID") {
      throw ApiError.badRequest("Payment not completed");
    }

    const scanByTicketType =
      !isManualBookingScan && ticket.booking.bookingType === "ANNEXURE";
    const scanGroupWhere = {
      bookingId: ticket.bookingId,
      ...(scanByTicketType ? { typeId: ticket.typeId } : {}),
    };
    const groupTickets = await prisma.ticket.findMany({
      where: scanGroupWhere,
      select: { id: true, status: true },
    });
    const isGroupBooking = groupTickets.length > 1;

    if (isGroupBooking) {
      await prisma.$transaction(async (tx) => {
        const tickets = await tx.ticket.findMany({
          where: scanGroupWhere,
          select: { id: true, status: true },
        });

        if (tickets.some((groupTicket) => groupTicket.status === "SCANNED")) {
          throw ApiError.badRequest("Group booking already scanned");
        }

        const updated = await tx.ticket.updateMany({
          where: {
            ...scanGroupWhere,
            status: { not: "SCANNED" },
          },
          data: { status: "SCANNED" },
        });

        if (updated.count !== tickets.length) {
          throw ApiError.badRequest("Group booking already scanned");
        }

        await tx.scanLog.createMany({
          data: tickets.map((groupTicket) => ({
            ticketId: groupTicket.id,
            type: "ENTRY",
          })),
        });
      });

      return {
        ticket: { ...ticket, status: "SCANNED" },
        booking: ticket.booking,
        type: ticket.type,
        groupSize: groupTickets.length,
      };
    }

    // already scanned
    if (ticket.status === "SCANNED") {
      throw ApiError.badRequest("Ticket already scanned");
    }

    // update status
    const updatedTicket = await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "SCANNED" },
    });

    // save logs
    await prisma.scanLog.create({
      data: {
        ticketId: ticket.id,
        type: "ENTRY",
      },
    });

    return {
      ticket: updatedTicket,
      booking: ticket.booking,
      type: ticket.type,
      groupSize: 1,
    };
  }
}

export default TicketService;
