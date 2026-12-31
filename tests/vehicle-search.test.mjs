import assert from "node:assert/strict";
import test from "node:test";

import { fetchAvailableVehicles, fetchVehicleById, vehicleBatchSize } from "../lib/marketplace-data.ts";
import { parseVehicleSearch, searchVehicles, vehicleSearchHref, vehiclesPerPage } from "../lib/vehicle-search.ts";

const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const vehicle = (number, overrides = {}) => ({
  id: uuid(number), name: `Car ${number}`, category: "SUV", price_day: 50, rating: 0,
  locations: { name: "Hargeysa", city: "Hargeysa" }, vehicle_images: [], ...overrides,
});
const fleet = count => Array.from({ length: count }, (_, index) => vehicle(index + 1));
const names = result => result.vehicles.map(item => item.name);

/** Minimal stand-in for the Supabase query builder. */
function fakeClient(rows, { failFrom = Infinity } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, filters: {}, orders: [] };
      calls.push(call);
      const builder = {
        select: () => builder,
        eq: (column, value) => { call.filters[column] = value; return builder; },
        order: column => { call.orders.push(column); return builder; },
        range: async (from, to) => {
          call.range = [from, to];
          return from >= failFrom ? { data: null, error: { message: "down" } } : { data: rows.slice(from, to + 1), error: null };
        },
        maybeSingle: async () => ({ data: rows.find(row => row.id === call.filters.id) ?? null, error: null }),
      };
      return builder;
    },
  };
}

test("every available vehicle is loaded, not only the first batch", async () => {
  const count = vehicleBatchSize * 2 + 5;
  const client = fakeClient(fleet(count));
  assert.equal((await fetchAvailableVehicles(client)).length, count);
  assert.deepEqual(client.calls.map(call => call.range[0]), [0, vehicleBatchSize, vehicleBatchSize * 2]);
  for (const call of client.calls) {
    assert.equal(call.filters.status, "available");
    assert.equal(call.orders.at(-1), "id", "batches need a unique tie-break");
  }
});

test("a fleet that exactly fills a batch ends cleanly, and a failed batch keeps what was loaded", async () => {
  assert.equal((await fetchAvailableVehicles(fakeClient(fleet(vehicleBatchSize)))).length, vehicleBatchSize);
  assert.equal((await fetchAvailableVehicles(fakeClient(fleet(vehicleBatchSize + 5), { failFrom: vehicleBatchSize }))).length, vehicleBatchSize);
  assert.deepEqual(await fetchAvailableVehicles(fakeClient(fleet(5), { failFrom: 0 })), []);
});

test("a vehicle is looked up directly by id and only while it is available", async () => {
  const client = fakeClient(fleet(300));
  assert.equal((await fetchVehicleById(client, uuid(300)))?.name, "Car 300");
  assert.deepEqual(client.calls[0].filters, { status: "available", id: uuid(300) });
  assert.equal(await fetchVehicleById(client, uuid(999)), null);
});

test("an id that is not a UUID is not found without asking the database", async () => {
  const client = fakeClient(fleet(1));
  assert.equal(await fetchVehicleById(client, "toyota-land-cruiser"), null);
  assert.equal(client.calls.length, 0);
});

test("unknown or malformed query values fall back to the defaults", () => {
  const defaults = { location: "", category: "", maxPrice: 0, sort: "recommended", page: 1 };
  assert.deepEqual(parseVehicleSearch({}), defaults);
  assert.deepEqual(parseVehicleSearch({ location: "Paris", category: ["SUV"], maxPrice: "-5", sort: "x", page: "1.5" }), defaults);
  for (const page of ["0", "-2", "abc", "Infinity"]) assert.equal(parseVehicleSearch({ page }).page, 1);
  assert.equal(parseVehicleSearch({ maxPrice: "99999" }).maxPrice, 10000);
});

test("filters and the total cover vehicles beyond the first page", () => {
  const cars = [...fleet(60), vehicle(61, { category: "Luxury", locations: { name: "Muqdisho Airport", city: "Muqdisho" } })];
  const result = searchVehicles(cars, parseVehicleSearch({ category: "Luxury", location: "Muqdisho" }));
  assert.deepEqual([result.total, names(result)], [1, ["Car 61"]]);
  assert.equal(searchVehicles(cars, parseVehicleSearch({})).total, 61);
});

test("recommended keeps the featured and most-booked order instead of sorting by rating", () => {
  const cars = [vehicle(1, { rating: 3 }), vehicle(2, { rating: 5 }), vehicle(3, { rating: 4 })];
  assert.deepEqual(names(searchVehicles(cars, parseVehicleSearch({}))), ["Car 1", "Car 2", "Car 3"]);
  assert.deepEqual(names(searchVehicles(cars, parseVehicleSearch({ sort: "rating" }))), ["Car 2", "Car 3", "Car 1"]);
});

test("a vehicle without a daily price never counts as the cheapest", () => {
  const cars = [vehicle(1, { price_day: null }), vehicle(2, { price_day: 90 }), vehicle(3, { price_day: 40 }), vehicle(4, { price_day: 0 })];
  assert.deepEqual(names(searchVehicles(cars, parseVehicleSearch({ maxPrice: "50" }))), ["Car 3"]);
  assert.deepEqual(names(searchVehicles(cars, parseVehicleSearch({ sort: "price-low" }))), ["Car 3", "Car 2", "Car 1", "Car 4"]);
  assert.deepEqual(names(searchVehicles(cars, parseVehicleSearch({ sort: "price-high" }))), ["Car 2", "Car 3", "Car 1", "Car 4"]);
});

test("pages split the results without gaps and a page past the end shows the last one", () => {
  const cars = fleet(vehiclesPerPage * 2 + 3);
  const pages = ["1", "2", "3"].map(page => searchVehicles(cars, parseVehicleSearch({ page })));
  assert.deepEqual(pages.flatMap(names), cars.map(item => item.name));
  assert.deepEqual(pages.map(item => item.pageCount), [3, 3, 3]);
  assert.equal(searchVehicles(cars, parseVehicleSearch({ page: "99" })).page, 3);
  assert.deepEqual(searchVehicles([], parseVehicleSearch({ page: "4" })), { total: 0, page: 1, pageCount: 1, vehicles: [] });
});

test("page links keep the active filters", () => {
  const search = parseVehicleSearch({ location: "Hargeysa Airport", category: "4x4", maxPrice: "100", sort: "price-low", page: "2" });
  assert.equal(vehicleSearchHref(search, 3), "/vehicles?location=Hargeysa+Airport&category=4x4&maxPrice=100&sort=price-low&page=3");
  assert.equal(vehicleSearchHref(parseVehicleSearch({}), 1), "/vehicles");
});
