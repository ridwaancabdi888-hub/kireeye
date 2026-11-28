import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { canManageBooking } from "@/lib/access-control";
import { applyBookingStatusChange } from "@/lib/booking-status";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase-server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    if (!supabase || !admin) return NextResponse.json({ error: "Supabase configuration is missing." }, { status: 503 });

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const limited = await enforceRateLimit(supabase, "booking:status", "Too many booking status changes. Please wait and try again.");
    if (limited) return limited;
    if (!(await canManageBooking(admin, user.id, id, "bookings.manage"))) return NextResponse.json({ error: "You do not have permission to manage this booking." }, { status: 403 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    const rawStatus = typeof body === "object" && body !== null ? (body as { status?: unknown }).status : undefined;
    const nextStatus = typeof rawStatus === "string" ? rawStatus : "";

    const result = await applyBookingStatusChange(admin, id, nextStatus);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus });

    await admin.from("audit_logs").insert({ actor_id: user.id, action: "booking.status_changed", entity_type: "booking", entity_id: id, metadata: { from: result.from, to: result.status } });

    return NextResponse.json({ success: true, status: result.status });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Booking status could not be updated." }, { status: 500 });
  }
}
