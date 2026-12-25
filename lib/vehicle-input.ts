/**
 * Validates a new vehicle listing (POST /api/company/vehicles).
 *
 * The route used to coerce instead of validate: Number("abc") is NaN, so a
 * year, seat count or price that was not a number was stored as null (or
 * failed as a 500); a year such as 20200 was silently changed to next year;
 * negative prices became 0; and a car could be listed with neither a driver
 * nor self-drive, which checkVehicleOptions() then refuses for every
 * booking. Every problem is now reported instead.
 */

export const vehicleCategories = ["4x4", "SUV", "Sedan", "Hatchback", "Minivan", "Minibus", "Bus", "Pickup", "Luxury", "Cargo", "Construction"] as const;
export const vehicleTransmissions = ["Automatic", "Manual"] as const;
export const vehicleFuelTypes = ["Petrol", "Diesel", "Hybrid", "Electric"] as const;

export const oldestVehicleYear = 1980;
export const maxSeats = 80;
/** Generous upper bound for one price, far inside numeric(12,2). */
export const maxPrice = 1_000_000;

export type VehicleInput = {
  name: string;
  make: string;
  model: string;
  year: number;
  category: string;
  transmission: string;
  seats: number;
  driver_available: boolean;
  self_drive_allowed: boolean;
  intercity_allowed: boolean;
  price_hour: number;
  price_day: number;
  price_week: number;
  price_month: number;
  description: string;
  deposit_amount: number;
  fuel_type: string;
  plate_number: string;
};

export type VehicleInputResult = { ok: true; value: VehicleInput } | { ok: false; error: string };

const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

function text(value: unknown, label: string, max: number, errors: string[], { required = false } = {}): string {
  if (isBlank(value)) {
    if (required) errors.push(`${label} is required.`);
    return "";
  }
  if (typeof value !== "string") { errors.push(`${label} must be text.`); return ""; }
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length > max) errors.push(`${label} must be ${max} characters or fewer.`);
  return trimmed;
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value.trim());
  return Number.NaN;
}

function wholeNumber(value: unknown, label: string, min: number, max: number, errors: string[]): number {
  const number = toNumber(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    errors.push(`${label} must be a whole number from ${min} to ${max}.`);
    return 0;
  }
  return number;
}

/** Blank optional prices are 0 ("not offered"); a required price must be above 0. */
function price(value: unknown, label: string, errors: string[], { required = false } = {}): number {
  if (!required && (isBlank(value) || value === 0)) return 0;
  const amount = toNumber(value);
  const cents = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || amount > maxPrice || Math.abs(amount * 100 - cents) > 1e-6) {
    errors.push(`${label} must be an amount from 0 to ${maxPrice.toLocaleString("en-US")} with at most 2 decimals.`);
    return 0;
  }
  if (required && amount <= 0) { errors.push(`${label} must be greater than zero.`); return 0; }
  return cents / 100;
}

function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T, label: string, errors: string[]): T {
  if (isBlank(value)) return fallback;
  if ((allowed as readonly string[]).includes(String(value))) return String(value) as T;
  errors.push(`${label} must be one of: ${allowed.join(", ")}.`);
  return fallback;
}

export function parseVehicleInput(body: unknown, now = new Date()): VehicleInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "Send the vehicle details as a JSON object." };
  const input = body as Record<string, unknown>;
  const errors: string[] = [];

  const value: VehicleInput = {
    name: text(input.name, "Listing name", 120, errors, { required: true }),
    make: text(input.make, "Make", 60, errors, { required: true }),
    model: text(input.model, "Model", 60, errors, { required: true }),
    year: wholeNumber(input.year, "Year", oldestVehicleYear, now.getFullYear() + 1, errors),
    category: choice(input.category, vehicleCategories, "SUV", "Category", errors),
    transmission: choice(input.transmission, vehicleTransmissions, "Automatic", "Transmission", errors),
    seats: wholeNumber(input.seats, "Seats", 1, maxSeats, errors),
    driver_available: input.driverAvailable === true,
    self_drive_allowed: input.selfDriveAllowed === true,
    intercity_allowed: input.intercityAllowed === true,
    price_hour: price(input.priceHour, "Hourly price", errors),
    price_day: price(input.priceDay, "Daily price", errors, { required: true }),
    price_week: price(input.priceWeek, "Weekly price", errors),
    price_month: price(input.priceMonth, "Monthly price", errors),
    description: text(input.description, "Description", 2000, errors),
    deposit_amount: price(input.depositAmount, "Deposit", errors),
    fuel_type: choice(input.fuelType, vehicleFuelTypes, "Petrol", "Fuel type", errors),
    plate_number: text(input.plateNumber, "Number plate", 20, errors),
  };
  if (!value.driver_available && !value.self_drive_allowed) {
    errors.push("Offer the vehicle with a driver, as self-drive, or both; otherwise it can never be booked.");
  }

  return errors.length ? { ok: false, error: errors.join(" ") } : { ok: true, value };
}
