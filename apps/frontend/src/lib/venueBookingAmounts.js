import {
  ELECTRICITY_CHARGE_BY_OPTION,
  SECURITY_DEPOSIT_BY_OPTION,
} from "@/lib/placeAnnexures";

const VENUE_ANNEXURE_OPTIONS = new Set(["A1", "A2", "A3"]);

export const isVenueBookingItem = (item) => {
  const place = item?.place || {};
  const option = String(place.annexureOption || "").toUpperCase();

  return (
    String(place.annexure || "").toUpperCase() === "A" &&
    VENUE_ANNEXURE_OPTIONS.has(option)
  );
};

export const getVenueElectricityChargeItems = (booking) => {
  const charges = new Map();

  (booking?.annexureItems || []).forEach((item) => {
    const place = item.place || {};
    const option = String(place.annexureOption || "").toUpperCase();
    const amount = Number(
      ELECTRICITY_CHARGE_BY_OPTION[option]?.[item.durationHours] || 0,
    );

    if (amount <= 0) return;

    const id = place.id || item.placeId || place.name || "venue";
    const charge = charges.get(id) || {
      name: place.name || "Venue",
      count: 0,
      amount: 0,
    };
    charge.count += 1;
    charge.amount += amount;
    charges.set(id, charge);
  });

  return [...charges.values()].map((charge) => ({
    ...charge,
    amount: Math.round(charge.amount * 100) / 100,
  }));
};

export const getVenueElectricityCharges = (booking) => {
  const summary = getVenueElectricityChargeItems(booking).reduce(
    (summary, item) => ({
      count: summary.count + item.count,
      amount: summary.amount + item.amount,
    }),
    { count: 0, amount: 0 },
  );

  return {
    ...summary,
    amount: Math.round(summary.amount * 100) / 100,
  };
};

export const getBookingElectricityAmount = (booking) => {
  const venueElectricity = getVenueElectricityCharges(booking).amount;

  return (
    Math.round(
      (venueElectricity +
        Number(booking?.otherActivityElectricityAmount || 0)) *
        100,
    ) / 100
  );
};

export const getVenueBookingItems = (booking) => {
  const depositPlaceIds = new Set();
  let additionalElectricityAssigned = false;

  return (booking?.annexureItems || [])
    .filter(isVenueBookingItem)
    .map((item) => {
      const place = item.place || {};
      const option = String(place.annexureOption || "").toUpperCase();
      const id = place.id || item.placeId || place.name;
      const placeId = String(id);
      const isFirstItemForPlace = !depositPlaceIds.has(placeId);
      depositPlaceIds.add(placeId);

      const securityDeposit =
        item.securityDeposit == null
          ? isFirstItemForPlace
            ? Number(SECURITY_DEPOSIT_BY_OPTION[option] || 0)
            : 0
          : Number(item.securityDeposit || 0);
      const electricityCharge = Number(
        ELECTRICITY_CHARGE_BY_OPTION[option]?.[item.durationHours] || 0,
      );
      const additionalElectricity = additionalElectricityAssigned
        ? 0
        : Number(booking.otherActivityElectricityAmount || 0);
      const electricityAmount = electricityCharge + additionalElectricity;

      additionalElectricityAssigned = true;

      return {
        id,
        name: place.name || "Venue",
        electricityAmount,
        amount:
          Number(item.amount || 0) +
          securityDeposit +
          electricityAmount,
      };
    });
};
