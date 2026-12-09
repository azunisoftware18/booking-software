"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";

import BookingTable, {
  getBookingTypeLabel,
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

const getBookingRevenueAmount = (booking) => {
  const totalAmount = Number(booking?.totalAmount);
  if (Number.isFinite(totalAmount) && totalAmount > 0) return totalAmount;

  return Number(booking?.otherActivityElectricityAmount || 0);
};

export default function Page() {
  const currentPlace = useSelector((state) => state.place.currentPlace);

  const placeId = currentPlace?.id || currentPlace?._id;

  const { data: bookings, isLoading } = useBookings();

  const router = useRouter();

  const [page, setPage] = useState(1);

  const itemsPerPage = 7;

  const { data: ticketTypes = [] } = useTicketTypes(placeId);

  const [showDownloadOptions, setShowDownloadOptions] = useState(false);
  const [showStatusDownloadOptions, setShowStatusDownloadOptions] =
    useState(false);
  const [selectedDownloadStatuses, setSelectedDownloadStatuses] = useState([]);
  const [downloadPeriod, setDownloadPeriod] = useState("day");
  const [thermalReportError, setThermalReportError] = useState("");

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

  const getPersonTypeSummary = (booking) => {
    const ticketNames =
      booking.tickets?.length > 0
        ? booking.tickets.map((ticket) => ticket.type?.name).filter(Boolean)
        : (booking.ticketPayload || [])
            .map((item) =>
              ticketTypes.find(
                (type) =>
                  String(type.id || type._id) === String(item.typeId),
              )?.name,
            )
            .filter(Boolean);
    const personTypes = new Set();

    ticketNames.forEach((name) => {
      const normalizedName = name.toLowerCase();
      personTypes.add(
        normalizedName.includes("group")
          ? "Group"
          : normalizedName.includes("student")
            ? "Per Student"
            : "Per Person",
      );
    });

    (booking.annexureItems || []).forEach((item) => {
      if (Number(item.persons) > 0) personTypes.add("Per Person");
      if (Number(item.students) > 0) personTypes.add("Per Student");
    });

    if (personTypes.size) return [...personTypes].join(", ");
    return Number(booking.otherActivityElectricityUnits || 0) > 0
      ? "Electricity Only"
      : "N/A";
  };

  const getExportBookingType = (booking) => {
    return getBookingTypeLabel(booking, ticketTypes);
  };

  const formatDataForExcel = (data) => {
    return data.map((booking, index) => ({
      "Sr. No": index + 1,

      "Customer Name": booking.name || "N/A",

      Phone: booking.phone || "N/A",

      "Person Type": getPersonTypeSummary(booking),

      "Booking Type": getExportBookingType(booking),

      Date:
        booking.slotDateTime?.split("T")[0] ||
        booking.otherActivityElectricityVisitDate?.split("T")[0] ||
        "N/A",

      Time: booking.slotDateTime?.split("T")[1]?.slice(0, 5) || "N/A",

      "Total Tickets": booking.totalSeats || 0,

      "Amount (₹)": getBookingRevenueAmount(booking),

      "Electricity Units": booking.otherActivityElectricityUnits || 0,

      "Electricity Amount (₹)": booking.otherActivityElectricityAmount || 0,

      "Transaction ID": booking.txnId || "N/A",

      "Payment ID": booking.paymentId || "N/A",

      Status: getBookingStatus(booking),

      "Payment Method": booking.paymentMethod || "CASH",

      "Created Date": booking.createdAt
        ? new Date(booking.createdAt).toLocaleDateString("en-IN")
        : "N/A",
    }));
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

  const downloadAndPrintZReport = async () => {
    setThermalReportError("");

    const statuses = selectedDownloadStatuses.length
      ? selectedDownloadStatuses
      : ["PAID"];
    const reportBookings = exportBaseData.filter((booking) =>
      statuses.includes(getBookingStatus(booking)),
    );

    if (!reportBookings.length) {
      setThermalReportError("No bookings match the current filters and status.");
      return;
    }

    let zNumber;
    try {
      const response = await api.post("/booking/z-report-number");
      zNumber = response?.data?.data?.zNumber;
      if (!zNumber) {
        throw new Error("The server did not return a Z-report number.");
      }
    } catch (error) {
      setThermalReportError(
        error?.response?.data?.message ||
          error?.message ||
          "Could not generate the Z-report number.",
      );
      return;
    }

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: [72, 297],
    });
    const pageHeight = 297;
    const lineHeight = 4;
    let y = 8;

    const writeLine = (value, { align = "left", fontStyle = "normal" } = {}) => {
      pdf.setFont("courier", fontStyle);
      pdf.setFontSize(8);
      const lines = pdf.splitTextToSize(String(value ?? ""), 64);
      const requiredHeight = lines.length * lineHeight;
      if (y + requiredHeight > pageHeight - 5) {
        pdf.addPage([72, 297]);
        y = 8;
      }
      pdf.text(lines, align === "center" ? 36 : 4, y, { align });
      y += requiredHeight;
    };

    const writeDivider = () => {
      if (y + 3 > pageHeight - 5) {
        pdf.addPage([72, 297]);
        y = 8;
      }
      pdf.line(4, y, 68, y);
      y += 3;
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
    const totalAmount = reportBookings.reduce(
      (total, booking) => total + getBookingRevenueAmount(booking),
      0,
    );
    const paymentMethodTotals = ["CASH", "UPI", "ONLINE"].reduce(
      (totals, method) => {
        totals[method] = reportBookings
          .filter(
            (booking) =>
              String(booking.paymentMethod || "CASH").trim().toUpperCase() ===
              method,
          )
          .reduce(
            (total, booking) => total + getBookingRevenueAmount(booking),
            0,
          );
        return totals;
      },
      {},
    );

    writeLine("BOOKING Z REPORT", { align: "center", fontStyle: "bold" });
    writeLine(zNumber, { align: "center", fontStyle: "bold" });
    writeLine(`Generated: ${reportTime}`, { align: "center" });
    writeDivider();
    writeLine(`Bookings: ${reportBookings.length}`, { fontStyle: "bold" });
    writeLine(`Total: INR ${formatAmount(totalAmount)}`, { fontStyle: "bold" });
    writeLine(
      `CASH: INR ${formatAmount(paymentMethodTotals.CASH)}`,
      { fontStyle: "bold" },
    );
    writeLine(`UPI: INR ${formatAmount(paymentMethodTotals.UPI)}`);
    writeLine(`ONLINE: INR ${formatAmount(paymentMethodTotals.ONLINE)}`);
    ["PAID", "PENDING", "FAILED"].forEach((status) => {
      const statusBookings = reportBookings.filter(
        (booking) => getBookingStatus(booking) === status,
      );
      const statusAmount = statusBookings.reduce(
        (total, booking) => total + getBookingRevenueAmount(booking),
        0,
      );
      writeLine(
        `${status}: ${statusBookings.length} / INR ${formatAmount(statusAmount)}`,
      );
    });
    writeDivider();

    reportBookings.forEach((booking, index) => {
      const bookingType = getBookingTypeLabel(booking, ticketTypes);
      const bookingDate = booking.slotDateTime || booking.createdAt;

      writeLine(`${index + 1}. ${booking.name || "Guest"}`, {
        fontStyle: "bold",
      });
      writeLine(`Type: ${bookingType}`);
      writeLine(
        `Date: ${
          bookingDate
            ? new Date(bookingDate).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
              })
            : "N/A"
        }`,
      );
      writeLine(`Phone: ${booking.phone || "N/A"}`);
      writeLine(`Tickets: ${booking.totalSeats || 0}`);
      writeLine(`Amount: INR ${formatAmount(getBookingRevenueAmount(booking))}`);
      writeLine(
        `Status: ${getBookingStatus(booking)} / ${booking.paymentMethod || "N/A"}`,
      );
      writeDivider();
    });

    const pdfUrl = URL.createObjectURL(pdf.output("blob"));
    const downloadLink = document.createElement("a");
    downloadLink.href = pdfUrl;
    downloadLink.download = `thermal_${zNumber.replace(/[^a-zA-Z0-9-]/g, "")}.pdf`;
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
        setThermalReportError("The PDF downloaded, but printing could not start.");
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

            <Button
              iconPosition="left"
              icon={Printer}
              text="Thermal Z Report"
              onClick={downloadAndPrintZReport}
              disabled={!bookings?.length}
            />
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
