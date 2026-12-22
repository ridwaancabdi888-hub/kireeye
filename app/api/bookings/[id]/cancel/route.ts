import { NextResponse } from "next/server";
import { cancelCustomerBooking } from "@/lib/booking-status";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase-server";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    if (!supabase || !admin) return NextResponse.json({ error: "Supabase configuration is missing." }, { status: 503 });

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const result = await cancelCustomerBooking(admin, id, user.id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus });
    const { cancellationType, hoursUntilPickup, from } = result;

    await admin.from("audit_logs").insert({ actor_id: user.id, action: "booking.cancelled", entity_type: "booking", entity_id: id, metadata: { cancellation_type: cancellationType, hours_until_pickup: Math.round(hoursUntilPickup), previous_status: from } });

    return NextResponse.json({ success: true, cancellationType });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Booking could not be cancelled." }, { status: 500 });
  }
}
