"use client";

import {
  TableShell,
  TableHead,
  TableBody,
  TableRow,
  TableEmpty,
  TableLoader,
} from "./core";

import ActionMenu from "../common/ActionMenu";
import { Eye, XCircle, Filter, RotateCcw } from "lucide-react";

import { useState, useMemo, useEffect } from "react";

import StatusBadge from "../common/StatusBadge";
import { isVenueBookingItem } from "@/lib/venueBookingAmounts";

export const isVenueRefundBooking = (booking) =>
  booking?.bookingType === "ANNEXURE" &&
  (booking.annexureItems || []).some(isVenueBookingItem);

export const getEntryFeeTicketSummary = (booking, ticketTypes) => {
  const typeCounts = new Map();

  for (const ticket of booking.tickets || []) {
    const typeName = ticket.type?.name;
    if (typeName) {
      typeCounts.set(typeName, (typeCounts.get(typeName) || 0) + 1);
    }
  }

  if (!typeCounts.size && Array.isArray(booking.ticketPayload)) {
    for (const item of booking.ticketPayload) {
      const ticketType = ticketTypes.find(
        (type) => String(type.id || type._id) === String(item.typeId),
      );
      if (ticketType?.name) {
        typeCounts.set(
          ticketType.name,
          (typeCounts.get(ticketType.name) || 0) + Number(item.quantity || 0),
        );
      }
    }
  }

  return (
    Array.from(typeCounts, ([name, quantity]) => `${name} `).join(", ") ||
    "Entry Fee"
  );
};

export const getBookingTypeLabel = (booking) => {
  const hasElectricity = Number(booking.otherActivityElectricityUnits || 0) > 0;
  const electricityLabel = `Electricity Charges${
    booking.otherActivityElectricityName
      ? ` (${booking.otherActivityElectricityName})`
      : ""
  }`;

  if (booking.bookingType !== "ENTRY_FEE") {
    const bookingType = booking.place?.name || "N/A";
    return hasElectricity
      ? `${bookingType} + ${electricityLabel}`
      : bookingType;
  }

  const hasTickets =
    booking.tickets?.length > 0 || booking.ticketPayload?.length > 0;

  if (!hasElectricity) return "Entry Fee";
  return hasTickets ? `Entry Fee + ${electricityLabel}` : electricityLabel;
};

export const getPersonTypeSummary = (booking, ticketTypes = []) => {
  const ticketNames =
    booking.tickets?.length > 0
      ? booking.tickets.map((ticket) => ticket.type?.name).filter(Boolean)
      : (booking.ticketPayload || [])
          .map(
            (item) =>
              ticketTypes.find(
                (type) => String(type.id || type._id) === String(item.typeId),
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

export default function BookingTable({
  data = [],
  allData = [],
  isLoading = false,
  loading = false,
  ticketTypes = [],
  onView,
  onCancel,
  onRefund,
  paginationProps,
  onFilteredDataChange,
}) {
  // =========================================================
  // FILTER STATES
  // =========================================================

  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [bookingTypeFilter, setBookingTypeFilter] = useState("");

  // =========================================================
  // LOADING
  // =========================================================
  //
  // Parent may send either isLoading or loading.
  // Support both so existing usage doesn't break.
  //
  // =========================================================

  const tableLoading = isLoading || loading;

  // =========================================================
  // CHECK ACTIVE FILTERS
  // =========================================================

  const hasActiveFilters = useMemo(() => {
    return Boolean(
      search.trim() || dateFilter || statusFilter || bookingTypeFilter,
    );
  }, [search, dateFilter, statusFilter, bookingTypeFilter]);

  // =========================================================
  // FILTER ALL DATA
  // =========================================================

  const filteredData = useMemo(() => {
    if (!Array.isArray(allData)) {
      return [];
    }

    // No filters active
    // Return all data.
    if (!hasActiveFilters) {
      return allData;
    }

    const searchTerm = search.toLowerCase().trim();

    return allData.filter((item) => {
      // =====================================================
      // SEARCH
      // =====================================================

      const matchesSearch =
        !searchTerm ||
        item.id?.toLowerCase().includes(searchTerm) ||
        item.name?.toLowerCase().includes(searchTerm) ||
        item.email?.toLowerCase().includes(searchTerm) ||
        item.place?.name?.toLowerCase().includes(searchTerm) ||
        item.phone?.toString().includes(searchTerm);

      // =====================================================
      // DATE
      // =====================================================

      const bookingDate =
        item.slotDateTime?.split("T")[0] || item.createdAt?.split("T")[0] || "";
      const matchesDate = !dateFilter || bookingDate === dateFilter;

      // =====================================================
      // STATUS
      // =====================================================

      const matchesStatus =
        !statusFilter ||
        item.status?.toLowerCase() === statusFilter.toLowerCase();

      // =====================================================
      // BOOKING TYPE
      // =====================================================

      const matchesBookingType =
        !bookingTypeFilter ||
        item.bookingType?.toLowerCase() === bookingTypeFilter.toLowerCase();

      return (
        matchesSearch && matchesDate && matchesStatus && matchesBookingType
      );
    });
  }, [
    allData,
    search,
    dateFilter,
    statusFilter,
    bookingTypeFilter,
    hasActiveFilters,
  ]);

  // =========================================================
  // NOTIFY PARENT
  // =========================================================
  //
  // IMPORTANT:
  // Do not use a callback that is recreated on every parent
  // render. Parent now uses useCallback.
  //
  // Also pass whether filters are active.
  //
  // =========================================================

  useEffect(() => {
    if (!onFilteredDataChange) {
      return;
    }

    onFilteredDataChange(filteredData, hasActiveFilters);
  }, [filteredData, hasActiveFilters, onFilteredDataChange]);

  // =========================================================
  // STATUS OPTIONS
  // =========================================================

  const statusOptions = useMemo(() => {
    if (!Array.isArray(allData) || allData.length === 0) {
      return [];
    }

    return [
      ...new Set(allData.map((item) => item.status).filter(Boolean)),
    ].sort();
  }, [allData]);

  // =========================================================
  // BOOKING TYPE OPTIONS
  // =========================================================

  const bookingTypeOptions = useMemo(() => {
    return Array.isArray(ticketTypes) ? ticketTypes : [];
  }, [ticketTypes]);

  // =========================================================
  // TABLE COLUMNS
  // =========================================================

  const columns = [
    "Booking ID",
    "Phone",
    "Booking Type",
    "Person Type",
    "Slot",
    "Total Tickets",
    "Amount",
    "Transaction ID",
    "Payment ID",
    "Status",
    "Refund Status",
    "Created",
    "Payment Method",
    "Action",
  ];

  // =========================================================
  // CLEAR FILTERS
  // =========================================================

  const clearAllFilters = () => {
    setSearch("");
    setDateFilter("");
    setStatusFilter("");
    setBookingTypeFilter("");
  };

  // =========================================================
  // RENDER
  // =========================================================

  return (
    <div className="w-full overflow-x-auto rounded-xl border border-slate-200 bg-white">
      {/* FILTERS OUTSIDE TABLE */}
      <div className="w-full border-b border-slate-100 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* Date Filter */}
          <div className="relative">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all cursor-pointer"
              title="Filter by booking date"
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white min-w-35 cursor-pointer"
          >
            <option value="">All Status</option>

            {statusOptions.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>

          {/* Entries Per Page */}
          <div className="flex items-center gap-2">
            <span className="text-sm text-slate-600 whitespace-nowrap">
              Show Entries
            </span>

            <select
              value={paginationProps?.itemsPerPage || 10}
              onChange={(e) =>
                paginationProps?.onItemsPerPageChange?.(e.target.value)
              }
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white cursor-pointer"
            >
              <option value={10}>10</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>

            {/* <span className="text-sm text-slate-600 whitespace-nowrap">
              Entries
            </span> */}
          </div>

          {/* Active Filters */}
          {hasActiveFilters && (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 px-3 py-2 bg-blue-50 text-blue-700 rounded-lg text-xs font-medium">
                <Filter className="w-3 h-3" />
                Filters active
              </div>

              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg transition-colors font-medium"
              >
                <XCircle className="w-4 h-4" />
                Clear All
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TABLE */}
      <div className="w-full">
        <TableShell
          title="Bookings"
          subtitle={`${filteredData.length} total bookings${
            hasActiveFilters ? " (filtered)" : ""
          }`}
          searchProps={{
            value: search,
            onChange: (e) => setSearch(e.target.value),
            onClear: () => setSearch(""),
            placeholder: "Search name, email or place...",
          }}
          paginationProps={paginationProps}
        >
          <TableHead columns={columns} />

          <TableBody>
            {isLoading ? (
              <TableLoader rows={7} />
            ) : data.length === 0 ? (
              <TableEmpty
                colSpan={columns.length}
                message={
                  hasActiveFilters
                    ? "No bookings match your filters"
                    : "No bookings found"
                }
              />
            ) : (
              data.map((booking) => (
                <TableRow
                  key={booking.id}
                  renderActions={() => (
                    <ActionMenu
                      items={[
                        {
                          label: "View Details",
                          icon: Eye,
                          onClick: () => onView?.(booking),
                        },
                        ...(onRefund &&
                        isVenueRefundBooking(booking) &&
                        booking.status === "PAID" &&
                        !booking.refundedAt &&
                        booking.refundAmount == null
                          ? [
                              {
                                label: "Process Refund",
                                icon: RotateCcw,
                                onClick: () => onRefund(booking),
                              },
                            ]
                          : []),
                        // {
                        //   label: "Cancel Booking",
                        //   icon: XCircle,
                        //   danger: true,
                        //   onClick: () => onCancel?.(booking),
                        //   disabled:
                        //     booking.status === "CANCELLED" ||
                        //     booking.status === "FAILED",
                        // },
                      ]}
                    />
                  )}
                >
                  {/* Phone */}
                  <td className="px-4 py-3 text-slate-600 md:px-6 md:py-4">
                    {booking.id.slice(-12).toUpperCase()}
                  </td>
                  <td className="px-4 py-3 text-slate-600 md:px-6 md:py-4">
                    {booking.phone || "N/A"}
                  </td>

                  {/* Person Type */}
                  <td className="px-4 py-3 text-slate-700 md:px-6 md:py-4">
                    {getPersonTypeSummary(booking, ticketTypes)}
                  </td>

                  {/* Booking Type */}
                  <td className="px-4 py-3 text-slate-700 md:px-6 md:py-4">
                    {getBookingTypeLabel(booking, bookingTypeOptions)}
                  </td>

                  {/* Slot */}
                  <td className="px-4 py-3 text-slate-500 md:px-6 md:py-4">
                    <div className="flex flex-col">
                      <span className="text-sm">
                        {booking.slotDateTime?.split("T")[0] || "N/A"}
                      </span>

                      <span className="text-xs text-slate-400">
                        {booking.slotDateTime?.split("T")[1]?.slice(0, 5) ||
                          "N/A"}
                      </span>
                    </div>
                  </td>

                  {/* Total Tickets */}
                  <td className="px-4 py-3 text-slate-600 text-center md:px-6 md:py-4">
                    {booking.totalSeats || 0}
                  </td>

                  {/* Amount */}
                  <td className="px-4 py-3 font-semibold text-slate-800 md:px-6 md:py-4">
                    ₹{booking.totalAmount?.toLocaleString() || 0}
                  </td>

                  {/* Transaction ID */}
                  <td className="px-4 py-3 text-xs font-mono text-slate-500 md:px-6 md:py-4">
                    <span className="break-all max-w-35 inline-block">
                      {booking.txnId || "N/A"}
                    </span>
                  </td>

                  {/* Payment ID */}
                  <td className="px-4 py-3 text-xs font-mono text-slate-500 md:px-6 md:py-4">
                    <span className="break-all max-w-35 inline-block">
                      {booking.paymentId || "N/A"}
                    </span>
                  </td>

                  {/* Status */}
                  <td className="px-4 py-3 md:px-6 md:py-4">
                    <StatusBadge status={booking.status} />
                  </td>

                  {/* Refund Status */}
                  <td className="px-4 py-3 md:px-6 md:py-4">
                    {isVenueRefundBooking(booking) ? (
                      Boolean(booking.refundedAt) ||
                      booking.refundAmount != null ? (
                        <span className="inline-flex whitespace-nowrap rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                          Refunded
                        </span>
                      ) : booking.status === "PAID" ? (
                        <span className="inline-flex whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
                          Pending
                        </span>
                      ) : (
                        "-"
                      )
                    ) : (
                      "-"
                    )}
                  </td>

                  {/* Created */}
                  <td className="px-4 py-3 text-slate-500 text-sm md:px-6 md:py-4 whitespace-nowrap">
                    {booking.createdAt
                      ? new Date(booking.createdAt).toLocaleDateString(
                          "en-IN",
                          {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          },
                        )
                      : "N/A"}
                  </td>

                  {/* Payment Method */}
                  <td className="px-4 py-3 md:px-6 md:py-4">
                    <span className="inline-flex px-2 py-1 rounded-md text-[11px] font-medium bg-green-50 text-green-700 border border-green-100 whitespace-nowrap">
                      {booking.paymentMethod || "CASH"}
                    </span>
                  </td>
                </TableRow>
              ))
            )}
          </TableBody>
        </TableShell>
      </div>
    </div>
  );
}
