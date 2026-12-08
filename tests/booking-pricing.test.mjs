process.env.TZ = "Africa/Mogadishu";

import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateBookingPrice,
  checkVehicleOptions,
  localInputToIso,
  parseBookingRequest,
  quoteBooking,
  resolveCommissionPercent,
} from "../lib/booking-pricing.ts";

const now = Date.parse("2026-12-08T06:00:00Z");
const hour = 3_600_000;
const at = offsetHours => new Date(now + offsetHours * hour).toISOString();

const car = {
  id: "veh-1",
  name: "Toyota Land Cruiser",
  status: "available",
  price_hour: 12,
  price_day: 95,
  price_week: 600,
  price_month: 2200,
  driver_available: true,
  self_drive_allowed: true,
  intercity_allowed: false,
};

function request(overrides = {}) {
  return { vehicleId: "veh-1", pickupAt: at(24), returnAt: at(24 + 72), rentalType: "daily", paymentMethod: "ZAAD", driverRequired: false, ...overrides };
}

function priced(overrides = {}, vehicle = car, commission = 10) {
  const parsed = parseBookingRequest(request(overrides), now);
  assert.equal(parsed.ok, true, parsed.error);
  const result = calculateBookingPrice(parsed.value, vehicle, commission);
  assert.equal(result.ok, true, result.error);
  return result.value;
}

test("parseBookingRequest accepts a valid request and keeps the exact instants", () => {
  const parsed = parseBookingRequest(request({ driverRequired: true }), now);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.vehicleId, "veh-1");
  assert.equal(parsed.value.pickupAt.toISOString(), at(24));
  assert.equal(parsed.value.returnAt.toISOString(), at(96));
  assert.equal(parsed.value.paymentMethod, "ZAAD");
  assert.equal(parsed.value.driverRequired, true);
});

test("parseBookingRequest rejects bad bodies, dates and past pickups", () => {
  for (const body of [null, "x", [], {}, request({ vehicleId: "" }), request({ vehicleId: 42 }), request({ pickupAt: "soon" }), request({ returnAt: at(24) }), request({ returnAt: at(10) })]) {
    const parsed = parseBookingRequest(body, now);
    assert.deepEqual(parsed, { ok: false, error: "Booking dates or vehicle are invalid.", status: 400 }, JSON.stringify(body));
  }
  assert.deepEqual(parseBookingRequest(request({ pickupAt: at(-1) }), now), { ok: false, error: "Pickup time cannot be in the past.", status: 400 });
  // A pickup a couple of minutes ago (time spent filling the form) is still fine.
  assert.equal(parseBookingRequest(request({ pickupAt: new Date(now - 2 * 60_000).toISOString() }), now).ok, true);
});

test("parseBookingRequest falls back to daily/cash and only treats true as a driver request", () => {
  const parsed = parseBookingRequest(request({ rentalType: "yearly", paymentMethod: "Bitcoin", driverRequired: "false" }), now);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.rentalType, "daily");
  assert.equal(parsed.value.paymentMethod, "Cash / Pay on pickup");
  assert.equal(parsed.value.driverRequired, false);
});

test("daily price counts started days and adds driver fee and commission", () => {
  // 73 hours = 4 started days.
  const price = priced({ returnAt: at(24 + 73), driverRequired: true });
  assert.deepEqual(price, {
    durationHours: 73,
    durationDays: 4,
    billingUnit: "day",
    billedUnits: 4,
    unitPrice: 95,
    rentalAmount: 380,
    driverAmount: 60,
    subtotal: 440,
    commissionPercent: 10,
    commissionAmount: 44,
    total: 484,
  });
});

test("hourly, weekly and monthly use their own unit prices", () => {
  const hourly = priced({ rentalType: "hourly", returnAt: at(24 + 5.5) });
  assert.equal(hourly.billingUnit, "hour");
  assert.equal(hourly.billedUnits, 6);
  assert.equal(hourly.rentalAmount, 72);

  const weekly = priced({ rentalType: "weekly", returnAt: at(24 + 24 * 9) });
  assert.equal(weekly.billedUnits, 2);
  assert.equal(weekly.rentalAmount, 1200);

  const monthly = priced({ rentalType: "monthly", returnAt: at(24 + 24 * 10) });
  assert.equal(monthly.billedUnits, 1);
  assert.equal(monthly.rentalAmount, 2200);
});

test("weekly/monthly fall back to 7x/30x the day price and airport/intercity bill per day", () => {
  const noPackages = { ...car, price_week: null, price_month: 0 };
  assert.equal(priced({ rentalType: "weekly" }, noPackages).rentalAmount, 665);
  assert.equal(priced({ rentalType: "monthly" }, noPackages).rentalAmount, 2850);
  assert.equal(priced({ rentalType: "airport", returnAt: at(26) }).rentalAmount, 95);
  // Numeric columns may arrive as strings.
  assert.equal(priced({}, { ...car, price_day: "95.50" }).rentalAmount, 286.5);
});

test("missing or broken prices are reported instead of producing a $0 or NaN booking", () => {
  const parsed = parseBookingRequest(request({ rentalType: "hourly" }), now);
  assert.deepEqual(calculateBookingPrice(parsed.value, { ...car, price_hour: null }, 10), { ok: false, error: "Vehicle pricing is incomplete.", status: 400 });
  const daily = parseBookingRequest(request(), now);
  assert.equal(calculateBookingPrice(daily.value, { ...car, price_day: "n/a" }, 10).ok, false);
});

test("amounts are rounded to cents", () => {
  const price = priced({ rentalType: "hourly", returnAt: at(25) }, { ...car, price_hour: 9.99 }, 8.5);
  assert.equal(price.subtotal, 9.99);
  assert.equal(price.commissionAmount, 0.85);
  assert.equal(price.total, 10.84);
});

test("resolveCommissionPercent prefers the company, then site settings, then 8%", () => {
  assert.equal(resolveCommissionPercent(12), 12);
  assert.equal(resolveCommissionPercent("12.5", 5), 12.5);
  assert.equal(resolveCommissionPercent(0, 5), 5);
  assert.equal(resolveCommissionPercent(null, undefined), 8);
  assert.equal(resolveCommissionPercent(undefined, "abc"), 8);
});

test("checkVehicleOptions enforces availability, driver, self-drive and intercity rules", () => {
  assert.equal(checkVehicleOptions(car, { rentalType: "daily", driverRequired: false }), null);
  assert.deepEqual(checkVehicleOptions({ ...car, status: "rented" }, { rentalType: "daily", driverRequired: false }), { ok: false, error: "Vehicle is not available.", status: 409 });
  assert.equal(checkVehicleOptions({ ...car, driver_available: false }, { rentalType: "daily", driverRequired: true }).error, "Driver is not available for this vehicle.");
  assert.equal(checkVehicleOptions({ ...car, self_drive_allowed: false }, { rentalType: "daily", driverRequired: false }).error, "Self-drive is not allowed for this vehicle.");
  assert.equal(checkVehicleOptions(car, { rentalType: "intercity", driverRequired: false }).error, "Intercity travel is not allowed for this vehicle.");
});

function fakeAdmin({ vehicle = car, company = { commission_percent: 12 }, setting = null } = {}) {
  const reads = [];
  return {
    reads,
    from(table) {
      const filters = [];
      const query = {
        select() { return query; },
        eq(column, value) { filters.push([column, value]); return query; },
        async single() {
          reads.push({ table, filters });
          const hit = vehicle && filters.every(([column, value]) => vehicle[column] === value);
          return hit ? { data: { ...vehicle, companies: company }, error: null } : { data: null, error: { message: "not found" } };
        },
        async maybeSingle() {
          reads.push({ table, filters });
          return { data: setting, error: null };
        },
      };
      return query;
    },
  };
}

test("quoteBooking prices with the company commission without reading site settings", async () => {
  const admin = fakeAdmin();
  const parsed = parseBookingRequest(request(), now);
  const result = await quoteBooking(admin, parsed.value);
  assert.equal(result.ok, true);
  assert.equal(result.value.price.commissionPercent, 12);
  assert.equal(result.value.price.total, 319.2);
  assert.deepEqual(admin.reads.map(read => read.table), ["vehicles"]);
});

test("quoteBooking falls back to the site commission setting", async () => {
  const admin = fakeAdmin({ company: { commission_percent: 0 }, setting: { value: { default_percent: 6 } } });
  const result = await quoteBooking(admin, parseBookingRequest(request(), now).value);
  assert.equal(result.value.price.commissionPercent, 6);
  assert.deepEqual(admin.reads.map(read => read.table), ["vehicles", "site_settings"]);

  const noSetting = await quoteBooking(fakeAdmin({ company: null }), parseBookingRequest(request(), now).value);
  assert.equal(noSetting.value.price.commissionPercent, 8);
});

test("quoteBooking reports unknown, unavailable and unpriced vehicles", async () => {
  assert.deepEqual(await quoteBooking(fakeAdmin(), parseBookingRequest(request({ vehicleId: "nope" }), now).value), { ok: false, error: "Vehicle was not found.", status: 404 });
  assert.equal((await quoteBooking(fakeAdmin({ vehicle: { ...car, status: "maintenance" } }), parseBookingRequest(request(), now).value)).status, 409);
  assert.equal((await quoteBooking(fakeAdmin({ vehicle: { ...car, price_hour: null } }), parseBookingRequest(request({ rentalType: "hourly" }), now).value)).error, "Vehicle pricing is incomplete.");
});

test("localInputToIso reads datetime-local values in the browser time zone", () => {
  // 09:30 in Hargeisa/Mogadishu (UTC+3) is 06:30 UTC, not 09:30 UTC.
  assert.equal(localInputToIso("2026-12-10T09:30"), "2026-12-10T06:30:00.000Z");
  assert.equal(localInputToIso("2026-12-10T09:30:15"), "2026-12-10T06:30:15.000Z");
  for (const value of ["", "2026-12-10", "tomorrow", "2026-12-10T09:30Z", "2026-13-40T09:30"]) {
    assert.equal(localInputToIso(value), "", value);
  }
});
