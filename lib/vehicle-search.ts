import type { MarketplaceVehicle } from "@/lib/marketplace-data";

/** Filter, sort and paging rules for the public /vehicles page. */

export const vehicleLocations = ["Hargeysa", "Muqdisho", "Hargeysa Airport", "Muqdisho Airport"] as const;
export const vehicleCategories = ["4x4", "SUV", "Sedan", "Minivan", "Pickup", "Luxury"] as const;
export const vehicleSortOptions = ["recommended", "price-low", "price-high", "rating"] as const;
export const vehiclesPerPage = 24;

export type VehicleSort = (typeof vehicleSortOptions)[number];
export type VehicleSearch = { location: string; category: string; maxPrice: number; sort: VehicleSort; page: number };

type QueryValue = string | string[] | undefined;

function readOption<T extends string>(value: QueryValue, allowed: readonly T[]): T | "" {
  return allowed.find(option => option === value) ?? "";
}

export function parseVehicleSearch(query: Record<string, QueryValue>): VehicleSearch {
  const price = typeof query.maxPrice === "string" ? Number(query.maxPrice) : 0;
  const page = typeof query.page === "string" ? Number(query.page) : 1;
  return {
    location: readOption(query.location, vehicleLocations),
    category: readOption(query.category, vehicleCategories),
    maxPrice: Number.isFinite(price) && price > 0 ? Math.min(price, 10000) : 0,
    sort: readOption(query.sort, vehicleSortOptions) || "recommended",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** The daily price, or null when the listing has none ("ask for the price"). */
function dailyPrice(vehicle: MarketplaceVehicle): number | null {
  const price = Number(vehicle.price_day || 0);
  return price > 0 ? price : null;
}

/** Orders by price with unpriced listings last in both directions. */
function comparePrice(a: MarketplaceVehicle, b: MarketplaceVehicle, direction: 1 | -1): number {
  const priceA = dailyPrice(a);
  const priceB = dailyPrice(b);
  if (priceA === null || priceB === null) return Number(priceA === null) - Number(priceB === null);
  return (priceA - priceB) * direction;
}

/** Expects vehicles in recommended order, which ties and "recommended" keep. */
export function searchVehicles(vehicles: MarketplaceVehicle[], search: VehicleSearch) {
  const location = search.location.toLowerCase();
  const category = search.category.toLowerCase();
  const matches = vehicles.filter(vehicle => {
    if (location && !`${vehicle.locations?.name || ""} ${vehicle.locations?.city || ""}`.toLowerCase().includes(location)) return false;
    if (category && (vehicle.category || "").toLowerCase() !== category) return false;
    if (search.maxPrice > 0) {
      const price = dailyPrice(vehicle);
      if (price === null || price > search.maxPrice) return false;
    }
    return true;
  });

  if (search.sort === "price-low") matches.sort((a, b) => comparePrice(a, b, 1));
  if (search.sort === "price-high") matches.sort((a, b) => comparePrice(a, b, -1));
  if (search.sort === "rating") matches.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));

  const pageCount = Math.max(1, Math.ceil(matches.length / vehiclesPerPage));
  const page = Math.min(search.page, pageCount);
  return { total: matches.length, page, pageCount, vehicles: matches.slice((page - 1) * vehiclesPerPage, page * vehiclesPerPage) };
}

/** Link to another results page that keeps the active filters. */
export function vehicleSearchHref(search: VehicleSearch, page: number): string {
  const params = new URLSearchParams();
  if (search.location) params.set("location", search.location);
  if (search.category) params.set("category", search.category);
  if (search.maxPrice) params.set("maxPrice", String(search.maxPrice));
  if (search.sort !== "recommended") params.set("sort", search.sort);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/vehicles?${query}` : "/vehicles";
}
