"use client";

import React, { useMemo } from "react";
import { useSelector } from "react-redux";
import { CalendarDays, MapPin, Wallet } from "lucide-react";

import StatCard from "@/components/common/StatCard";
import VisitorChart from "@/components/common/VisitorChart";

import { useTickets } from "@/lib/queries/useTickets";
import { useBookings } from "@/lib/queries/useBooking";
import { useSlots } from "@/lib/queries/useSlot";
import { useTicketTypes } from "@/lib/queries/useTicketType";
import { usePlaces } from "@/lib/queries/usePlace";
import { hasPermission } from "@/lib/dashboardPermissions";
import {
  getBookingElectricityAmount,
  getBookingRevenueAmount,
  getVenueBookingItems,
  isVenueBookingItem,
} from "@/lib/venueBookingAmounts";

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
  const {
    data: places,
    isLoading: isLoadingPlaces,
    isError: isPlacesError,
  } = usePlaces();
  const { data: slots } = useSlots({ placeId, date });
  const currentUser = useSelector((state) => state.auth?.user);
  const isLocationAdmin = currentUser?.role?.roleCode === "LOCATION_ADMIN";
  const assignedLocationId =
    currentUser?.locationId || currentUser?.location?.id;
  const hasAssignedLocation = Boolean(assignedLocationId);
  const canViewLocationDashboard =
    isLocationAdmin || hasPermission(currentUser, "DASHBOARD.READ");
  const todayInIndia = getIndiaDateKey(new Date());
  const {
    data: ticketTypes,
    isLoading: isLoadingTicketTypes,
    isError: isTicketTypesError,
  } = useTicketTypes(placeId, false, hasAssignedLocation);

  const todayEarningsByLocation = useMemo(() => {
    const earnings = new Map();

    (bookings || []).forEach((booking) => {
      if (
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
        (hasAssignedLocation ? "Your location" : "Unassigned location");
      const locationEarnings = earnings.get(locationId) || {
        id: locationId,
        name: locationName,
        amount: 0,
        paymentMethods: { ONLINE: 0, CASH: 0, UPI: 0 },
      };
      const createdAt = new Date(booking.createdAt);

      if (
        !Number.isNaN(createdAt.getTime()) &&
        getIndiaDateKey(createdAt) === todayInIndia &&
        (REVENUE_STATUSES.has(booking.status) ||
          REVENUE_STATUSES.has(booking.paymentStatus))
      ) {
        const amount = getBookingRevenueAmount(booking);
        const paymentMethod = String(booking.paymentMethod || "CASH")
          .trim()
          .toUpperCase();
        locationEarnings.amount += amount;
        if (Object.hasOwn(locationEarnings.paymentMethods, paymentMethod)) {
          locationEarnings.paymentMethods[paymentMethod] += amount;
        }
      }

      earnings.set(locationId, locationEarnings);
    });

    if (
      canViewLocationDashboard &&
      assignedLocationId &&
      earnings.size === 0
    ) {
      earnings.set(assignedLocationId, {
        id: assignedLocationId,
        name:
          currentUser?.location?.name ||
          currentUser?.location?.city ||
          "Your location",
        amount: 0,
        paymentMethods: { ONLINE: 0, CASH: 0, UPI: 0 },
      });
    }

    return [...earnings.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [
    bookings,
    currentUser,
    hasAssignedLocation,
    canViewLocationDashboard,
    assignedLocationId,
    todayInIndia,
  ]);

  const todayBookingBreakdown = useMemo(() => {
    const entryFeeCategories = new Map(
      (ticketTypes || []).map((ticketType) => [
        ticketType.id,
        {
          id: ticketType.id,
          name: ticketType.name,
          ticketCount: 0,
          amount: 0,
          unitPrices: new Set(),
          bookingIds: new Set(),
        },
      ]),
    );
    const otherActivities = new Map();
    const venues = new Map();
    const entryFeeBookingIds = new Set();
    const otherActivityBookingIds = new Set();
    const venueBookingIds = new Set();
    let totalEntryFeeTickets = 0;
    let totalEntryFeeAmount = 0;
    let totalActivityParticipants = 0;
    let totalActivityPersons = 0;
    let totalActivityStudents = 0;
    let totalActivityAmount = 0;
    let totalVenueAmount = 0;
    let totalElectricityAmount = 0;
    let totalElectricityUnits = 0;

    (places || []).forEach((place) => {
      if (!String(place.annexureOption || "").trim()) return;

      const isVenue = isVenueBookingItem({ place });
      const collection = isVenue ? venues : otherActivities;
      const id = place.id || place.name;
      if (!id) return;

      collection.set(id, {
        id,
        name: place.name || (isVenue ? "Venue" : "Other Activity"),
        annexure: place.annexure,
        annexureOption: place.annexureOption,
        rate4Hours: place.rate4Hours,
        rate8Hours: place.rate8Hours,
        ratePerPerson: place.ratePerPerson,
        ratePerStudent: place.ratePerStudent,
        bookingIds: new Set(),
        amount: 0,
        amountBreakdown: new Map(),
        electricityAmount: 0,
        seatCount: 0,
        personCount: 0,
        studentCount: 0,
      });
    });

    (bookings || []).forEach((booking) => {
      if (
        assignedLocationId &&
        String(booking.locationId) !== String(assignedLocationId)
      ) {
        return;
      }

      const createdAt = new Date(booking.createdAt);
      if (
        Number.isNaN(createdAt.getTime()) ||
        getIndiaDateKey(createdAt) !== todayInIndia ||
        !(
          REVENUE_STATUSES.has(booking.status) ||
          REVENUE_STATUSES.has(booking.paymentStatus)
        )
      ) {
        return;
      }

      const refundElectricityAmount = (
        booking.refundDetails?.items || []
      ).reduce(
        (total, item) => total + Number(item.electricityCharge || 0),
        0,
      );
      totalElectricityAmount +=
        getBookingElectricityAmount(booking) + refundElectricityAmount;
      totalElectricityUnits += Number(
        booking.otherActivityElectricityUnits || 0,
      );

      (booking.tickets || []).forEach((ticket) => {
        const categoryName = ticket.type?.name;
        if (!categoryName) return;

        const categoryId = ticket.type?.id || ticket.typeId || categoryName;
        const category = entryFeeCategories.get(categoryId) || {
          id: categoryId,
          name: categoryName,
          ticketCount: 0,
          amount: 0,
          unitPrices: new Set(),
          bookingIds: new Set(),
        };
        const ticketAmount = Number(ticket.type?.price || 0);
        category.ticketCount += 1;
        category.amount += ticketAmount;
        category.unitPrices.add(ticketAmount);
        category.bookingIds.add(booking.id);
        entryFeeCategories.set(categoryId, category);
        entryFeeBookingIds.add(booking.id);
        totalEntryFeeTickets += 1;
        totalEntryFeeAmount += ticketAmount;
      });

      getVenueBookingItems(booking).forEach(
        ({ id, name, amount, electricityAmount }) => {
          const venue = venues.get(id) || {
            id,
            name,
            bookingIds: new Set(),
            amount: 0,
            amountBreakdown: new Map(),
            electricityAmount: 0,
          };
          venue.bookingIds.add(booking.id);
          venue.amount += amount;
          venue.electricityAmount += electricityAmount;
          const amountGroup = venue.amountBreakdown.get(amount) || {
            count: 0,
            amount: 0,
          };
          amountGroup.count += 1;
          amountGroup.amount += amount;
          venue.amountBreakdown.set(amount, amountGroup);
          totalVenueAmount += amount;
          venueBookingIds.add(booking.id);
          venues.set(id, venue);
        },
      );

      (booking.annexureItems || []).forEach((item) => {
        if (isVenueBookingItem(item)) return;

        const place = item.place || {};
        if (place.id && !String(place.annexureOption || "").trim()) return;

        const activityName =
          place.name || item.otherProgramType || item.programType;
        if (!activityName) return;

        const activityId = place.id || activityName;
        const activity = otherActivities.get(activityId) || {
          id: activityId,
          name: activityName,
          annexure: place.annexure,
          annexureOption: place.annexureOption,
          bookingIds: new Set(),
          seatCount: 0,
          personCount: 0,
          studentCount: 0,
          amount: 0,
          amountBreakdown: new Map(),
        };
        activity.bookingIds.add(booking.id);
        const seatCount = Number(item.seatCount || 0);
        const personCount = Number(item.persons || 0);
        const studentCount = Number(item.students || 0);
        const amount = Number(item.amount || 0);
        activity.seatCount += seatCount;
        activity.personCount += personCount;
        activity.studentCount += studentCount;
        activity.amount += amount;
        totalActivityAmount += amount;
        if (personCount === 0 && studentCount === 0) {
          const amountGroup = activity.amountBreakdown.get(amount) || {
            count: 0,
            amount: 0,
          };
          amountGroup.count += 1;
          amountGroup.amount += amount;
          activity.amountBreakdown.set(amount, amountGroup);
        }
        otherActivityBookingIds.add(booking.id);
        totalActivityParticipants += seatCount;
        totalActivityPersons += personCount;
        totalActivityStudents += studentCount;
        otherActivities.set(activityId, activity);
      });
    });

    return {
      totalEntryFeeTickets,
      totalEntryFeeAmount: Math.round(totalEntryFeeAmount * 100) / 100,
      totalEntryFeeBookings: entryFeeBookingIds.size,
      totalOtherActivityBookings: otherActivityBookingIds.size,
      totalActivityParticipants,
      totalActivityPersons,
      totalActivityStudents,
      totalActivityAmount: Math.round(totalActivityAmount * 100) / 100,
      totalVenueBookings: venueBookingIds.size,
      totalVenueAmount: Math.round(totalVenueAmount * 100) / 100,
      totalElectricityAmount: Math.round(totalElectricityAmount * 100) / 100,
      totalElectricityUnits: Math.round(totalElectricityUnits * 100) / 100,
      entryFeeCategories: [...entryFeeCategories.values()]
        .map(({ bookingIds, unitPrices, ...category }) => ({
          ...category,
          amount: Math.round(category.amount * 100) / 100,
          bookingCount: bookingIds.size,
          unitPrice: unitPrices.size === 1 ? [...unitPrices][0] : null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      venues: [...venues.values()]
        .map(({ bookingIds, amountBreakdown, ...venue }) => ({
          ...venue,
          amount: Math.round(venue.amount * 100) / 100,
          electricityAmount: Math.round(venue.electricityAmount * 100) / 100,
          bookingCount: bookingIds.size,
          amountBreakdown: [...amountBreakdown.values()].map((group) => ({
            ...group,
            amount: Math.round(group.amount * 100) / 100,
          })),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      otherActivities: [...otherActivities.values()]
        .map(({ bookingIds, amountBreakdown, ...activity }) => ({
          ...activity,
          amount: Math.round(activity.amount * 100) / 100,
          bookingCount: bookingIds.size,
          amountBreakdown: [...amountBreakdown.values()].map((group) => ({
            ...group,
            amount: Math.round(group.amount * 100) / 100,
          })),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [
    bookings,
    places,
    assignedLocationId,
    ticketTypes,
    todayInIndia,
  ]);

  // =====================
  // TOTAL REVENUE
  // =====================
  const totalRevenue =
    bookings?.reduce((sum, booking) => {
      if (
        REVENUE_STATUSES.has(booking.status) ||
        REVENUE_STATUSES.has(booking.paymentStatus)
      ) {
        return sum + getBookingRevenueAmount(booking);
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
                {hasAssignedLocation
                  ? "Today's Earnings"
                  : "Today's Earnings by Location"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Paid bookings created today
                {hasAssignedLocation ? " for your assigned location" : ""}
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
              <React.Fragment key={location.id}>
                <div className="group rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="shrink-0 rounded-lg bg-slate-100 p-2 text-slate-600 transition-colors group-hover:bg-blue-50 group-hover:text-blue-700">
                      <MapPin size={16} aria-hidden="true" />
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-700">
                      {location.name}
                    </span>
                  </div>
                  <div className="mt-4">                    
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
                      ₹{Number(location.amount).toLocaleString("en-IN")}
                    </p>
                    <p className="text-xs font-medium text-slate-500">
                      Earned today
                    </p>
                  </div>
                </div>

                {canViewLocationDashboard &&
                  ["CASH", "ONLINE", "UPI"].map((method) => (
                    <div
                      key={`${location.id}-${method}`}
                      className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm"
                    >
                      <p className="text-sm font-semibold text-slate-600">
                        {method} Income
                      </p>
                      <p className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
                        ₹
                        {Number(
                          location.paymentMethods[method],
                        ).toLocaleString("en-IN")}
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Earned today
                      </p>
                    </div>
                  ))}
              </React.Fragment>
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

      {canViewLocationDashboard && (
        <>
          <section
            aria-labelledby="today-entry-fee-title"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="mb-5 border-b border-slate-100 pb-4">
              <h2
                id="today-entry-fee-title"
                className="text-lg font-bold text-slate-900 sm:text-xl"
              >
                Entry Fee Categories
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Today&apos;s paid entry fee bookings by category
              </p>
            </div>
            {isLoadingTicketTypes ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <div
                    key={index}
                    className="h-24 animate-pulse rounded-xl border border-slate-100 bg-white/80"
                  />
                ))}
              </div>
            ) : isTicketTypesError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-8 text-center text-sm text-red-700"
              >
                Unable to load entry fee categories.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm">
                  <p className="text-sm font-semibold text-blue-800">
                    Total Entry Fee
                  </p>
                  <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                    {todayBookingBreakdown.totalEntryFeeTickets.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    Tickets sold ·{" "}
                    {todayBookingBreakdown.totalEntryFeeBookings.toLocaleString(
                      "en-IN",
                    )}{" "}
                    bookings
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    Amount · ₹
                    {todayBookingBreakdown.totalEntryFeeAmount.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                </div>
                {todayBookingBreakdown.entryFeeCategories.length ? (
                  todayBookingBreakdown.entryFeeCategories.map((category) => (
                    <div
                      key={category.id}
                      className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm"
                    >
                      <p className="truncate text-sm font-semibold text-slate-700">
                        {category.name}
                      </p>
                      <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                        {category.ticketCount.toLocaleString("en-IN")}
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Tickets sold · {category.bookingCount} bookings
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        {category.unitPrice === null
                          ? `Amount · ₹${category.amount.toLocaleString("en-IN")}`
                          : `${category.ticketCount.toLocaleString("en-IN")} × ₹${category.unitPrice.toLocaleString("en-IN")} = ₹${category.amount.toLocaleString("en-IN")}`}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 sm:col-span-2 xl:col-span-3">
                    No entry fee bookings recorded today.
                  </p>
                )}
              </div>
            )}
          </section>

          

          <section
            aria-labelledby="today-venue-bookings-title"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="mb-5 border-b border-slate-100 pb-4">
              <h2
                id="today-venue-bookings-title"
                className="text-lg font-bold text-slate-900 sm:text-xl"
              >
                Venue Bookings
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Today&apos;s paid bookings and amount by venue
              </p>
            </div>
            {isLoadingBookings || isLoadingPlaces ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <div
                    key={index}
                    className="h-24 animate-pulse rounded-xl border border-slate-100 bg-white/80"
                  />
                ))}
              </div>
            ) : isPlacesError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-8 text-center text-sm text-red-700"
              >
                Unable to load venues.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm">
                  <p className="text-sm font-semibold text-blue-800">
                    Total Venue Bookings
                  </p>
                  <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                    {todayBookingBreakdown.totalVenueBookings.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    Bookings · ₹
                    {todayBookingBreakdown.totalVenueAmount.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                  {/* <p className="mt-1 text-xs font-medium text-slate-500">
                    Electricity · ₹
                    {todayBookingBreakdown.venues
                      .reduce((total, venue) => total + venue.electricityAmount, 0)
                      .toLocaleString("en-IN")}
                  </p> */}
                </div>
                {todayBookingBreakdown.venues.length ? (
                  todayBookingBreakdown.venues.map((venue) => (
                    <div
                      key={venue.id}
                      className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm"
                    >
                      <p className="truncate text-sm font-semibold text-slate-700">
                        {venue.name}
                      </p>
                      <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                        {venue.bookingCount.toLocaleString("en-IN")}
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Bookings · Amount ₹
                        {venue.amount.toLocaleString("en-IN")}
                      </p>
                      {venue.amountBreakdown.length ? (
                        venue.amountBreakdown.map((group, index) => (
                          <p
                            key={`${venue.id}-${index}`}
                            className="mt-1 text-xs font-medium text-slate-500"
                          >
                            {group.count.toLocaleString("en-IN")} × ₹
                            {(group.amount / group.count).toLocaleString(
                              "en-IN",
                            )}{" "}
                            = ₹{group.amount.toLocaleString("en-IN")}
                          </p>
                        ))
                      ) : (
                        [
                          ["4 hours", venue.rate4Hours],
                          ["8 hours", venue.rate8Hours],
                        ]
                          .filter(([, rate]) => rate != null)
                          .map(([duration, rate]) => (
                            <p
                              key={`${venue.id}-${duration}`}
                              className="mt-1 text-xs font-medium text-slate-500"
                            >
                              {duration} · 0 × ₹
                              {Number(rate).toLocaleString("en-IN")} = ₹0
                            </p>
                          ))
                      )}
                      {/* <p className="mt-1 text-xs font-medium text-slate-500">
                        Electricity · ₹
                        {venue.electricityAmount.toLocaleString("en-IN")}
                      </p> */}
                    </div>
                  ))
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 sm:col-span-2 xl:col-span-3">
                    No venue bookings recorded today.
                  </p>
                )}
              </div>
            )}
          </section>

          <section
            aria-labelledby="today-other-activities-title"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="mb-5 border-b border-slate-100 pb-4">
              <h2
                id="today-other-activities-title"
                className="text-lg font-bold text-slate-900 sm:text-xl"
              >
                Other Activities
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Today&apos;s activity bookings, participants, and amounts
              </p>
            </div>
            {isLoadingBookings || isLoadingPlaces ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <div
                    key={index}
                    className="h-24 animate-pulse rounded-xl border border-slate-100 bg-white/80"
                  />
                ))}
              </div>
            ) : isPlacesError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-8 text-center text-sm text-red-700"
              >
                Unable to load other activities.
              </p>
            ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm">
                <p className="text-sm font-semibold text-blue-800">
                  Total Other Activities
                </p>
                <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                  {todayBookingBreakdown.totalOtherActivityBookings.toLocaleString(
                    "en-IN",
                  )}
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500">
                  Bookings ·{" "}
                  {todayBookingBreakdown.totalActivityParticipants.toLocaleString(
                    "en-IN",
                  )}{" "}
                  participants
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500">
                  Persons ·{" "}
                  {todayBookingBreakdown.totalActivityPersons.toLocaleString(
                    "en-IN",
                  )}{" "}
                  · Students ·{" "}
                  {todayBookingBreakdown.totalActivityStudents.toLocaleString(
                    "en-IN",
                  )}
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500">
                  Amount · ₹
                  {todayBookingBreakdown.totalActivityAmount.toLocaleString(
                    "en-IN",
                  )}
                </p>
              </div>
              {todayBookingBreakdown.otherActivities.length ? (
                todayBookingBreakdown.otherActivities.map((activity) => (
                  <div
                    key={activity.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm"
                  >
                    <p className="truncate text-sm font-semibold text-slate-700">
                      {activity.name}
                    </p>
                    {(activity.annexure || activity.annexureOption) && (
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        {[activity.annexure, activity.annexureOption]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                    <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                      {activity.bookingCount.toLocaleString("en-IN")}
                    </p>
                    <p className="mt-1 text-xs font-medium text-slate-500">
                      Bookings · {activity.seatCount.toLocaleString("en-IN")}{" "}
                      participants
                    </p>
                    {(activity.personCount > 0 ||
                      activity.studentCount > 0) && (
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Persons · {activity.personCount.toLocaleString("en-IN")}{" "}
                        · Students ·{" "}
                        {activity.studentCount.toLocaleString("en-IN")}
                      </p>
                    )}
                    {activity.ratePerPerson != null && (
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Persons ·{" "}
                        {activity.personCount.toLocaleString("en-IN")} × ₹
                        {Number(activity.ratePerPerson).toLocaleString(
                          "en-IN",
                        )}{" "}
                        = ₹
                        {(
                          activity.personCount *
                          Number(activity.ratePerPerson)
                        ).toLocaleString("en-IN")}
                      </p>
                    )}
                    {activity.ratePerStudent != null && (
                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Students ·{" "}
                        {activity.studentCount.toLocaleString("en-IN")} × ₹
                        {Number(activity.ratePerStudent).toLocaleString(
                          "en-IN",
                        )}{" "}
                        = ₹
                        {(
                          activity.studentCount *
                          Number(activity.ratePerStudent)
                        ).toLocaleString("en-IN")}
                      </p>
                    )}
                    {activity.ratePerPerson == null &&
                      activity.ratePerStudent == null &&
                      activity.amountBreakdown.length === 0 &&
                      [
                        ["4 hours", activity.rate4Hours],
                        ["8 hours", activity.rate8Hours],
                      ]
                        .filter(([, rate]) => rate != null)
                        .map(([duration, rate]) => (
                          <p
                            key={`${activity.id}-${duration}`}
                            className="mt-1 text-xs font-medium text-slate-500"
                          >
                            {duration} · 0 × ₹
                            {Number(rate).toLocaleString("en-IN")} = ₹0
                          </p>
                        ))}
                    {activity.amountBreakdown.map((group, index) => (
                      <p
                        key={`${activity.id}-${index}`}
                        className="mt-1 text-xs font-medium text-slate-500"
                      >
                        Items · {group.count.toLocaleString("en-IN")} × ₹
                        {(group.amount / group.count).toLocaleString(
                          "en-IN",
                        )}{" "}
                        = ₹{group.amount.toLocaleString("en-IN")}
                      </p>
                    ))}
                    <p className="mt-1 text-xs font-medium text-slate-500">
                      Total amount · ₹{activity.amount.toLocaleString("en-IN")}
                    </p>
                  </div>
                ))
              ) : (
                <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 sm:col-span-2 xl:col-span-3">
                  No other activity bookings recorded today.
                </p>
              )}
            </div>
            )}
          </section>

          <section
            aria-labelledby="today-electricity-charges-title"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="mb-5 border-b border-slate-100 pb-4">
              <h2
                id="today-electricity-charges-title"
                className="text-lg font-bold text-slate-900 sm:text-xl"
              >
                Electricity Charges
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Electricity charges from today&apos;s paid bookings
              </p>
            </div>
            {isLoadingBookings ? (
              <div className="h-24 animate-pulse rounded-xl border border-slate-100 bg-white/80" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm">
                  <p className="text-sm font-semibold text-blue-800">
                    Total Electricity Charges
                  </p>
                  <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
                    ₹
                    {todayBookingBreakdown.totalElectricityAmount.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    Additional units ·{" "}
                    {todayBookingBreakdown.totalElectricityUnits.toLocaleString(
                      "en-IN",
                    )}
                  </p>
                </div>
              </div>
            )}
          </section>
        </>
      )}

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
