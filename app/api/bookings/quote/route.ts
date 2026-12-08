import { NextResponse } from "next/server";
import { parseBookingRequest, quoteBooking } from "@/lib/booking-pricing";
import { createSupabaseAdminClient } from "@/lib/supabase-server";

const noStore = { "Cache-Control": "no-store" };

/**
 * Prices a booking without creating it, using exactly the same rules as
 * POST /api/bookings, so the checkout page can show the real total (rental
 * type, actual dates, driver fee and the company's commission) before the
 * customer confirms. Read-only: nothing is written.
 */
export async function POST(request: Request) {
  try {
    const admin = createSupabaseAdminClient();
    if (!admin) return NextResponse.json({ error: "Supabase configuration is missing." }, { status: 503, headers: noStore });

    const body = await request.json().catch(() => null);
    const parsed = parseBookingRequest(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status, headers: noStore });

    const quote = await quoteBooking(admin, parsed.value);
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: quote.status, headers: noStore });

    return NextResponse.json({ quote: quote.value.price }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "Price could not be calculated." }, { status: 500, headers: noStore });
  }
}
