export const ELECTRICITY_RATE_PER_UNIT = 15;

export const SECURITY_DEPOSIT_BY_OPTION = {
  A1: 10000,
  A2: 2500,
  A3: 4000,
  A4: 3000,
  A5: 4000,
  A6: 5500,
  A7: 12000,
};

export const ELECTRICITY_CHARGE_BY_OPTION = {
  A1: { 4: 1500, 8: 3000 },
  A2: { 4: 500, 8: 1000 },
  A3: { 4: 200, 8: 400 },
  A4: { 4: 200, 8: 400 },
  A5: { 4: 100, 8: 200 },
  A6: { 4: 1000, 8: 2000 },
  A7: { 4: 1500, 8: 3000 },
};

export const ANNEXURE_OPTIONS = {
  A: [
    {
      label: "Auditorium",
      value: "A1",
      rate4Hours: 5000,
      rate8Hours: 7000,
    },
    {
      label: "Conference Hall",
      value: "A2",
      rate4Hours: 1000,
      rate8Hours: 2000,
    },
    {
      label:
        "Open Air Theater and Lawn- Big",
      value: "A3",
      rate4Hours: 2000,
      rate8Hours: 3000,
    },
    {
      label:
        "Open Air Theater and Lawn- Small",
      value: "A4",

      rate4Hours: 1500,
      rate8Hours: 2000,
    },
    {
      label: "Temporary Exhibition Hall",
      value: "A5",
      rate4Hours: 2000,
      rate8Hours: 3500,
    },
    {
      label: "Office Back Side Lawn",
      value: "A6",
      rate4Hours: 2000,
      rate8Hours: 4000,
    },
    {
      label: "Boring Side Lawn",
      value: "A7",
      rate4Hours: 5000,
      rate8Hours: 10000,
    },
  ],

  B: [
    {
      label: "Auditorium",
      value: "B1",
      securityAmount: 10000,
      rate4Hours: 1500,
      rate8Hours: 3000,
    },
    {
      label: "Conference Hall",
      value: "B2",
      securityAmount: 2500,
      rate4Hours: 500,
      rate8Hours: 1000,
    },
    {
      label:
        "Open Air Theater and Lawn- Big",
      value: "B3",
      securityAmount: 4000,
      rate4Hours: 200,
      rate8Hours: 400,
    },
    {
      label:
        "Open Air Theater and Lawn- Small",
      value: "B4",
      securityAmount: 3000,
      rate4Hours: 200,
      rate8Hours: 400,
    },
    {
      label: "Temporary Exhibition Hall",
      value: "B5",
      securityAmount: 4000,
      rate4Hours: 100,
      rate8Hours: 200,
    },
    {
      label: "Office Back Side Lawn",
      value: "B6",
      securityAmount: 5500,
      rate4Hours: 1000,
      rate8Hours: 2000,
    },
    {
      label: "Boring Side Lawn",
      value: "B7",
      securityAmount: 12000,
      rate4Hours: 1500,
      rate8Hours: 3000,
    },
  ],

  C: [
    {
      label: "7D Theater",
      value: "C1",
      ratePerPerson: "20",
      ratePerStudent: "10",
    },

    {
      label: "3D Science Film Show",
      value: "C2",
      ratePerPerson: "20",
      ratePerStudent: "10",
    },
    {
      label: "Taramandal (Planetarium)",
      value: "C3",
      ratePerPerson: "10",
      ratePerStudent: "5",
    },
    {
      label: "I.T. Gallery",
      value: "C4",
      ratePerPerson: "20",
      ratePerStudent: "10",
    },
    {
      label: "Battery Operated Vehicle Ride",
      value: "C5",
      ratePerPerson: "10",
      ratePerStudent: "7",
    },
  ],

  D: [
    {
      label: "3D Science Film Show",
      value: "D1",
      ratePerPerson: "20",
      ratePerStudent: "10",
    },
    {
      label: "Taramandal (Planetarium)",
      value: "D2",
      ratePerPerson: "10",
      ratePerStudent: "5",
    },
    {
      label: "I.T. Gallery",
      value: "D3",
      ratePerPerson: "20",
      ratePerStudent: "10",
    },
    {
      label: "Battery Operated Vehicle Ride",
      value: "D4",
      ratePerPerson: "10",
      ratePerStudent: "7",
    },
  ],
};
