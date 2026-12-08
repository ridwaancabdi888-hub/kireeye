import { NextResponse } from "next/server";
import { cashPaymentMethod, parseBookingRequest, quoteBooking } from "@/lib/booking-pricing";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase-server";

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    if (!supabase || !admin) return NextResponse.json({ error: "Supabase configuration is missing." }, { status: 503 });

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const limited = await enforceRateLimit(supabase, "booking:create", "Too many booking attempts. Please wait and try again.");
    if (limited) return limited;

    const body = await request.json().catch(() => null);
    const parsed = parseBookingRequest(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    const { vehicleId, pickupAt, returnAt, rentalType, paymentMethod, driverRequired } = parsed.value;

    const quote = await quoteBooking(admin, parsed.value);
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: quote.status });
    const { subtotal, commissionAmount, total } = quote.value.price;
    const status = paymentMethod === cashPaymentMethod ? "pending" : "awaiting_payment";

    const { data: booking, error: bookingError } = await admin.from("bookings").insert({
      customer_id: user.id,
      vehicle_id: vehicleId,
      pickup_at: pickupAt.toISOString(),
      return_at: returnAt.toISOString(),
      rental_type: rentalType,
      driver_required: driverRequired,
      subtotal,
      commission_amount: commissionAmount,
      total,
      status,
    }).select("id,status,total").single();
    if (bookingError) throw bookingError;

    if (paymentMethod === cashPaymentMethod) {
      const { error: paymentError } = await admin.from("payments").insert({ booking_id: booking.id, method: paymentMethod, amount: total, status: "pending" });
      if (paymentError) throw paymentError;
    }

    await admin.from("audit_logs").insert({ actor_id: user.id, action: "booking.created", entity_type: "booking", entity_id: booking.id, metadata: { vehicle_id: vehicleId, rental_type: rentalType, payment_method: paymentMethod, total } });

    return NextResponse.json({ bookingId: booking.id, status: booking.status, total, paymentMethod });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Booking could not be created.";
    const status = message.toLowerCase().includes("not available") ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
