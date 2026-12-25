import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getManagedCompany, getPrimaryRole, isPlatformAdmin } from "@/lib/access-control";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase-server";
import { parseVehicleInput } from "@/lib/vehicle-input";


export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    if (!supabase || !admin) return NextResponse.json({ error: "Supabase configuration is missing." }, { status: 503 });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const limited = await enforceRateLimit(supabase, "vehicle:create", "Too many vehicle creation attempts. Please wait and try again.");
    if (limited) return limited;

    const role = await getPrimaryRole(admin, user.id);
    const managedCompany = await getManagedCompany(admin, user.id, "vehicles.manage");
    const adminAccess = await isPlatformAdmin(admin, user.id);
    if (!managedCompany && role !== "car_owner" && !adminAccess) return NextResponse.json({ error: role === "company_owner" ? "Complete your company profile before adding vehicles." : "You do not have vehicles.manage permission." }, { status: 403 });

    const body = await request.json().catch(() => null);
    const parsed = parseVehicleInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const payload = {
      ...parsed.value,
      company_id: managedCompany?.id || null,
      owner_id: managedCompany?.owner_id || user.id,
      status: "pending_approval",
    };

    const { data: vehicle, error } = await admin.from("vehicles").insert(payload).select("id,status").single();
    if (error) throw error;
    await admin.from("audit_logs").insert({ actor_id: user.id, action: "vehicle.created", entity_type: "vehicle", entity_id: vehicle.id, metadata: { company_id: payload.company_id, name: payload.name } });

    return NextResponse.json({ vehicleId: vehicle.id, status: vehicle.status });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Vehicle could not be created." }, { status: 500 });
  }
}
