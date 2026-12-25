import assert from "node:assert/strict";
import test from "node:test";

import { parseVehicleInput } from "../lib/vehicle-input.ts";

const NOW = new Date("2026-12-25T12:00:00Z");

// What app/company/vehicles/new/page.tsx sends for its placeholder values
// (Number("") is 0 for the optional fields it leaves empty).
const formPayload = (overrides = {}) => ({
  name: "Toyota Land Cruiser One Ten", make: "Toyota", model: "Land Cruiser", year: 2020,
  category: "4x4", transmission: "Automatic", seats: 7,
  driverAvailable: true, selfDriveAllowed: false, intercityAllowed: false,
  priceHour: 15, priceDay: 95, priceWeek: 600, priceMonth: 2200,
  description: "", depositAmount: 0, fuelType: "Diesel", plateNumber: "",
  ...overrides,
});

const errorOf = result => { assert.equal(result.ok, false, "expected the input to be refused"); return result.error; };

test("the add-vehicle form payload becomes the insert row unchanged", () => {
  assert.deepEqual(parseVehicleInput(formPayload({ name: "  Toyota   Land Cruiser  ", plateNumber: " HGA 1234 " }), NOW), {
    ok: true,
    value: {
      name: "Toyota Land Cruiser", make: "Toyota", model: "Land Cruiser", year: 2020, category: "4x4", transmission: "Automatic", seats: 7,
      driver_available: true, self_drive_allowed: false, intercity_allowed: false,
      price_hour: 15, price_day: 95, price_week: 600, price_month: 2200,
      description: "", deposit_amount: 0, fuel_type: "Diesel", plate_number: "HGA 1234",
    },
  });
});

test("a car with neither a driver nor self-drive is refused, since it could never be booked", () => {
  assert.match(errorOf(parseVehicleInput(formPayload({ driverAvailable: false, selfDriveAllowed: false }), NOW)), /can never be booked/);
  assert.equal(parseVehicleInput(formPayload({ driverAvailable: false, selfDriveAllowed: true }), NOW).ok, true);
});

test("years and seats outside the allowed range are refused instead of silently changed", () => {
  assert.match(errorOf(parseVehicleInput(formPayload({ year: 20200 }), NOW)), /Year must be a whole number from 1980 to 2027/);
  assert.match(errorOf(parseVehicleInput(formPayload({ year: 1975 }), NOW)), /Year must be/);
  assert.equal(parseVehicleInput(formPayload({ year: 2027 }), NOW).ok, true);
  for (const seats of [0, 81, 2.5]) assert.match(errorOf(parseVehicleInput(formPayload({ seats }), NOW)), /Seats must be a whole number from 1 to 80/);
});

test("values that are not numbers are refused instead of being stored as null", () => {
  for (const field of ["year", "seats", "priceDay"]) {
    for (const bad of ["abc", null, Number.NaN, "", true]) {
      assert.equal(parseVehicleInput(formPayload({ [field]: bad }), NOW).ok, false, `${field}=${String(bad)}`);
    }
  }
  assert.match(errorOf(parseVehicleInput(formPayload({ priceHour: "abc" }), NOW)), /Hourly price must be an amount/);
});

test("prices must be non-negative with at most two decimals; the daily price must be above zero", () => {
  assert.match(errorOf(parseVehicleInput(formPayload({ priceDay: 0 }), NOW)), /Daily price must be greater than zero/);
  assert.match(errorOf(parseVehicleInput(formPayload({ priceWeek: -50 }), NOW)), /Weekly price must be an amount/);
  assert.match(errorOf(parseVehicleInput(formPayload({ depositAmount: 12.345 }), NOW)), /Deposit must be an amount/);
  assert.deepEqual([parseVehicleInput(formPayload({ priceDay: "95.50", priceHour: "", priceWeek: null }), NOW).value]
    .map(v => [v.price_day, v.price_hour, v.price_week]), [[95.5, 0, 0]]);
});

test("unknown category, transmission or fuel is reported; blank ones use the defaults", () => {
  assert.match(errorOf(parseVehicleInput(formPayload({ fuelType: "Coal" }), NOW)), /Fuel type must be one of: Petrol, Diesel, Hybrid, Electric/);
  assert.match(errorOf(parseVehicleInput(formPayload({ category: "Tank" }), NOW)), /Category must be one of/);
  const defaults = parseVehicleInput(formPayload({ category: "", transmission: undefined, fuelType: null }), NOW).value;
  assert.deepEqual([defaults.category, defaults.transmission, defaults.fuel_type], ["SUV", "Automatic", "Petrol"]);
});

test("required text, text lengths and a non-object body are reported together", () => {
  const error = errorOf(parseVehicleInput(formPayload({ name: "   ", make: "m".repeat(61), plateNumber: "P".repeat(21) }), NOW));
  assert.match(error, /Listing name is required\./);
  assert.match(error, /Make must be 60 characters or fewer\./);
  assert.match(error, /Number plate must be 20 characters or fewer\./);
  for (const body of [null, [], "vehicle"]) assert.equal(parseVehicleInput(body, NOW).ok, false);
});
