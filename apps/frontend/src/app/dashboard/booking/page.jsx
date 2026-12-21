"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";

import BookingTable, {
  getBookingTypeLabel,
  getPersonTypeSummary,
} from "@/components/table/BookingTable";
import { useBookings } from "@/lib/queries/useBooking";
import StatCard from "@/components/common/StatCard";
import { useRouter } from "next/navigation";
import { useSelector } from "react-redux";
import { useTicketTypes } from "@/lib/queries/useTicketType";
import { Download, FileSpreadsheet, PlusCircle, Printer } from "lucide-react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import Button from "@/components/ui/Button";
import Link from "next/link";
import AnnexureRefundModal from "@/components/modals/AnnexureRefundModal";
import api from "@/lib/api";
import {
  getBookingRevenueAmount,
  getBookingElectricityAmount,
  getVenueBookingItems,
  isVenueBookingItem,
} from "@/lib/venueBookingAmounts";
import { ELECTRICITY_RATE_PER_UNIT } from "@/lib/placeAnnexures";

const getBookingPeriodRange = (period, date = new Date()) => {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (period === "week") {
    const daysSinceMonday = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - daysSinceMonday);
  } else if (period === "month") {
    start.setDate(1);
  } else if (period === "quarter") {
    start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1);
  } else if (period === "year") {
    start.setMonth(0, 1);
  }

  const end = new Date(start);
  if (period === "day") end.setDate(end.getDate() + 1);
  if (period === "week") end.setDate(end.getDate() + 7);
  if (period === "month") end.setMonth(end.getMonth() + 1);
  if (period === "quarter") end.setMonth(end.getMonth() + 3);
  if (period === "year") end.setFullYear(end.getFullYear() + 1);

  return { start, end };
};

const getBookingStatus = (booking) => {
  const statuses = [booking.status, booking.paymentStatus]
    .filter(Boolean)
    .map((status) => String(status).trim().toUpperCase());

  return (
    ["PAID", "PENDING", "FAILED"].find((status) =>
      statuses.includes(status),
    ) ||
    statuses[0] ||
    "N/A"
  );
};

const getPaidBookings = (data) =>
  data.filter((booking) => getBookingStatus(booking) === "PAID");

const THERMAL_REPORT_ENTRY_TYPE = {
  BOOKING: "BOOKING",
  REFUND_SETTLEMENT: "REFUND_SETTLEMENT",
};

const isDateInRange = (value, start, end) => {
  const date = new Date(value);
  return (
    !Number.isNaN(date.getTime()) &&
    date >= start &&
    date < end
  );
};

const isOnOrBefore = (value, latest) => {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date <= latest;
};

const getRefundElectricitySettlement = (booking) =>
  (booking?.refundDetails?.items || []).reduce(
    (summary, item) => {
      const electricityCharge = Number(item.electricityCharge || 0);
      const electricityRate = Number(
        item.electricityRatePerUnit || ELECTRICITY_RATE_PER_UNIT,
      );
      const recordedUnits = Number(item.electricityUnits || 0);
      const electricityUnits =
        recordedUnits > 0
          ? recordedUnits
          : electricityRate > 0
            ? electricityCharge / electricityRate
            : 0;

      if (!Number.isFinite(electricityUnits) || electricityUnits <= 0) {
        return summary;
      }

      const amount =
        electricityCharge > 0
          ? electricityCharge
          : Math.round(electricityUnits * electricityRate * 100) / 100;

      summary.units += electricityUnits;
      summary.amount += amount;
      summary.count += 1;
      return summary;
    },
    { units: 0, amount: 0, count: 0 },
  );

const getFinalizedBookingBaseRevenue = (
  booking,
  hasFinalElectricitySettlement,
) => {
  const storedElectricityAmount = hasFinalElectricitySettlement
    ? Number(booking.otherActivityElectricityAmount || 0)
    : 0;

  return Math.max(
    0,
    Math.round(
      (getBookingRevenueAmount(booking) - storedElectricityAmount) * 100,
    ) / 100,
  );
};

const getThermalReportEntries = (bookings, statuses, start, end) =>
  bookings.flatMap((booking) => {
    if (!statuses.includes(getBookingStatus(booking))) return [];

    const refundSettlement = getRefundElectricitySettlement(booking);
    const hasFinalElectricitySettlement = refundSettlement.count > 0;
    const isBookingInReport = isDateInRange(booking.createdAt, start, end);
    const isRefundInReport =
      hasFinalElectricitySettlement &&
      isDateInRange(booking.refundedAt, start, end);

    if (isBookingInReport) {
      return [{
        ...booking,
        __thermalReportEntryType: THERMAL_REPORT_ENTRY_TYPE.BOOKING,
        __thermalHasFinalElectricitySettlement: hasFinalElectricitySettlement,
        __thermalIncludeRefundSettlement: isRefundInReport,
      }];
    }

    if (!isRefundInReport) return [];

    return [{
      ...booking,
      __thermalReportEntryType: THERMAL_REPORT_ENTRY_TYPE.REFUND_SETTLEMENT,
    }];
  });

const getThermalEntryFeeName = (name) => {
  const normalizedName = String(name || "").trim().toLowerCase();

  if (normalizedName.includes("group") && normalizedName.includes("student")) {
    return "Entry (Group of Student)";
  }
  if (normalizedName.includes("student")) return "Entry (Student)";
  if (normalizedName.includes("person")) return "Entry (Person)";

  return name || "Entry Fee";
};

const getThermalReportSummary = (bookings, ticketTypes) => {
  const items = new Map();
  const paymentTotals = { CASH: 0, UPI: 0, ONLINE: 0 };
  let totalAmount = 0;
  let taxAmount = 0;
  let totalCount = 0;
  let totalElectricityUnits = 0;
  let totalElectricityAmount = 0;
  let electricityBookingCount = 0;

  const addItem = (name, count, amount) => {
    const itemName = name || "Other Charges";
    const item = items.get(itemName) || { name: itemName, count: 0, amount: 0 };
    item.count += count;
    item.amount += amount;
    items.set(itemName, item);
  };

  bookings.forEach((booking) => {
    const isRefundSettlement =
      booking.__thermalReportEntryType ===
      THERMAL_REPORT_ENTRY_TYPE.REFUND_SETTLEMENT;
    const refundSettlement = isRefundSettlement
      ? getRefundElectricitySettlement(booking)
      : null;
    const hasFinalElectricitySettlement = Boolean(
      booking.__thermalHasFinalElectricitySettlement,
    );
    const includeRefundSettlement = Boolean(
      booking.__thermalIncludeRefundSettlement,
    );
    const finalSettlement =
      hasFinalElectricitySettlement || includeRefundSettlement
        ? getRefundElectricitySettlement(booking)
        : null;
    const baseBookingAmount = getFinalizedBookingBaseRevenue(
      booking,
      hasFinalElectricitySettlement,
    );
    const bookingAmount = isRefundSettlement
      ? refundSettlement.amount
      : Math.round(
          (baseBookingAmount +
            (includeRefundSettlement ? finalSettlement.amount : 0)) *
            100,
        ) / 100;
    const paymentMethod = String(booking.paymentMethod || "CASH")
      .trim()
      .toUpperCase();
    totalAmount += bookingAmount;
    if (Object.hasOwn(paymentTotals, paymentMethod)) {
      paymentTotals[paymentMethod] += bookingAmount;
    }

    if (isRefundSettlement) {
      totalElectricityUnits += refundSettlement.units;
      totalElectricityAmount += refundSettlement.amount;
      electricityBookingCount += refundSettlement.count;
      return;
    }

    let hasItems = false;
    const tickets = booking.tickets || [];
    if (tickets.length) {
      tickets.forEach((ticket) => {
        const type = ticket.type;
        const amount = Number(type?.price || 0);
        const taxPercent = Number(type?.taxPercent || 0);
        const baseAmount =
          taxPercent > 0
            ? amount / (1 + taxPercent / 100)
            : amount;
        taxAmount += Math.round((amount - baseAmount) * 100) / 100;
        addItem(getThermalEntryFeeName(type?.name), 1, amount);
        hasItems = true;
      });
    } else {
      (booking.ticketPayload || []).forEach((ticket) => {
        const type = ticketTypes.find(
          (ticketType) =>
            String(ticketType.id || ticketType._id) === String(ticket.typeId),
        );
        const count = Number(ticket.quantity || 0);
        const amount = Number(type?.price || 0) * count;
        const taxPercent = Number(type?.taxPercent || 0);
        const baseAmount =
          taxPercent > 0
            ? amount / (1 + taxPercent / 100)
            : amount;
        taxAmount += Math.round((amount - baseAmount) * 100) / 100;
        addItem(getThermalEntryFeeName(type?.name), count, amount);
        hasItems = true;
      });
    }

    (booking.annexureItems || []).forEach((item) => {
      const itemName =
        item.place?.name || item.otherProgramType || "Other Activity";
      const amount =
        Number(item.amount || 0) + Number(item.securityDeposit || 0);
      const isVenue = isVenueBookingItem(item);
      const reportAmount = isVenue
        ? Number(item.amount || 0)
        : amount;

      const persons = Number(item.persons || 0);
      const students = Number(item.students || 0);
      if (persons > 0 || students > 0) {
        const personRateAmount =
          persons * Number(item.place?.ratePerPerson || 0);
        const studentRateAmount =
          students * Number(item.place?.ratePerStudent || 0);
        const rateTotal = personRateAmount + studentRateAmount;
        const personShare =
          rateTotal > 0
            ? personRateAmount / rateTotal
            : persons / (persons + students);
        const personAmount =
          students > 0
            ? Math.round(reportAmount * personShare * 100) / 100
            : reportAmount;
        const studentAmount =
          persons > 0
            ? Math.round((reportAmount - personAmount) * 100) / 100
            : reportAmount;

        if (persons > 0) {
          addItem(`${itemName} (Person)`, persons, personAmount);
        }
        if (students > 0) {
          addItem(`${itemName} (Student)`, students, studentAmount);
        }
        hasItems = true;
        return;
      }

      addItem(
        itemName,
        Number(item.seatCount || 1),
        reportAmount,
      );
      hasItems = true;
    });

    const electricityUnits = Number(
      booking.otherActivityElectricityUnits || 0,
    );
    if (electricityUnits > 0 && !hasFinalElectricitySettlement) {
      const electricityAmount =
        Math.round(electricityUnits * ELECTRICITY_RATE_PER_UNIT * 100) / 100;
      totalElectricityUnits += electricityUnits;
      totalElectricityAmount += electricityAmount;
      electricityBookingCount += 1;
      hasItems = true;
    }

    if (includeRefundSettlement) {
      totalElectricityUnits += finalSettlement.units;
      totalElectricityAmount += finalSettlement.amount;
      electricityBookingCount += finalSettlement.count;
      hasItems = true;
    }

    if (!hasItems && bookingAmount > 0) {
      addItem(
        getBookingTypeLabel(booking, ticketTypes),
        Number(booking.totalSeats || 1),
        bookingAmount,
      );
    }

  });

  if (totalElectricityUnits > 0) {
    const formattedUnits = new Intl.NumberFormat("en-IN", {
      maximumFractionDigits: 2,
    }).format(totalElectricityUnits);
    addItem(
      `Electricity Charges (${formattedUnits} units)`,
      electricityBookingCount,
      Math.round(totalElectricityAmount * 100) / 100,
    );
  }

  const rows = [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
  totalCount = rows.reduce((total, item) => total + item.count, 0);
  taxAmount = Math.round(taxAmount * 100) / 100;
  totalAmount = Math.round(totalAmount * 100) / 100;

  return {
    rows,
    totalCount,
    totalAmount,
    taxAmount,
    netSalesWithoutTax: Math.round((totalAmount - taxAmount) * 100) / 100,
    paymentTotals,
  };
};

export default function Page() {
  const currentPlace = useSelector((state) => state.place.currentPlace);

  const placeId = currentPlace?.id || currentPlace?._id;

  const { data: bookings, isLoading } = useBookings();

  const router = useRouter();


  const [page, setPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);



  const { data: ticketTypes = [] } = useTicketTypes(placeId);

  const [showDownloadOptions, setShowDownloadOptions] = useState(false);
  const [showStatusDownloadOptions, setShowStatusDownloadOptions] =
    useState(false);
  const [showThermalReportOptions, setShowThermalReportOptions] =
    useState(false);
  const [selectedDownloadStatuses, setSelectedDownloadStatuses] = useState([]);
  const [downloadPeriod, setDownloadPeriod] = useState("day");
  const [thermalReportPeriod, setThermalReportPeriod] = useState("day");
  const [thermalReportError, setThermalReportError] = useState("");
  const [thermalReportDate, setThermalReportDate] = useState(
  new Date().toISOString().split("T")[0]
);
  const [thermalReportStartDate, setThermalReportStartDate] = useState(
    new Date().toISOString().split("T")[0],
  );
  const [thermalReportEndDate, setThermalReportEndDate] = useState(
    new Date().toISOString().split("T")[0],
  );
  const [isGeneratingZReport, setIsGeneratingZReport] = useState(false);

  const [currentFilteredData, setCurrentFilteredData] = useState([]);

  const [hasActiveFilters, setHasActiveFilters] = useState(false);
  const [refundBooking, setRefundBooking] = useState(null);

  const totalBookings = bookings?.length || 0;

  const today = new Date().toISOString().split("T")[0];

  const todayBookings =
    bookings?.filter((booking) => {
      const bookingDate = new Date(booking.createdAt)
        .toISOString()
        .split("T")[0];

      return bookingDate === today;
    }).length || 0;

  const successfulBookings =
    bookings?.filter(
      (booking) =>
        booking.status === "PAID" || booking.paymentStatus === "PAID",
    ).length || 0;

  const exportBaseData = hasActiveFilters ? currentFilteredData : bookings || [];
  const activeData = hasActiveFilters ? currentFilteredData : bookings || [];

  const totalPages = Math.ceil(activeData.length / itemsPerPage) || 1;

  const paginatedBookings = useMemo(() => {
    const start = (page - 1) * itemsPerPage;

    const end = start + itemsPerPage;

    return activeData.slice(start, end);
  }, [activeData, page, itemsPerPage]);

  useEffect(() => {
    setPage(1);
  }, [currentFilteredData, totalBookings, hasActiveFilters]);

  const handleFilteredDataChange = useCallback(
    (filteredData, filtersActive) => {
      setCurrentFilteredData((prev) => {
        // Same array reference
        if (prev === filteredData) {
          return prev;
        }

        // Same data - don't trigger unnecessary state update
        if (
          Array.isArray(prev) &&
          Array.isArray(filteredData) &&
          prev.length === filteredData.length &&
          prev.every((item, index) => item?.id === filteredData[index]?.id)
        ) {
          return prev;
        }

        return filteredData;
      });

      setHasActiveFilters(Boolean(filtersActive));
    },
    [],
  );

  // =========================================================
  // FORMAT DATA FOR EXCEL
  // =========================================================

  const getExportBookingType = (booking) => getBookingTypeLabel(booking);

  const formatDataForExcel = (data) => {
    return data.map((booking, index) => {
      const venueItems = getVenueBookingItems(booking);
      const venueNames = [
        ...new Set(venueItems.map((item) => item.name)),
      ].join(", ");
      const venueAmount = venueItems.reduce(
        (total, item) => total + item.amount,
        0,
      );

      return {
        "Sr. No": index + 1,
        "Customer Name": booking.name || "N/A",
        Phone: booking.phone || "N/A",
        "Person Type": getPersonTypeSummary(booking, ticketTypes),
        "Booking Type": getExportBookingType(booking),
        "Venue(s)": venueNames || "N/A",
        "Venue Amount (₹)": venueItems.length
          ? Math.round(venueAmount * 100) / 100
          : "",
        Date:
          booking.slotDateTime?.split("T")[0] ||
          booking.otherActivityElectricityVisitDate?.split("T")[0] ||
          "N/A",
        Time: booking.slotDateTime?.split("T")[1]?.slice(0, 5) || "N/A",
        "Total Tickets": booking.totalSeats || 0,
        "Amount (₹)": getBookingRevenueAmount(booking),
        "Electricity Units": booking.otherActivityElectricityUnits || 0,
        "Electricity Amount (₹)": getBookingElectricityAmount(booking),
        "Transaction ID": booking.txnId || "N/A",
        "Payment ID": booking.paymentId || "N/A",
        Status: getBookingStatus(booking),
        "Payment Method": booking.paymentMethod || "CASH",
        "Created Date": booking.createdAt
          ? new Date(booking.createdAt).toLocaleDateString("en-IN")
          : "N/A",
      };
    });
  };

  // =========================================================
  // DOWNLOAD CURRENT PAGE
  // =========================================================

  const downloadCurrentPage = () => {
    const formattedData = formatDataForExcel(getPaidBookings(paginatedBookings));

    downloadExcel(formattedData, `bookings_paid_page_${page}`);
  };

  // =========================================================
  // DOWNLOAD ALL FILTERED DATA
  // =========================================================

  const downloadAllFiltered = () => {
    const dataToDownload = getPaidBookings(exportBaseData);

    const formattedData = formatDataForExcel(dataToDownload);

    const prefix = hasActiveFilters ? "filtered_paid" : "paid";

    downloadExcel(formattedData, `bookings_${prefix}`);
  };

  // =========================================================
  // DOWNLOAD ALL DATA
  // =========================================================

  const downloadAllData = () => {
    const formattedData = formatDataForExcel(getPaidBookings(exportBaseData));

    downloadExcel(formattedData, "paid_bookings");
  };

  const downloadPeriodReport = () => {
    const { start, end } = getBookingPeriodRange(downloadPeriod);
    const periodBookings = getPaidBookings(exportBaseData).filter((booking) => {
      const createdAt = new Date(booking.createdAt);
      return createdAt >= start && createdAt < end;
    });

    downloadExcel(
      formatDataForExcel(periodBookings),
      `paid_bookings_${downloadPeriod}`,
    );
  };

  const downloadByStatus = () => {
    const statuses = selectedDownloadStatuses.length
      ? selectedDownloadStatuses
      : ["PAID"];
    const matchingBookings = exportBaseData.filter((booking) =>
      statuses.includes(getBookingStatus(booking)),
    );

    downloadExcel(
      formatDataForExcel(matchingBookings),
      `bookings_${statuses.map((status) => status.toLowerCase()).join("_")}`,
    );
  };



const getThermalZReportRange = (
  period,
  selectedDate,
  rangeStartDate,
  rangeEndDate,
) => {
  const today = new Date();

  const start = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );

  let end = new Date(start);

  switch (period) {
    case "day": {
      end.setDate(end.getDate() + 1);
      break;
    }

    case "week": {
      // Monday to next Monday
      const day = start.getDay();
      const diff = day === 0 ? 6 : day - 1;

      start.setDate(start.getDate() - diff);

      end = new Date(start);
      end.setDate(end.getDate() + 7);
      break;
    }

    case "month": {
      start.setDate(1);

      end = new Date(
        start.getFullYear(),
        start.getMonth() + 1,
        1
      );
      break;
    }

    case "year": {
      start.setMonth(0, 1);

      end = new Date(
        start.getFullYear() + 1,
        0,
        1
      );
      break;
    }

    case "date": {
      if (!selectedDate) {
        throw new Error("Please select a report date.");
      }

      const [year, month, date] = selectedDate.split("-").map(Number);

      const selectedStart = new Date(year, month - 1, date);

      if (
        selectedStart.getFullYear() !== year ||
        selectedStart.getMonth() !== month - 1 ||
        selectedStart.getDate() !== date
      ) {
        throw new Error("Invalid report date.");
      }

      start.setTime(selectedStart.getTime());

      end = new Date(start);
      end.setDate(end.getDate() + 1);
      break;
    }

    case "range": {
      if (!rangeStartDate || !rangeEndDate) {
        throw new Error("Select both a start date and an end date.");
      }

      const [startYear, startMonth, startDay] = rangeStartDate
        .split("-")
        .map(Number);
      const [endYear, endMonth, endDay] = rangeEndDate
        .split("-")
        .map(Number);
      const selectedStart = new Date(startYear, startMonth - 1, startDay);
      const selectedEnd = new Date(endYear, endMonth - 1, endDay);

      if (
        selectedStart.getFullYear() !== startYear ||
        selectedStart.getMonth() !== startMonth - 1 ||
        selectedStart.getDate() !== startDay ||
        selectedEnd.getFullYear() !== endYear ||
        selectedEnd.getMonth() !== endMonth - 1 ||
        selectedEnd.getDate() !== endDay ||
        selectedEnd < selectedStart
      ) {
        throw new Error("Enter a valid report date range.");
      }

      start.setTime(selectedStart.getTime());
      end.setTime(selectedEnd.getTime());
      end.setDate(end.getDate() + 1);
      break;
    }

    default:
      throw new Error("Invalid report period.");
  }

  return { start, end };
};


  const downloadAndPrintZReport = async () => {
    setThermalReportError("");
    setShowThermalReportOptions(false);

    const { start, end } = getThermalZReportRange(
      thermalReportPeriod,
      thermalReportDate,
      thermalReportStartDate,
      thermalReportEndDate,
    );

    setIsGeneratingZReport(true);

    try {
      const reportDataResponse = await api.get("/booking/thermal-z-report");
      const reportSourceBookings = Array.isArray(
        reportDataResponse?.data?.data,
      )
        ? reportDataResponse.data.data
        : [];
      const reportBookings = getThermalReportEntries(
        reportSourceBookings,
        ["PAID"],
        start,
        end,
      );

      if (!reportBookings.length) {
        setThermalReportError(
          "No paid bookings match the selected report period.",
        );
        return;
      }

      const response = await api.post("/booking/z-report-number");
      const zNumber = response?.data?.data?.zNumber;
      if (!zNumber) {
        throw new Error("The server did not return a Z-report number.");
      }

      const summary = getThermalReportSummary(reportBookings, ticketTypes);
      const reportAsOf = new Date();
      const paidBookingsToDate = reportSourceBookings.filter(
        (booking) => {
          const createdAt = new Date(booking.createdAt);
          return (
            !Number.isNaN(createdAt.getTime()) && createdAt <= reportAsOf
          );
        },
      );
      const grandTotalToDate = paidBookingsToDate.reduce(
        (total, booking) => {
          const refundSettlement = getRefundElectricitySettlement(booking);
          const hasFinalElectricitySettlement = refundSettlement.count > 0;
          const electricitySettlementAmount = isOnOrBefore(
            booking.refundedAt,
            reportAsOf,
          )
            ? refundSettlement.amount
            : 0;

          return (
            total +
            getFinalizedBookingBaseRevenue(
              booking,
              hasFinalElectricitySettlement,
            ) +
            electricitySettlementAmount
          );
        },
        0,
      );
      const cashInDrawer =
        summary.paymentTotals.CASH +
        summary.paymentTotals.UPI +
        summary.paymentTotals.ONLINE;
      const reportLocation = reportBookings[0]?.location || {};
      const address = [
        reportLocation.address,
        reportLocation.city,
        reportLocation.state,
      ]
        .filter(Boolean)
        .join(", ");
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: [72, 297],
      });
      const pageHeight = 297;
      const lineHeight = 3.5;
      let y = 8;

      const ensureSpace = (height) => {
        if (y + height > pageHeight - 5) {
          pdf.addPage([72, 297]);
          y = 8;
        }
      };
      const writeLine = (
        value,
        { align = "left", fontStyle = "bold", fontSize = 8 } = {},
      ) => {
        pdf.setFont("courier", fontStyle);
        pdf.setFontSize(fontSize);
        const lines = pdf.splitTextToSize(String(value ?? ""), 64);
        const requiredHeight = lines.length * lineHeight;
        ensureSpace(requiredHeight);
        pdf.text(lines, align === "center" ? 36 : 4, y, { align });
        y += requiredHeight;
      };
      const writeDivider = () => {
        ensureSpace(3);
        pdf.line(4, y, 68, y);
        y += 3;
      };
      const writeItemRow = (name, count, amount, fontStyle = "bold") => {
        const lines = pdf.splitTextToSize(String(name), 34);
        const requiredHeight = lines.length * lineHeight;
        ensureSpace(requiredHeight);
        pdf.setFont("courier", fontStyle);
        pdf.setFontSize(7);
        pdf.text(lines, 4, y);
        pdf.text(String(count), 48, y, { align: "right" });
        pdf.text(formatAmount(amount), 68, y, { align: "right" });
        y += requiredHeight;
      };
      const formatAmount = (value) =>
        new Intl.NumberFormat("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(Number(value || 0));
      const reportTime = new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata",
      }).format(new Date());

      writeLine("GOVT. OF RAJASTHAN", {
        align: "center",
        fontStyle: "bold",
      });
      writeLine(
        (reportLocation.name || "RS-C SCIENCE PARK").toUpperCase(),
        { align: "center", fontStyle: "bold" },
      );
      if (reportLocation.contactNumber) {
        writeLine(`PH: ${reportLocation.contactNumber}`, { align: "center" });
      }
      if (address) writeLine(address, { align: "center", fontSize: 7 });
      const reportPeriodLabel = {
  day: "DAILY",
  week: "WEEKLY",
  month: "MONTHLY",
  year: "YEARLY",
  date: "SPECIFIC DATE",
  range: "DATE RANGE",
}[thermalReportPeriod];
      writeLine(`${reportPeriodLabel} REPORT`, {
        align: "center",
        fontStyle: "bold",
      });
      if (thermalReportPeriod === "date") {
  const formattedDate = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(start);

  writeLine(`REPORT DATE: ${formattedDate}`, {
    align: "center",
    fontSize: 7,
  });
}

if (thermalReportPeriod === "week") {
  const formatDate = (date) =>
    new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(date);

  const lastDate = new Date(end);
  lastDate.setDate(lastDate.getDate() - 1);

  writeLine(`${formatDate(start)} TO ${formatDate(lastDate)}`, {
    align: "center",
    fontSize: 7,
  });
}

if (thermalReportPeriod === "range") {
  const formatDate = (date) =>
    new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(date);
  const lastDate = new Date(end);
  lastDate.setDate(lastDate.getDate() - 1);

  writeLine(`REPORT PERIOD: ${formatDate(start)} TO ${formatDate(lastDate)}`, {
    align: "center",
    fontSize: 7,
  });
}
      writeLine(`Z NUMBER: ${zNumber}`, {
        align: "center",
        fontStyle: "bold",
      });
      writeLine(`Generated: ${reportTime}`, { align: "center", fontSize: 7 });
      writeDivider();

      pdf.setFont("courier", "bold");
      pdf.setFontSize(7);
      pdf.text("Item Name", 4, y);
      pdf.text("Count", 48, y, { align: "right" });
      pdf.text("Amount", 68, y, { align: "right" });
      y += lineHeight;
      writeDivider();
      summary.rows.forEach((item) =>
        writeItemRow(item.name, item.count, item.amount),
      );
      writeDivider();

      writeLine(`TOTAL ITEMS: ${summary.totalCount}`, { fontStyle: "bold" });
      writeLine(`NET SALES W/O TAX: ${formatAmount(summary.netSalesWithoutTax)}`);
      writeLine(`TAX AMOUNT: ${formatAmount(summary.taxAmount)}`);
      writeLine(`NET SALES AMOUNT: ${formatAmount(summary.totalAmount)}`, {
        fontStyle: "bold",
      });
      writeDivider();
      writeLine(`CASH SALE: ${formatAmount(summary.paymentTotals.CASH)}`);
      writeLine(`UPI SALE: ${formatAmount(summary.paymentTotals.UPI)}`);
      writeLine(`ONLINE SALE: ${formatAmount(summary.paymentTotals.ONLINE)}`);
      writeLine(
        `TOTAL AMOUNT: ${formatAmount(cashInDrawer)}`,
        { fontStyle: "bold" },
      );
      writeDivider();
      writeLine(`BOOKINGS (TO DATE): ${paidBookingsToDate.length}`);
      writeLine(`GRAND TOTAL (TO DATE): ${formatAmount(grandTotalToDate)}`, {
        fontStyle: "bold",
      });

      const pdfUrl = URL.createObjectURL(pdf.output("blob"));
      const downloadLink = document.createElement("a");
      downloadLink.href = pdfUrl;
      downloadLink.download = `thermal_${thermalReportPeriod}_${zNumber.replace(/[^a-zA-Z0-9-]/g, "")}.pdf`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();

      const printFrame = document.createElement("iframe");
      printFrame.title = "Thermal Z report";
      printFrame.style.position = "fixed";
      printFrame.style.right = "0";
      printFrame.style.bottom = "0";
      printFrame.style.width = "1px";
      printFrame.style.height = "1px";
      printFrame.style.opacity = "0";
      printFrame.style.border = "0";

      const cleanupPrintFrame = () => {
        printFrame.remove();
        URL.revokeObjectURL(pdfUrl);
      };

      printFrame.onload = () => {
        const printWindow = printFrame.contentWindow;
        if (!printWindow) {
          setThermalReportError(
            "The PDF downloaded, but printing could not start.",
          );
          cleanupPrintFrame();
          return;
        }

        printWindow.addEventListener("afterprint", cleanupPrintFrame, {
          once: true,
        });
        window.setTimeout(() => {
          if (!printFrame.isConnected) return;
          printWindow.focus();
          printWindow.print();
          window.setTimeout(cleanupPrintFrame, 60000);
        }, 500);
      };
      printFrame.src = pdfUrl;
      document.body.appendChild(printFrame);
    } catch (error) {
      setThermalReportError(
        error?.response?.data?.message ||
          error?.message ||
          "Could not generate the thermal Z report.",
      );
    } finally {
      setIsGeneratingZReport(false);
    }
  };

  const toggleDownloadStatus = (status) => {
    setSelectedDownloadStatuses((current) =>
      current.includes(status)
        ? current.filter((value) => value !== status)
        : [...current, status],
    );
  };

  // =========================================================
  // EXCEL DOWNLOAD
  // =========================================================

  const downloadExcel = (data, filename) => {
    const ws = XLSX.utils.json_to_sheet(data);

    // =====================================================
    // COLUMN WIDTHS
    // =====================================================

    const colWidths = [
      { wch: 8 }, // Sr. No
      { wch: 25 }, // Customer Name
      { wch: 15 }, // Phone
      { wch: 20 }, // Person Type
      { wch: 20 }, // Booking Type
      { wch: 32 }, // Venue(s)
      { wch: 18 }, // Venue Amount
      { wch: 12 }, // Date
      { wch: 10 }, // Time
      { wch: 15 }, // Total Tickets
      { wch: 15 }, // Amount
      { wch: 18 }, // Electricity Units
      { wch: 22 }, // Electricity Amount
      { wch: 25 }, // Transaction ID
      { wch: 25 }, // Payment ID
      { wch: 15 }, // Status
      { wch: 15 }, // Payment Method
      { wch: 15 }, // Created Date
    ];

    ws["!cols"] = colWidths;

    // =====================================================
    // WORKBOOK
    // =====================================================

    const wb = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(wb, ws, "Bookings");

    // =====================================================
    // TIMESTAMP
    // =====================================================

    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, "-")
      .slice(0, 19);

    XLSX.writeFile(wb, `${filename}_${timestamp}.xlsx`);

    setShowDownloadOptions(false);
    setShowStatusDownloadOptions(false);
  };

  // =========================================================
  // RENDER
  // =========================================================

  return (
    <div className="bg-slate-50 min-h-screen">
      {/* =====================================================
          PAGE HEADER
      ===================================================== */}

      <div className="w-full mx-auto mb-8">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight">
              Booking Management
            </h1>

            <p className="text-slate-500 font-medium">
              Manage all bookings and ticket activities.
            </p>
          </div>

          {/* =================================================
              DOWNLOAD BUTTON
          ================================================= */}

          <div className="flex flex-col items-end gap-2">
            <div className="flex gap-2">
            <div>
              {placeId ? (
                <Link href={`/book-tickets/${placeId}`}>
                  <Button
                    icon={PlusCircle}
                    iconPosition="left"
                    text="Ticket Book"
                  />
                </Link>
              ) : (
                <Button
                  icon={PlusCircle}
                  iconPosition="left"
                  text="Ticket Book"
                  disabled
                />
              )}
            </div>

            <div className="relative">
              <Button
                iconPosition="left"
                icon={Download}
                text="Download Excel"
                onClick={() => {
                  setShowStatusDownloadOptions(false);
                  setShowDownloadOptions((prev) => !prev);
                }}
              />

              {/* ===============================================
                  DOWNLOAD DROPDOWN
              =============================================== */}

              {showDownloadOptions && (
                <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-lg shadow-xl border border-slate-200 z-50">
                <div className="p-3 border-b border-slate-100">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Download Options
                  </h3>

                  <p className="text-xs text-slate-500 mt-1">
                    Select what data you want to export
                  </p>
                </div>

                <div className="p-2">
                  <div className="mb-2 rounded-lg bg-slate-50 p-3">
                    <label
                      htmlFor="booking-download-period"
                      className="mb-2 block text-xs font-semibold text-slate-700"
                    >
                      Report period
                    </label>
                    <select
                      id="booking-download-period"
                      value={downloadPeriod}
                      onChange={(event) => setDownloadPeriod(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="day">Daily (today)</option>
                      <option value="week">Weekly (this week)</option>
                      <option value="month">Monthly (this month)</option>
                      <option value="quarter">Quarterly (this quarter)</option>
                      <option value="year">Yearly (this year)</option>
                    </select>
                    <button
                      type="button"
                      onClick={downloadPeriodReport}
                      disabled={!bookings?.length}
                      className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-4 w-4" />
                      Download Paid Period Report
                    </button>
                  </div>

                  {/* =========================================
                      CURRENT PAGE
                  ========================================= */}

                  {/* <button
                    onClick={downloadCurrentPage}
                    className="w-full text-left px-3 py-2.5 hover:bg-blue-50 rounded-lg transition-colors group"
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-blue-100 rounded-lg group-hover:bg-blue-200 transition-colors">
                        <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                      </div>

                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          Download Current Page
                        </p>

                        <p className="text-xs text-slate-500">
                          Page {page} (
                          {getPaidBookings(paginatedBookings).length} paid
                          bookings)
                        </p>
                      </div>
                    </div>
                  </button> */}

                  {/* =========================================
                      FILTERED DATA
                  ========================================= */}

                  {/*
                  <button
                    onClick={
                      downloadAllFiltered
                    }
                    className="w-full text-left px-3 py-2.5 hover:bg-green-50 rounded-lg transition-colors group mt-1"
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-green-100 rounded-lg">
                        <FileSpreadsheet className="w-4 h-4 text-green-600" />
                      </div>

                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          Download Filtered Data
                        </p>

                        <p className="text-xs text-slate-500">
                          {hasActiveFilters
                            ? `Filtered: ${currentFilteredData.length} bookings`
                            : `All data: ${totalBookings} bookings`}
                        </p>
                      </div>
                    </div>
                  </button>
                  */}

                  {/* =========================================
                      ALL DATA
                  ========================================= */}

                  <button
                    onClick={downloadAllData}
                    className="w-full text-left px-3 py-2.5 hover:bg-purple-50 rounded-lg transition-colors group mt-1"
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-purple-100 rounded-lg group-hover:bg-purple-200 transition-colors">
                        <FileSpreadsheet className="w-4 h-4 text-purple-600" />
                      </div>

                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {hasActiveFilters
                            ? "Download Filtered Paid Data"
                            : "Download All Paid Data"}
                        </p>

                        <p className="text-xs text-slate-500">
                          Paid bookings (
                          {getPaidBookings(exportBaseData).length}
                          {hasActiveFilters ? " filtered" : " total"})
                        </p>
                      </div>
                    </div>
                  </button>
                </div>

                {/* =========================================
                    CANCEL
                ========================================= */}

                <div className="p-2 border-t border-slate-100">
                  <button
                    onClick={() => setShowDownloadOptions(false)}
                    className="w-full text-center px-3 py-2 text-sm text-slate-500 hover:text-slate-700 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                </div>
                </div>
              )}
            </div>

            <div className="relative">
              <Button
                iconPosition="left"
                icon={FileSpreadsheet}
                text="Download by Status"
                onClick={() => {
                  setShowDownloadOptions(false);
                  setShowStatusDownloadOptions((prev) => !prev);
                }}
              />

              {showStatusDownloadOptions && (
                <div className="absolute right-0 top-full mt-2 w-64 rounded-lg border border-slate-200 bg-white shadow-xl z-50">
                  <div className="border-b border-slate-100 p-3">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Select booking statuses
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      If none are selected, only Paid bookings are downloaded.
                    </p>
                  </div>

                  <div className="space-y-2 p-3">
                    {[
                      { value: "PAID", label: "Paid" },
                      { value: "PENDING", label: "Pending" },
                      { value: "FAILED", label: "Failed" },
                    ].map(({ value, label }) => (
                      <label
                        key={value}
                        className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={selectedDownloadStatuses.includes(value)}
                          onChange={() => toggleDownloadStatus(value)}
                          className="h-4 w-4 accent-blue-600"
                        />
                        {label}
                      </label>
                    ))}
                  </div>

                  <div className="border-t border-slate-100 p-3">
                    <button
                      type="button"
                      onClick={downloadByStatus}
                      disabled={!bookings?.length}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-4 w-4" />
                      Download Excel
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <Button
                iconPosition="left"
                icon={Printer}
                text={isGeneratingZReport ? "Generating Z Report..." : "Thermal Z Report"}
                onClick={() => {
                  setShowDownloadOptions(false);
                  setShowStatusDownloadOptions(false);
                  setShowThermalReportOptions((previous) => !previous);
                }}
                disabled={!bookings?.length || isGeneratingZReport}
              />

            
{showThermalReportOptions && (
  <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border border-slate-200 bg-white shadow-xl">
    <div className="border-b border-slate-100 p-3">
      <h3 className="text-sm font-semibold text-slate-900">
        Thermal Z Report Options
      </h3>
      <p className="mt-1 text-xs text-slate-500">
        Select the report period to download and print
      </p>
    </div>

    <div className="p-3">
      <label
        htmlFor="thermal-report-period"
        className="mb-2 block text-xs font-semibold text-slate-700"
      >
        Report period
      </label>

      <select
        id="thermal-report-period"
        value={thermalReportPeriod}
        onChange={(event) =>
          setThermalReportPeriod(event.target.value)
        }
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
      >
        <option value="day">Daily (today)</option>
        <option value="week">Weekly (this week)</option>
        <option value="month">Monthly (this month)</option>
        <option value="year">Yearly (this year)</option>
        <option value="date">Specific Date</option>
        <option value="range">Date Range</option>
      </select>

      {/* Specific Date Calendar */}
      {thermalReportPeriod === "date" && (
        <div className="mt-3">
          <label
            htmlFor="thermal-report-date"
            className="mb-2 block text-xs font-semibold text-slate-700"
          >
            Select Report Date
          </label>

          <input
            type="date"
            id="thermal-report-date"
            value={thermalReportDate}
            max={new Date().toISOString().split("T")[0]}
            onChange={(event) =>
              setThermalReportDate(event.target.value)
            }
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          />
        </div>
      )}

      {thermalReportPeriod === "range" && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="thermal-report-start-date"
              className="mb-2 block text-xs font-semibold text-slate-700"
            >
              Start Date
            </label>
            <input
              type="date"
              id="thermal-report-start-date"
              value={thermalReportStartDate}
              max={thermalReportEndDate || new Date().toISOString().split("T")[0]}
              onChange={(event) =>
                setThermalReportStartDate(event.target.value)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label
              htmlFor="thermal-report-end-date"
              className="mb-2 block text-xs font-semibold text-slate-700"
            >
              End Date
            </label>
            <input
              type="date"
              id="thermal-report-end-date"
              value={thermalReportEndDate}
              min={thermalReportStartDate || undefined}
              max={new Date().toISOString().split("T")[0]}
              onChange={(event) =>
                setThermalReportEndDate(event.target.value)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => downloadAndPrintZReport()}
        disabled={
          isGeneratingZReport ||
          (thermalReportPeriod === "date" && !thermalReportDate) ||
          (thermalReportPeriod === "range" &&
            (!thermalReportStartDate ||
              !thermalReportEndDate ||
              thermalReportStartDate > thermalReportEndDate))
        }
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Printer className="h-4 w-4" />
        {isGeneratingZReport
          ? "Generating Report..."
          : "Download & Print Z Report"}
      </button>
    </div>

    <div className="border-t border-slate-100 p-2">
      <button
        type="button"
        onClick={() => setShowThermalReportOptions(false)}
        className="w-full rounded-lg px-3 py-2 text-center text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-700"
      >
        Cancel
      </button>
    </div>
  </div>
)}

            </div>
            </div>
          {thermalReportError && (
            <p className="mt-2 text-sm text-red-600" role="alert">
              {thermalReportError}
            </p>
          )}
          </div>
        </div>
      </div>

      {/* =====================================================
          STAT CARDS
      ===================================================== */}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 mb-8">
        <StatCard
          title="Total Bookings"
          value={totalBookings}
          percentage={12}
          isUp={true}
          trendingText="All booking records"
          subText="Total bookings received"
        />

        <StatCard
          title="Today's Bookings"
          value={todayBookings}
          percentage={8}
          isUp={true}
          trendingText="Today's activity"
          subText="Bookings created today"
        />

        <StatCard
          title="Successful Bookings"
          value={successfulBookings}
          percentage={5}
          isUp={true}
          trendingText="Completed bookings"
          subText="Successfully paid bookings"
        />
      </div>

      {/* =====================================================
          BOOKING TABLE
      ===================================================== */}

      <div>
        <BookingTable
          data={paginatedBookings}
          allData={bookings || []}
          loading={isLoading}
          ticketTypes={ticketTypes}
          onFilteredDataChange={handleFilteredDataChange}
          onView={(booking) => {
            router.push(`/dashboard/booking/${booking.id}`);
          }}
          onRefund={setRefundBooking}
          paginationProps={{
  page,
  totalPages,
  itemsPerPage,
  totalItems: activeData.length,

  onNext: () => setPage((p) => Math.min(p + 1, totalPages)),

  onPrev: () => setPage((p) => Math.max(p - 1, 1)),

  onPageChange: (newPage) => setPage(newPage),

  onItemsPerPageChange: (value) => {
    setItemsPerPage(Number(value));
    setPage(1);
  },
}}
        />
      </div>

      {refundBooking && (
        <AnnexureRefundModal
          booking={refundBooking}
          onClose={() => setRefundBooking(null)}
        />
      )}
    </div>
  );
}
