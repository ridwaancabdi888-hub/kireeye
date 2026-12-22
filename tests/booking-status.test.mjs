import assert from "node:assert/strict";
import test from "node:test";

import {
  applyBookingStatusChange,
  cancelCustomerBooking,
  canTransitionBooking,
  vehicleStatusChangeFor,
} from "../lib/booking-status.ts";

/**
 * Minimal in-memory stand-in for the Supabase query builder used by
 * applyBookingStatusChange: select/update with chained eq() filters.
 */
function fakeDb({ bookings = [], vehicles = [], failVehicleUpdate = false } = {}) {
  const tables = {
    bookings: bookings.map(row => ({ ...row })),
    vehicles: vehicles.map(row => ({ ...row })),
  };
  const updates = [];

  function builder(table) {
    const filters = [];
    let patch = null;
    const matches = row => filters.every(([column, value]) => row[column] === value);

    const run = () => {
      if (!patch) return { data: tables[table].filter(matches), error: null };
      if (table === "vehicles" && failVehicleUpdate) return { data: null, error: { message: "vehicle update failed" } };
      const hit = tables[table].filter(matches);
      hit.forEach(row => Object.assign(row, patch));
      updates.push({ table, patch, filters: [...filters], rows: hit.length });
      return { data: hit.map(row => ({ id: row.id })), error: null };
    };

    const query = {
      select() { return query; },
      update(values) { patch = values; return query; },
      eq(column, value) { filters.push([column, value]); return query; },
      async maybeSingle() { return { data: run().data?.[0] ?? null, error: null }; },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
    };
    return query;
  }

  return { tables, updates, from: builder };
}

test("only listed booking transitions are allowed", () => {
  assert.equal(canTransitionBooking("pending", "confirmed"), true);
  assert.equal(canTransitionBooking("confirmed", "in_progress"), true);
  assert.equal(canTransitionBooking("in_progress", "completed"), true);
  assert.equal(canTransitionBooking("pending", "completed"), false);
  assert.equal(canTransitionBooking("completed", "pending"), false);
  assert.equal(canTransitionBooking("cancelled", "confirmed"), false);
  assert.equal(canTransitionBooking("pending", ""), false);
  assert.equal(canTransitionBooking("constructor", "toString"), false);
});

test("vehicle status follows the rental, not every booking change", () => {
  assert.deepEqual(vehicleStatusChangeFor("confirmed", "in_progress"), { status: "rented" });
  assert.deepEqual(vehicleStatusChangeFor("in_progress", "completed"), { status: "available", onlyIf: "rented" });
  assert.deepEqual(vehicleStatusChangeFor("disputed", "completed"), { status: "available", onlyIf: "rented" });
  assert.deepEqual(vehicleStatusChangeFor("disputed", "refunded"), { status: "available", onlyIf: "rented" });
  assert.equal(vehicleStatusChangeFor("pending", "rejected"), null);
  assert.equal(vehicleStatusChangeFor("confirmed", "rejected"), null);
  assert.equal(vehicleStatusChangeFor("awaiting_payment", "rejected"), null);
  assert.equal(vehicleStatusChangeFor("pending", "confirmed"), null);
  assert.equal(vehicleStatusChangeFor("in_progress", "disputed"), null);
});

test("rejecting a future booking keeps a car that is out on another rental marked rented", async () => {
  const db = fakeDb({
    bookings: [
      { id: "current", status: "in_progress", vehicle_id: "car-1" },
      { id: "next", status: "pending", vehicle_id: "car-1" },
    ],
    vehicles: [{ id: "car-1", status: "rented" }],
  });

  const result = await applyBookingStatusChange(db, "next", "rejected");

  assert.deepEqual(result, { ok: true, from: "pending", status: "rejected", vehicleUpdated: false });
  assert.equal(db.tables.bookings[1].status, "rejected");
  assert.equal(db.tables.vehicles[0].status, "rented");
  assert.equal(db.updates.some(update => update.table === "vehicles"), false);
});

test("pickup marks the vehicle rented and completion releases it", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", status: "confirmed", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "available" }],
  });

  assert.equal((await applyBookingStatusChange(db, "b1", "in_progress")).ok, true);
  assert.equal(db.tables.vehicles[0].status, "rented");

  const done = await applyBookingStatusChange(db, "b1", "completed");
  assert.deepEqual(done, { ok: true, from: "in_progress", status: "completed", vehicleUpdated: true });
  assert.equal(db.tables.bookings[0].status, "completed");
  assert.equal(db.tables.vehicles[0].status, "available");
});

test("completing a rental does not lift a suspension set while the car was out", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", status: "in_progress", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "suspended" }],
  });

  const result = await applyBookingStatusChange(db, "b1", "completed");

  assert.equal(result.ok, true);
  assert.equal(db.tables.bookings[0].status, "completed");
  assert.equal(db.tables.vehicles[0].status, "suspended");
  const vehicleUpdate = db.updates.find(update => update.table === "vehicles");
  assert.deepEqual(vehicleUpdate.filters, [["id", "car-1"], ["status", "rented"]]);
});

test("refunding a disputed rental releases the vehicle", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", status: "disputed", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "rented" }],
  });

  const result = await applyBookingStatusChange(db, "b1", "refunded");

  assert.equal(result.ok, true);
  assert.equal(db.tables.vehicles[0].status, "available");
});

test("invalid transitions and unknown bookings change nothing", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", status: "completed", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "available" }],
  });

  assert.deepEqual(await applyBookingStatusChange(db, "b1", "in_progress"), {
    ok: false,
    httpStatus: 409,
    error: "Invalid status transition from completed to in_progress.",
  });
  assert.deepEqual(await applyBookingStatusChange(db, "missing", "confirmed"), {
    ok: false,
    httpStatus: 404,
    error: "Booking not found.",
  });
  const empty = await applyBookingStatusChange(db, "b1", "");
  assert.equal(empty.ok, false);
  assert.equal(empty.httpStatus, 409);
  assert.equal(db.updates.length, 0);
});

test("the booking update is conditional on the status that was read", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", status: "pending", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "available" }],
  });
  // Simulate another staff member rejecting the booking between our read and our write.
  const originalFrom = db.from;
  db.from = table => {
    const query = originalFrom(table);
    if (table !== "bookings") return query;
    const update = query.update;
    query.update = values => {
      db.tables.bookings[0].status = "rejected";
      return update(values);
    };
    return query;
  };

  const result = await applyBookingStatusChange(db, "b1", "confirmed");

  assert.equal(result.ok, false);
  assert.equal(result.httpStatus, 409);
  assert.match(result.error, /changed by someone else/);
  assert.equal(db.tables.bookings[0].status, "rejected");
  assert.deepEqual(db.updates[0].filters, [["id", "b1"], ["status", "pending"]]);
});

test("a failed vehicle sync is reported without undoing the booking change", async t => {
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args));
  const db = fakeDb({
    bookings: [{ id: "b1", status: "confirmed", vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "available" }],
    failVehicleUpdate: true,
  });

  const result = await applyBookingStatusChange(db, "b1", "in_progress");

  assert.deepEqual(result, { ok: true, from: "confirmed", status: "in_progress", vehicleUpdated: false });
  assert.equal(db.tables.bookings[0].status, "in_progress");
  assert.equal(logged.length, 1);
});

// ---------------------------------------------------------- customer cancel

const NOW = Date.parse("2026-12-22T08:00:00Z");
const hoursFromNow = hours => new Date(NOW + hours * 3_600_000).toISOString();

test("a customer can cancel their own booking; 24 h or more before pickup is free", async () => {
  const db = fakeDb({ bookings: [
    { id: "early", customer_id: "c1", status: "confirmed", pickup_at: hoursFromNow(48), vehicle_id: "car-1" },
    { id: "soon", customer_id: "c1", status: "pending", pickup_at: hoursFromNow(3), vehicle_id: "car-2" },
  ] });

  const early = await cancelCustomerBooking(db, "early", "c1", NOW);
  assert.equal(early.ok, true);
  assert.equal(early.cancellationType, "free");
  assert.equal(early.from, "confirmed");
  const soon = await cancelCustomerBooking(db, "soon", "c1", NOW);
  assert.equal(soon.cancellationType, "late");
  assert.deepEqual(db.tables.bookings.map(b => b.status), ["cancelled", "cancelled"]);
});

test("a customer cannot cancel someone else's booking or one that is not cancellable", async () => {
  const db = fakeDb({ bookings: [
    { id: "theirs", customer_id: "c2", status: "pending", pickup_at: hoursFromNow(48) },
    { id: "started", customer_id: "c1", status: "in_progress", pickup_at: hoursFromNow(-2) },
  ] });

  assert.deepEqual(await cancelCustomerBooking(db, "missing", "c1", NOW), { ok: false, httpStatus: 404, error: "Booking not found." });
  assert.deepEqual(await cancelCustomerBooking(db, "theirs", "c1", NOW), { ok: false, httpStatus: 403, error: "Forbidden" });
  assert.deepEqual(await cancelCustomerBooking(db, "started", "c1", NOW),
    { ok: false, httpStatus: 409, error: "This booking can no longer be cancelled online." });
  assert.deepEqual(db.tables.bookings.map(b => b.status), ["pending", "in_progress"]);
  assert.equal(db.updates.length, 0);
});

test("a pickup recorded while the customer cancels is not overwritten with cancelled", async () => {
  const db = fakeDb({
    bookings: [{ id: "b1", customer_id: "c1", status: "confirmed", pickup_at: hoursFromNow(1), vehicle_id: "car-1" }],
    vehicles: [{ id: "car-1", status: "available" }],
  });
  // Staff hand over the car (confirmed -> in_progress, car rented) right
  // after the cancel request has read the booking.
  const racing = {
    ...db,
    from(table) {
      const query = db.from(table);
      if (table !== "bookings") return query;
      const read = query.maybeSingle;
      query.maybeSingle = async () => {
        const result = await read();
        // Like a real response, the row read is a copy, not the live row.
        const snapshot = { ...result, data: result.data && { ...result.data } };
        await applyBookingStatusChange(db, "b1", "in_progress");
        return snapshot;
      };
      return query;
    },
  };

  const result = await cancelCustomerBooking(racing, "b1", "c1", NOW);
  assert.equal(result.ok, false);
  assert.equal(result.httpStatus, 409);
  assert.match(result.error, /changed by the rental company/);
  assert.equal(db.tables.bookings[0].status, "in_progress");
  assert.equal(db.tables.vehicles[0].status, "rented");
});
