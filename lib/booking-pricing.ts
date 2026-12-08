import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Booking request parsing and pricing shared by POST /api/bookings (which
 * charges the customer) and POST /api/bookings/quote (which shows the same
 * price on the checkout page before the booking is made), so the price a
 * customer sees is always the price they are charged.
 */

export const rentalTypes = ["daily", "hourly", "weekly", "monthly", "intercity", "airport"] as const;
export const paymentMethods = ["ZAAD", "E-Dahab", "EVC Plus", "Sahal", "Cash / Pay on pickup"] as const;
export const cashPaymentMethod = "Cash / Pay on pickup";

export type RentalType = (typeof rentalTypes)[number];
export type PaymentMethod = (typeof paymentMethods)[number];

/** Flat driver fee per started rental day, in USD. */
export const driverFeePerDay = 15;
/** Platform fee used when neither the company nor site settings define one. */
export const fallbackCommissionPercent = 8;
/** A pickup a few minutes in the past is still accepted (form fill time, clock drift). */
export const pickupGraceMs = 5 * 60 * 1000;

const hourMs = 3_600_000;

export type Failure = { ok: false; error: string; status: number };
export type Result<T> = { ok: true; value: T } | Failure;

export type BookingRequest = {
  vehicleId: string;
  pickupAt: Date;
  returnAt: Date;
  rentalType: RentalType;
  paymentMethod: PaymentMethod;
  driverRequired: boolean;
};

function fail(error: string, status = 400): Failure {
  return { ok: false, error, status };
}

function isRentalType(value: string): value is RentalType {
  return (rentalTypes as readonly string[]).includes(value);
}

function isPaymentMethod(value: string): value is PaymentMethod {
  return (paymentMethods as readonly string[]).includes(value);
}

/**
 * Validates a booking/quote request body. Pickup and return must be real
 * timestamps (the checkout page sends ISO strings with a time zone), return
 * must be after pickup and pickup cannot be in the past. Unknown rental types
 * and payment methods fall back to daily / cash, as before.
 */
export function parseBookingRequest(body: unknown, now = Date.now()): Result<BookingRequest> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return fail("Booking dates or vehicle are invalid.");
  }
  const input = body as Record<string, unknown>;
  const vehicleId = typeof input.vehicleId === "string" ? input.vehicleId.trim() : "";
  const pickupAt = new Date(typeof input.pickupAt === "string" ? input.pickupAt : "");
  const returnAt = new Date(typeof input.returnAt === "string" ? input.returnAt : "");
  const rentalType = String(input.rentalType ?? "");
  const paymentMethod = String(input.paymentMethod ?? "");

  if (!vehicleId || Number.isNaN(pickupAt.getTime()) || Number.isNaN(returnAt.getTime()) || returnAt <= pickupAt) {
    return fail("Booking dates or vehicle are invalid.");
  }
  if (pickupAt.getTime() < now - pickupGraceMs) return fail("Pickup time cannot be in the past.");

  return {
    ok: true,
    value: {
      vehicleId,
      pickupAt,
      returnAt,
      rentalType: isRentalType(rentalType) ? rentalType : "daily",
      paymentMethod: isPaymentMethod(paymentMethod) ? paymentMethod : cashPaymentMethod,
      driverRequired: input.driverRequired === true,
    },
  };
}

type Price = number | string | null | undefined;

export type BookingVehicle = {
  id?: string;
  name?: string | null;
  status?: string | null;
  company_id?: string | null;
  price_hour?: Price;
  price_day?: Price;
  price_week?: Price;
  price_month?: Price;
  driver_available?: boolean | null;
  self_drive_allowed?: boolean | null;
  intercity_allowed?: boolean | null;
};

/** Checks that the vehicle can be booked with the requested options. */
export function checkVehicleOptions(
  vehicle: BookingVehicle,
  options: { rentalType: RentalType; driverRequired: boolean },
): Failure | null {
  if (vehicle.status !== "available") return fail("Vehicle is not available.", 409);
  if (options.driverRequired && !vehicle.driver_available) return fail("Driver is not available for this vehicle.");
  if (!options.driverRequired && !vehicle.self_drive_allowed) return fail("Self-drive is not allowed for this vehicle.");
  if (options.rentalType === "intercity" && !vehicle.intercity_allowed) return fail("Intercity travel is not allowed for this vehicle.");
  return null;
}

export type BookingPrice = {
  /** Started hours between pickup and return (minimum 1). */
  durationHours: number;
  /** Started days between pickup and return (minimum 1). */
  durationDays: number;
  billingUnit: "hour" | "day" | "week" | "month";
  /** Number of billing units charged. */
  billedUnits: number;
  unitPrice: number;
  rentalAmount: number;
  driverAmount: number;
  subtotal: number;
  commissionPercent: number;
  commissionAmount: number;
  total: number;
};

function money(value: number) {
  return Number(value.toFixed(2));
}

/** Company commission wins; 0 or missing falls back to the site setting, then 8%. */
export function resolveCommissionPercent(companyPercent: unknown, siteDefaultPercent?: unknown): number {
  return Number(companyPercent || 0) || Number(siteDefaultPercent || fallbackCommissionPercent) || fallbackCommissionPercent;
}

/**
 * Prices a booking. Rental is charged per started hour (hourly), week
 * (weekly, week price or 7 x day price), month (monthly, month price or
 * 30 x day price) or day (every other type); a driver costs a flat fee per
 * started day; the platform commission is added on top of the subtotal.
 */
export function calculateBookingPrice(
  request: Pick<BookingRequest, "pickupAt" | "returnAt" | "rentalType" | "driverRequired">,
  vehicle: BookingVehicle,
  commissionPercent: number,
): Result<BookingPrice> {
  const durationHours = Math.max(1, Math.ceil((request.returnAt.getTime() - request.pickupAt.getTime()) / hourMs));
  const durationDays = Math.max(1, Math.ceil(durationHours / 24));
  const dayPrice = Number(vehicle.price_day || 0);

  let billingUnit: BookingPrice["billingUnit"];
  let billedUnits: number;
  let unitPrice: number;
  if (request.rentalType === "hourly") {
    billingUnit = "hour";
    billedUnits = durationHours;
    unitPrice = Number(vehicle.price_hour || 0);
  } else if (request.rentalType === "weekly") {
    billingUnit = "week";
    billedUnits = Math.max(1, Math.ceil(durationDays / 7));
    unitPrice = Number(vehicle.price_week || dayPrice * 7 || 0);
  } else if (request.rentalType === "monthly") {
    billingUnit = "month";
    billedUnits = Math.max(1, Math.ceil(durationDays / 30));
    unitPrice = Number(vehicle.price_month || dayPrice * 30 || 0);
  } else {
    billingUnit = "day";
    billedUnits = durationDays;
    unitPrice = dayPrice;
  }

  const rentalAmount = billedUnits * unitPrice;
  if (!Number.isFinite(rentalAmount) || rentalAmount <= 0) return fail("Vehicle pricing is incomplete.");

  const driverAmount = request.driverRequired ? durationDays * driverFeePerDay : 0;
  const subtotal = money(rentalAmount + driverAmount);
  const commissionAmount = money(subtotal * commissionPercent / 100);

  return {
    ok: true,
    value: {
      durationHours,
      durationDays,
      billingUnit,
      billedUnits,
      unitPrice,
      rentalAmount: money(rentalAmount),
      driverAmount,
      subtotal,
      commissionPercent,
      commissionAmount,
      total: money(subtotal + commissionAmount),
    },
  };
}

const vehicleColumns =
  "id,name,status,company_id,price_hour,price_day,price_week,price_month,driver_available,self_drive_allowed,intercity_allowed,companies(commission_percent)";

/**
 * Loads the vehicle (with its company's commission) and prices the request.
 * Used by both the booking and the quote endpoints with the service-role client.
 */
export async function quoteBooking(
  admin: Pick<SupabaseClient, "from">,
  request: BookingRequest,
): Promise<Result<{ vehicle: BookingVehicle; price: BookingPrice }>> {
  const { data, error } = await admin.from("vehicles").select(vehicleColumns).eq("id", request.vehicleId).single();
  if (error || !data) return fail("Vehicle was not found.", 404);
  const vehicle = data as unknown as BookingVehicle & { companies?: { commission_percent?: unknown } | null };

  const optionError = checkVehicleOptions(vehicle, request);
  if (optionError) return optionError;

  const companyPercent = Number(vehicle.companies?.commission_percent || 0);
  let siteDefaultPercent: unknown;
  if (!companyPercent) {
    const { data: setting } = await admin.from("site_settings").select("value").eq("key", "commission").maybeSingle();
    siteDefaultPercent = (setting as { value?: { default_percent?: unknown } | null } | null)?.value?.default_percent;
  }

  const price = calculateBookingPrice(request, vehicle, resolveCommissionPercent(companyPercent, siteDefaultPercent));
  if (!price.ok) return price;
  return { ok: true, value: { vehicle, price: price.value } };
}

/**
 * Converts a `<input type="datetime-local">` value ("2026-12-10T09:30"), which
 * has no time zone, to an ISO timestamp in the browser's own time zone.
 * Sending the raw value made the server read it as UTC, so bookings were
 * stored hours off for customers in East Africa (UTC+3).
 */
export function localInputToIso(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}
