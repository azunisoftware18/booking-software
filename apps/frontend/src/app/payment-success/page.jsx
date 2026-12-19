"use client";

import { Suspense, useEffect, useRef, useCallback } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Download, CheckCheck, Printer } from "lucide-react";
import { useBookingById } from "@/hooks/useBooking";
import api from "@/lib/api";

function getTicketGstGroups(tickets = []) {
  const groups = new Map();

  for (const ticket of tickets) {
    const type = ticket.type;
    if (!type) continue;

    const taxPercent = Number(type.taxPercent || 0);
    const total = Math.round(Number(type.price) * 100) / 100;
    const base =
      taxPercent > 0
        ? Math.round((total / (1 + taxPercent / 100)) * 100) / 100
        : total;
    const tax = Math.round((total - base) * 100) / 100;
    const cgst = Math.round((tax / 2) * 100) / 100;
    const key = type.id || `${type.name}-${taxPercent}`;
    const group = groups.get(key) || {
      id: type.id,
      name: type.name,
      price: total,
      quantity: 0,
      base: 0,
      cgst: 0,
      sgst: 0,
      taxPercent,
    };

    group.quantity += 1;
    group.base += base;
    group.cgst += cgst;
    group.sgst += Math.round((tax - cgst) * 100) / 100;
    groups.set(key, group);
  }

  return Array.from(groups.values());
}

function getAnnexureGroups(items = []) {
  const groups = new Map();

  for (const item of items) {
    const time = new Date(item.slotDateTime).toISOString().slice(11, 16);
    const key = [
      item.placeId,
      time,
      item.durationHours ?? "",
      item.persons ?? 0,
      item.students ?? 0,
    ].join(":");
    const group = groups.get(key) || {
      ...item,
      key,
      amount: 0,
      slotDates: [],
    };

    group.amount += Number(item.amount || 0);
    group.slotDates.push(item.slotDateTime);
    groups.set(key, group);
  }

  return Array.from(groups.values()).map((group) => {
    const sortedDates = group.slotDates.sort(
      (first, second) => new Date(first) - new Date(second),
    );
    return {
      ...group,
      firstSlotDateTime: sortedDates[0],
      lastSlotDateTime: sortedDates[sortedDates.length - 1],
    };
  });
}

function SuccessContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const bookingId = searchParams.get("bookingId")?.trim();
  const receiptToken = searchParams.get("receiptToken");
  const hasAutoPrinted = useRef(false);

  const { data: booking, isLoading } = useBookingById(bookingId, receiptToken);
  const placeId = booking?.placeId || booking?.place?.id;

  const handleDownload = () => {
    const baseUrl = api.defaults.baseURL || "http://localhost:8000/api";
    const downloadUrl = receiptToken
      ? `${baseUrl}/ticket/receipt/${bookingId}/download?receiptToken=${encodeURIComponent(receiptToken)}&format=thermal`
      : `${baseUrl}/ticket/download/${bookingId}?format=thermal`;
    window.open(downloadUrl, "_blank");
  };

  const handlePrint = useCallback(async () => {
    try {
      const baseUrl = api.defaults.baseURL || "http://localhost:8000/api";

      const downloadUrl = receiptToken
        ? `${baseUrl}/ticket/receipt/${bookingId}/download?receiptToken=${encodeURIComponent(receiptToken)}&format=thermal`
        : `${baseUrl}/ticket/download/${bookingId}?format=thermal`;

      // Fetch the thermal-size PDF for direct printing.
      const response = await api.get(downloadUrl, {
        responseType: "blob",
      });

      const pdfBlob = new Blob([response.data], {
        type: "application/pdf",
      });

      const pdfUrl = URL.createObjectURL(pdfBlob);

      // Create hidden iframe for printing
      const iframe = document.createElement("iframe");

      iframe.style.position = "fixed";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "none";
      iframe.style.visibility = "hidden";

      iframe.src = pdfUrl;

      document.body.appendChild(iframe);

      iframe.onload = () => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();

        iframe.contentWindow.onafterprint = () => {
          iframe.remove();
          URL.revokeObjectURL(pdfUrl);
        };
      };
    } catch (error) {
      console.error("Ticket print failed:", error);
      alert("Unable to print E-Ticket. Please try again.");
    }
  }, [bookingId, receiptToken]);

  useEffect(() => {
    const isAutoPrintEnabled =
      window.localStorage.getItem("autoPrintTickets") === "true";

    if (!bookingId || isLoading || !booking || !isAutoPrintEnabled || hasAutoPrinted.current) {
      return;
    }

    const printTimer = window.setTimeout(() => {
      hasAutoPrinted.current = true;
      handlePrint();
    }, 500);

    return () => window.clearTimeout(printTimer);
  }, [booking, bookingId, handlePrint, isLoading]);

  if (isLoading) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-sandstone">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-4 border-gold/20 border-t-royal-blue rounded-full animate-spin" />
          <p className="font-serif italic text-royal-blue/70 text-xs tracking-widest uppercase">
            Verifying Treasury Ledger...
          </p>
        </div>
      </div>
    );
  }
  const annexureGroups = getAnnexureGroups(booking?.annexureItems);
  const annexureDates = (booking?.annexureItems || [])
    .map((item) => new Date(item.slotDateTime))
    .sort((first, second) => first - second);
  const isEntryFeeBooking = booking?.bookingType === "ENTRY_FEE";
  const hasEntryFeeTicket =
    isEntryFeeBooking ||
    (booking?.bookingType === "ANNEXURE" && booking?.tickets?.length > 0);
  const visitDateTime = booking?.slotDateTime && !isEntryFeeBooking
    ? new Date(booking.slotDateTime)
    : booking?.createdAt
      ? new Date(booking.createdAt)
      : null;
  const visitTimeDateTime =
    hasEntryFeeTicket && booking?.createdAt
      ? new Date(booking.createdAt)
      : visitDateTime;
  const visitTimeZone = hasEntryFeeTicket || !booking?.slotDateTime
    ? "Asia/Kolkata"
    : "UTC";
  const formatVisitDate = (date) =>
    date.toLocaleDateString("en-IN", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  const formattedDate = booking?.slotDateTime
    ? booking.bookingType === "ANNEXURE" && annexureDates.length > 1
      ? `${formatVisitDate(annexureDates[0])} – ${formatVisitDate(
          annexureDates[annexureDates.length - 1],
        )}`
      : formatVisitDate(new Date(booking.slotDateTime))
    : visitDateTime && !Number.isNaN(visitDateTime.getTime())
      ? visitDateTime.toLocaleDateString("en-IN", {
          weekday: "long",
          day: "2-digit",
          month: "long",
          year: "numeric",
          timeZone: "Asia/Kolkata",
        })
      : "-";

  const formattedTime =
    visitTimeDateTime && !Number.isNaN(visitTimeDateTime.getTime())
      ? visitTimeDateTime.toLocaleTimeString("en-IN", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
          timeZone: visitTimeZone,
        })
      : "-";
  const allTicketGroups = getTicketGstGroups(booking?.tickets);
  const ticketGstGroups = allTicketGroups.filter(
    (group) => group.taxPercent > 0,
  );
  const formatAmount = (amount) =>
    Number(amount).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  
return (
  <div className="min-h-screen w-full bg-[#faf7ef] px-3 py-8 sm:px-5 sm:py-10">
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5">

      {/* Success Header */}
      <motion.div
        initial={{ scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 240, damping: 18 }}
        className="flex h-14 w-14 items-center justify-center rounded-full border border-gold/20 bg-gradient-to-br from-[#1b4332] to-[#0d2117] shadow-lg sm:h-16 sm:w-16"
      >
        <CheckCheck size={30} className="text-gold" />
      </motion.div>

      <motion.div
        initial={{ y: 10, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="text-center"
      >
        <p className="text-[10px] font-extrabold uppercase tracking-[7px] text-jaipur-dark sm:text-xs sm:tracking-[9px]">
          Booking Confirmed
        </p>

        <h1 className="mt-1 font-serif text-2xl font-bold tracking-wide text-royal-blue sm:text-4xl">
          Reservation Complete
        </h1>

        <p className="mt-2 text-xs text-gray-500">
          Your booking has been successfully confirmed.
        </p>
      </motion.div>

      {/* Ticket Card */}
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.15, duration: 0.4 }}
        className="relative w-full overflow-hidden rounded-2xl border border-gold/25 bg-white shadow-[0_15px_45px_rgba(11,33,73,0.07)]"
      >
        {/* Inner Border */}
        <div className="pointer-events-none absolute inset-2 rounded-xl border border-gold/10" />

        {/* Ticket Header */}
        <div className="relative px-5 pb-5 pt-7 text-center sm:px-8">
          <p className="text-[9px] font-bold uppercase tracking-[4px] text-jaipur-dark">
            Official Booking Ticket
          </p>

          <h2 className="mt-1 break-words font-serif text-2xl font-bold text-royal-blue sm:text-3xl">
            {booking?.bookingType === "ENTRY_FEE"
              ? "Entry Ticket"
              : booking?.place?.name ||
                booking?.placeId?.name ||
                "Booking Complete"}
          </h2>

          <p className="mt-1 text-xs font-medium text-gray-500">
            {booking?.place?.location || "Jaipur, Rajasthan"}
          </p>
        </div>

        <div className="mx-5 border-t border-gold/15 sm:mx-8" />

        {/* Visit Details */}
        <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:px-8">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              Date of Visit
            </p>
            <p className="mt-1 break-words font-serif text-sm font-bold text-royal-blue sm:text-base">
              {formattedDate}
            </p>
          </div>

          <div className="min-w-0">
            {/* <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              {booking?.bookingType === "ANNEXURE"
                ? "Reserved Venue-Days"
                : "Reserved Seats"}
            </p> */}

            {/* <p className="mt-1 font-serif text-sm font-bold text-royal-blue sm:text-base">
              {booking?.bookingType === "ANNEXURE" ? (
                booking?.totalSeats || "-"
              ) : (
                <>
                  Visitor :
                  <span className="ml-2 text-lg text-jaipur-dark">
                    {booking?.totalSeats || "-"}
                  </span>
                </>
              )}
            </p> */}
          </div>
        </div>

        {/* Booking Contact */}
        <div className="mx-5 border-t border-gray-100 sm:mx-8" />

        <div className="px-5 py-4 sm:px-8">
          <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-gray-400">
            Booking Contact
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            {/* <div className="min-w-0">
              <p className="text-[9px] uppercase text-gray-400">Name</p>
              <p className="mt-1 break-words text-xs font-semibold text-royal-blue">
                {booking?.name || "-"}
              </p>
            </div> */}

            <div className="min-w-0">
              <p className="text-[9px] uppercase text-gray-400">Phone</p>
              <p className="mt-1 break-words text-xs font-semibold text-royal-blue">
                {booking?.phone || "-"}
              </p>
            </div>

            {/* <div className="min-w-0">
              <p className="text-[9px] uppercase text-gray-400">Email</p>
              <p className="mt-1 break-all text-xs font-semibold text-royal-blue">
                {booking?.email || "-"}
              </p>
            </div> */}
          </div>
        </div>

        {/* Annexure Options */}
        {booking?.bookingType === "ANNEXURE" &&
          booking.annexureItems?.length > 0 && (
            <>
              <div className="mx-5 border-t border-gray-100 sm:mx-8" />

              <div className="px-5 py-4 sm:px-8">
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Selected Options
                </p>

                <div className="space-y-4">
                  {annexureGroups.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-xs font-bold text-royal-blue">
                          {item.place?.annexure} -{" "}
                          {item.place?.annexureOption}:{" "}
                          {item.place?.name}
                        </p>

                        <p className="mt-1 text-[11px] leading-5 text-gray-500">
                          {new Date(
                            item.firstSlotDateTime
                          ).toLocaleDateString("en-IN")}

                          {item.firstSlotDateTime !==
                            item.lastSlotDateTime &&
                            ` - ${new Date(
                              item.lastSlotDateTime
                            ).toLocaleDateString("en-IN")}`}

                          {item.firstSlotDateTime &&
                            ` · ${new Date(
                              `1970-01-01T${item.firstSlotDateTime
                                .split("T")[1]
                                .slice(0, 5)}`
                            ).toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                              hour12: true,
                            })}`}
                        </p>

                        <p className="text-[11px] text-gray-500">
                          {item.durationHours != null
                            ? `${item.durationHours} hours × ${item.slotDates.length} days`
                            : `${item.persons} persons, ${item.students} students`}
                        </p>
                      </div>

                      <p className="shrink-0 text-xs font-bold text-jaipur-dark">
                        ₹{Number(item.amount).toLocaleString("en-IN")}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

        {/* Entry Tickets */}
        {booking?.tickets?.length > 0 && (
          <>
            <div className="mx-5 border-t border-gray-100 sm:mx-8" />

            <div className="px-5 py-4 sm:px-8">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Entry Tickets
              </p>

              <div className="space-y-3">
                {allTicketGroups.map((ticket) => (
                  <div
                    key={ticket.id || `${ticket.name}-${ticket.taxPercent}`}
                    className="flex items-center justify-between gap-4"
                  >
                    <p className="min-w-0 break-words text-xs font-semibold text-royal-blue">
                      {ticket.name} × {ticket.quantity}
                    </p>

                    <p className="shrink-0 text-xs font-bold text-jaipur-dark">
                      ₹
                      {(
                        Number(ticket.price || 0) *
                        Number(ticket.quantity || 0)
                      ).toLocaleString("en-IN")}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* GST Breakup */}
        {booking?.bookingType !== "ANNEXURE" &&
          ticketGstGroups.some((group) => group.taxPercent > 0) && (
            <>
              <div className="mx-5 border-t border-gray-100 sm:mx-8" />

              <div className="px-5 py-4 sm:px-8">
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  GST Breakup
                </p>

                <div className="space-y-4">
                  {ticketGstGroups.map((group) => (
                    <div
                      key={group.id || `${group.name}-${group.taxPercent}`}
                      className="space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 break-words text-xs font-semibold text-royal-blue">
                          {group.name} × {group.quantity}
                        </p>

                        <p className="shrink-0 text-xs font-bold text-royal-blue">
                          Base ₹{formatAmount(group.base)}
                        </p>
                      </div>

                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-gray-500">
                        <span>
                          CGST {group.taxPercent / 2}%: ₹
                          {formatAmount(group.cgst)}
                        </span>

                        <span>
                          SGST {group.taxPercent / 2}%: ₹
                          {formatAmount(group.sgst)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

        {/* Total Amount */}
        <div className="border-t border-dashed border-gold/30 bg-[#faf7ef] px-5 py-5 sm:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[2px] text-gray-400">
                Total Fare Paid
              </p>

              <p className="mt-1 font-serif text-3xl font-black text-royal-blue">
                ₹
                {Number(booking?.totalAmount || 0).toLocaleString("en-IN", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>

            <div className="min-w-0 space-y-2 sm:max-w-[55%] sm:text-right">
              <div>
                <p className="text-[9px] uppercase tracking-wider text-gray-400">
                  Payment ID
                </p>
                <p className="break-all font-mono text-[10px] text-royal-blue/70">
                  {booking?.paymentId || "-"}
                </p>
              </div>

              <div>
                <p className="text-[9px] uppercase tracking-wider text-gray-400">
                  Transaction ID
                </p>
                <p className="break-all font-mono text-[10px] text-royal-blue/70">
                  {booking?.txnId || "-"}
                </p>
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Action Buttons */}
      <motion.div
        initial={{ y: 15, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.3 }}
        className="w-full max-w-sm space-y-3"
      >
        <button
          onClick={handleDownload}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-gold/30 bg-gradient-to-r from-jaipur-dark to-[#994113] px-5 py-3.5 font-serif text-xs font-bold uppercase tracking-[2px] text-white shadow-md transition hover:brightness-110 active:scale-[0.99] sm:text-sm"
        >
          Download E-Ticket
          <Download size={16} className="text-gold" />
        </button>

        <button
          onClick={handlePrint}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-jaipur-dark/25 bg-white px-5 py-3.5 font-serif text-xs font-bold uppercase tracking-[2px] text-jaipur-dark shadow-sm transition hover:bg-jaipur-dark hover:text-white active:scale-[0.99] sm:text-sm"
        >
          Print E-Ticket
          <Printer size={16} />
        </button>

        <button
          onClick={() => router.push(`/book-tickets/${placeId}`)}
          disabled={!placeId}
          className="flex w-full items-center justify-center gap-2 py-2 font-serif text-xs font-bold uppercase tracking-[2px] text-royal-blue/60 transition hover:text-royal-blue disabled:opacity-40"
        >
          Back To Home Gateway
          <span>⟶</span>
        </button>
      </motion.div>
    </div>
  </div>
);

}

export default function PaymentSuccessPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-sandstone font-serif italic text-royal-blue animate-pulse tracking-widest text-sm uppercase">
          Invoking Pass Summary...
        </div>
      }
    >
      <SuccessContent />
    </Suspense>
  );
}
