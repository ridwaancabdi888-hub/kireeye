import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type MarketplaceVehicle = {
  id: string;
  name: string;
  category: string | null;
  price_day: number | null;
  rating: number | null;
  locations: { name: string; city: string } | null;
  vehicle_images: { public_url: string | null; sort_order: number | null }[];
};

const vehicleColumns = "id,name,category,price_day,rating,locations(name,city),vehicle_images(public_url,sort_order)";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rows per request; must stay below the Supabase API row limit (1000 by default). */
export const vehicleBatchSize = 200;

function createMarketplaceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Every available vehicle in recommended order (featured first, then most
 * booked). Read in batches, so filters, counts and the sitemap cover the whole
 * marketplace. The id tie-break keeps rows from moving between batches.
 */
export async function fetchAvailableVehicles(supabase: SupabaseClient): Promise<MarketplaceVehicle[]> {
  const vehicles = new Map<string, MarketplaceVehicle>();
  for (let from = 0; ; from += vehicleBatchSize) {
    const { data, error } = await supabase
      .from("vehicles")
      .select(vehicleColumns)
      .eq("status", "available")
      .order("featured", { ascending: false })
      .order("booking_count", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + vehicleBatchSize - 1);
    if (error) break;

    const batch = (data ?? []) as unknown as MarketplaceVehicle[];
    for (const vehicle of batch) vehicles.set(vehicle.id, vehicle);
    if (batch.length < vehicleBatchSize) break;
  }
  return [...vehicles.values()];
}

/** One available vehicle, looked up directly so every listing has a working page. */
export async function fetchVehicleById(supabase: SupabaseClient, id: string): Promise<MarketplaceVehicle | null> {
  if (!uuidPattern.test(id)) return null;
  const { data, error } = await supabase
    .from("vehicles")
    .select(vehicleColumns)
    .eq("status", "available")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as unknown as MarketplaceVehicle;
}

export async function getAvailableVehicles(): Promise<MarketplaceVehicle[]> {
  const supabase = createMarketplaceClient();
  return supabase ? fetchAvailableVehicles(supabase) : [];
}

export async function getVehicleById(id: string): Promise<MarketplaceVehicle | null> {
  const supabase = createMarketplaceClient();
  return supabase ? fetchVehicleById(supabase, id) : null;
}
