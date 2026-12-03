"use client";

import React, { useMemo } from "react";
import { useSelector } from "react-redux";
import { CalendarDays, MapPin, Wallet } from "lucide-react";

import StatCard from "@/components/common/StatCard";
import VisitorChart from "@/components/common/VisitorChart";

import { useTickets } from "@/lib/queries/useTickets";
import { useBookings } from "@/lib/queries/useBooking";
import { useSlots } from "@/lib/queries/useSlot";

const REVENUE_STATUSES = new Set(["PAID", "COMPLETED"]);
const indiaDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const getIndiaDateKey = (date) => {
  const parts = Object.fromEntries(
    indiaDateFormatter
      .formatToParts(date)
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export default function Page() {
  // =====================
  // PLACE
  // =====================
  const currentPlace = useSelector((state) => state.place.currentPlace);
  const placeId = currentPlace?.id;

  const date = new Date().toISOString().split("T")[0];

  // =====================
  // APIs
  // =====================
  const { data: tickets } = useTickets();
  const { data: bookings, isLoading: isLoadingBookings } = useBookings();
  const { data: slots } = useSlots({ placeId, date });
  const currentUser = useSelector((state) => state.auth?.user);
  const isLocationAdmin = currentUser?.role?.roleCode === "LOCATION_ADMIN";
  const todayInIndia = getIndiaDateKey(new Date());

  const todayEarningsByLocation = useMemo(() => {
    const earnings = new Map();
    const assignedLocationId =
      currentUser?.locationId || currentUser?.location?.id;

    (bookings || []).forEach((booking) => {
      if (
        isLocationAdmin &&
        assignedLocationId &&
        String(booking.locationId) !== String(assignedLocationId)
      ) {
        return;
      }

      const locationId =
        booking.locationId ||
        booking.location?.id ||
        booking.location?.name ||
        "unassigned";
      const locationName =
        booking.location?.name ||
        booking.location?.city ||
        (isLocationAdmin ? "Your location" : "Unassigned location");
      const locationEarnings = earnings.get(locationId) || {
        id: locationId,
        name: locationName,
        amount: 0,
      };
      const createdAt = new Date(booking.createdAt);

      if (
        !Number.isNaN(createdAt.getTime()) &&
        getIndiaDateKey(createdAt) === todayInIndia &&
        (REVENUE_STATUSES.has(booking.status) ||
          REVENUE_STATUSES.has(booking.paymentStatus))
      ) {
        locationEarnings.amount += Number(booking.totalAmount || 0);
      }

      earnings.set(locationId, locationEarnings);
    });

    if (isLocationAdmin && assignedLocationId && earnings.size === 0) {
      earnings.set(assignedLocationId, {
        id: assignedLocationId,
        name:
          currentUser?.location?.name ||
          currentUser?.location?.city ||
          "Your location",
        amount: 0,
      });
    }

    return [...earnings.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [bookings, currentUser, isLocationAdmin, todayInIndia]);

  // =====================
  // TOTAL REVENUE
  // =====================
  const totalRevenue =
    bookings?.reduce((sum, booking) => {
      if (
        REVENUE_STATUSES.has(booking.status) ||
        REVENUE_STATUSES.has(booking.paymentStatus)
      ) {
        return sum + Number(booking.totalAmount || 0);
      }
      return sum;
    }, 0) || 0;

  // =====================
  // TOTAL BOOKINGS
  // =====================
  const totalBookings =
    bookings?.filter(
      (booking) =>
        booking.status === "PAID" || booking.paymentStatus === "PAID",
    ).length || 0;

  // =====================
  // PENDING BOOKINGS
  // =====================
  const pendingBookings =
    bookings?.filter((booking) => booking.status === "PENDING").length || 0;

  // =====================
  // TOTAL SLOTS
  // =====================
  const totalSlots = slots?.length || 0;

  return (
    <div
      style={{ backgroundColor: "var(--background)" }}
      className="p-8 space-y-8 min-h-screen w-full"
    >
      {/* ===================== */}
      {/* PAGE HEADER */}
      {/* ===================== */}
      <div>
        <h1 className="text-3xl font-black text-slate-900 tracking-tight">
          Dashboard Overview
        </h1>
        <p className="text-slate-500 font-medium mt-1">
          Monitor bookings, visitors, revenue and slots.
        </p>
      </div>

      {/* ===================== */}
      {/* STAT CARDS */}
      {/* ===================== */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
        <StatCard
          title="Total Revenue"
          value={`₹${Number(totalRevenue).toLocaleString("en-IN")}`}
          percentage={12}
          isUp={true}
          trendingText="Revenue generated"
          subText="From all ticket bookings"
        />

        <StatCard
          title="Total Bookings"
          value={totalBookings}
          percentage={8}
          isUp={true}
          trendingText="Booking activity"
          subText="Total booking records"
        />

        <StatCard
          title="Pending Bookings"
          value={pendingBookings}
          percentage={5}
          isUp={false}
          trendingText="Awaiting confirmation"
          subText="Pending booking requests"
        />

        <StatCard
          title="Total Slots"
          value={totalSlots}
          percentage={4}
          isUp={true}
          trendingText="Available slot capacity"
          subText="Configured booking slots"
        />
      </div>

      <section
        aria-labelledby="today-location-earnings-title"
        className="overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-white to-blue-50/50 p-5 shadow-sm sm:p-6"
      >
        <div className="mb-5 flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 rounded-xl bg-blue-100 p-3 text-blue-700">
              <Wallet size={20} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="today-location-earnings-title"
                className="truncate text-lg font-bold text-slate-900 sm:text-xl"
              >
                {isLocationAdmin
                  ? "Today's Earnings"
                  : "Today's Earnings by Location"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Paid bookings created today
                {isLocationAdmin ? " for your assigned location" : ""}
              </p>
            </div>
          </div>
          
        </div>

        {isLoadingBookings ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div
                key={index}
                className="h-28 animate-pulse rounded-xl border border-slate-100 bg-white/80"
              />
            ))}
          </div>
        ) : todayEarningsByLocation.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {todayEarningsByLocation.map((location) => (
              <div
                key={location.id}
                className="group rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 rounded-lg bg-slate-100 p-2 text-slate-600 transition-colors group-hover:bg-blue-50 group-hover:text-blue-700">
                    <MapPin size={16} aria-hidden="true" />
                  </span>
                  <span className="truncate text-sm font-semibold text-slate-700">
                    {location.name}
                  </span>
                </div>
                <div className="mt-4 flex items-end justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Earned today
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
                      ₹{Number(location.amount).toLocaleString("en-IN")}
                    </p>
                  </div>
                  <span className="mb-1 rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                    Paid
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white/70 px-4 py-8 text-center">
            <span className="rounded-full bg-slate-100 p-3 text-slate-500">
              <Wallet size={20} aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-700">
              No earnings recorded today
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Paid booking earnings will appear here.
            </p>
          </div>
        )}
      </section>

      {/* ===================== */}
      {/* VISITOR CHART */}
      {/* ===================== */}
      {/* ✅ Wrapper with min-w-0 so flex/grid don't collapse */}
      <div className="w-full min-w-0">
        <VisitorChart tickets={tickets || []} />
      </div>
    </div>
  );
}
