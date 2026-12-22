import type { SupabaseClient } from "@supabase/supabase-js";

/** Status changes a company (or platform admin) may make to a booking. */
export const bookingTransitions: Readonly<Record<string, readonly string[]>> = {
  pending: ["confirmed", "rejected"],
  awaiting_payment: ["rejected"],
  confirmed: ["in_progress", "rejected"],
  in_progress: ["completed", "disputed"],
  disputed: ["completed", "refunded"],
};

export function canTransitionBooking(from: string, to: string): boolean {
  return Object.prototype.hasOwnProperty.call(bookingTransitions, from) && bookingTransitions[from].includes(to);
}

/** Booking statuses in which the customer physically has the vehicle. */
const rentalActiveStatuses = new Set(["in_progress", "disputed"]);
const rentalEndStatuses = new Set(["completed", "refunded"]);

export type VehicleStatusChange = {
  /** New vehicle status. */
  status: "rented" | "available";
  /** Only apply when the vehicle currently has this status. */
  onlyIf?: "rented";
};

/**
 * What a booking transition means for the vehicle's own status.
 *
 * - Pickup (in_progress) marks the vehicle rented.
 * - Completing or refunding a rental that had started releases the vehicle,
 *   but only while it is still "rented", so an admin suspension or
 *   maintenance set during the rental is not overwritten.
 * - Rejecting a booking that never started leaves the vehicle alone: the
 *   car may be out on another customer's rental at that moment.
 */
export function vehicleStatusChangeFor(from: string, to: string): VehicleStatusChange | null {
  if (to === "in_progress") return { status: "rented" };
  if (rentalEndStatuses.has(to) && rentalActiveStatuses.has(from)) return { status: "available", onlyIf: "rented" };
  return null;
}

export type BookingStatusResult =
  | { ok: true; from: string; status: string; vehicleUpdated: boolean }
  | { ok: false; httpStatus: 404 | 409; error: string };

/**
 * Moves a booking to `nextStatus` and keeps the vehicle status in sync.
 * The booking update is conditional on the status that was read, so two
 * staff members acting on the same booking cannot both apply a transition.
 */
export async function applyBookingStatusChange(
  admin: SupabaseClient,
  bookingId: string,
  nextStatus: string,
): Promise<BookingStatusResult> {
  const { data: booking, error: readError } = await admin
    .from("bookings")
    .select("id,status,vehicle_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (readError) throw readError;
  if (!booking) return { ok: false, httpStatus: 404, error: "Booking not found." };

  const from = String(booking.status);
  if (!canTransitionBooking(from, nextStatus)) {
    return { ok: false, httpStatus: 409, error: `Invalid status transition from ${from} to ${nextStatus || "(none)"}.` };
  }

  const { data: updated, error: updateError } = await admin
    .from("bookings")
    .update({ status: nextStatus })
    .eq("id", bookingId)
    .eq("status", from)
    .select("id");
  if (updateError) throw updateError;
  if (!updated || updated.length === 0) {
    return { ok: false, httpStatus: 409, error: "This booking was changed by someone else. Refresh and try again." };
  }

  let vehicleUpdated = false;
  const change = vehicleStatusChangeFor(from, nextStatus);
  if (change && booking.vehicle_id) {
    let query = admin.from("vehicles").update({ status: change.status }).eq("id", booking.vehicle_id);
    if (change.onlyIf) query = query.eq("status", change.onlyIf);
    const { error: vehicleError } = await query;
    if (vehicleError) console.error("Vehicle status could not be synced with booking", { bookingId, message: vehicleError.message });
    else vehicleUpdated = true;
  }

  return { ok: true, from, status: nextStatus, vehicleUpdated };
}

/** Booking statuses a customer may still cancel online (before pickup). */
export const customerCancellableStatuses: readonly string[] = ["pending", "awaiting_payment", "confirmed"];

/** Cancelling at least this long before pickup is free; later is a "late" cancellation. */
export const freeCancellationHours = 24;

export type CustomerCancelResult =
  | { ok: true; from: string; cancellationType: "free" | "late"; hoursUntilPickup: number }
  | { ok: false; httpStatus: 403 | 404 | 409; error: string };

/**
 * Cancels a customer's own booking. Like applyBookingStatusChange, the update
 * is conditional on the status that was read: if staff mark the car as picked
 * up (in_progress, vehicle "rented") between the read and the write, the
 * cancel is refused instead of overwriting the rental, which would leave the
 * car marked rented with no booking that can ever release it.
 */
export async function cancelCustomerBooking(
  admin: SupabaseClient,
  bookingId: string,
  customerId: string,
  now = Date.now(),
): Promise<CustomerCancelResult> {
  const { data: booking, error: readError } = await admin
    .from("bookings")
    .select("id,customer_id,status,pickup_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (readError) throw readError;
  if (!booking) return { ok: false, httpStatus: 404, error: "Booking not found." };
  if (booking.customer_id !== customerId) return { ok: false, httpStatus: 403, error: "Forbidden" };

  const from = String(booking.status);
  if (!customerCancellableStatuses.includes(from)) {
    return { ok: false, httpStatus: 409, error: "This booking can no longer be cancelled online." };
  }

  const { data: updated, error: updateError } = await admin
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", bookingId)
    .eq("customer_id", customerId)
    .eq("status", from)
    .select("id");
  if (updateError) throw updateError;
  if (!updated || updated.length === 0) {
    return { ok: false, httpStatus: 409, error: "This booking was changed by the rental company. Refresh and try again." };
  }

  const hoursUntilPickup = (new Date(String(booking.pickup_at)).getTime() - now) / 3_600_000;
  const cancellationType = hoursUntilPickup >= freeCancellationHours ? "free" : "late";
  return { ok: true, from, cancellationType, hoursUntilPickup };
}
