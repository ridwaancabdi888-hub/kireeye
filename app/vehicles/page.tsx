import { Navbar } from "@/components/Navbar";
import { VehicleCard } from "@/components/VehicleCard";
import { getAvailableVehicles } from "@/lib/marketplace-data";
import { createPublicMetadata } from "@/lib/seo";
import Link from "next/link";

export const revalidate = 60;

export const metadata = createPublicMetadata({
  title: "Gaadiid Kiro ah Hargeysa iyo Muqdisho",
  description: "Ka raadi gaadiid kiro ah Hargeysa, Muqdisho iyo garoomada diyaaradaha; ku kala saar goobta, category-ga iyo qiimaha maalintii.",
  path: "/vehicles",
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const locations = ["Hargeysa", "Muqdisho", "Hargeysa Airport", "Muqdisho Airport"];
const categories = ["4x4", "SUV", "Sedan", "Minivan", "Pickup", "Luxury"];
const sortOptions = ["recommended", "price-low", "price-high", "rating"] as const;

function readOption(value: string | string[] | undefined, allowed: readonly string[]) {
  return typeof value === "string" && allowed.includes(value) ? value : "";
}

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const location = readOption(query.location, locations);
  const category = readOption(query.category, categories);
  const requestedPrice = typeof query.maxPrice === "string" ? Number(query.maxPrice) : 0;
  const maxPrice = Number.isFinite(requestedPrice) && requestedPrice > 0 ? Math.min(requestedPrice, 10000) : 0;
  const sort = readOption(query.sort, sortOptions) || "recommended";
  const hasFilters = Boolean(location || category || maxPrice || sort !== "recommended");

  let vehicles = await getAvailableVehicles();
  if (location) vehicles = vehicles.filter(vehicle => `${vehicle.locations?.name || ""} ${vehicle.locations?.city || ""}`.toLowerCase().includes(location.toLowerCase()));
  if (category) vehicles = vehicles.filter(vehicle => (vehicle.category || "").toLowerCase() === category.toLowerCase());
  if (maxPrice > 0) vehicles = vehicles.filter(vehicle => Number(vehicle.price_day || 0) <= maxPrice);

  vehicles = [...vehicles].sort((a,b) => {
    if (sort === "price-low") return Number(a.price_day || 0) - Number(b.price_day || 0);
    if (sort === "price-high") return Number(b.price_day || 0) - Number(a.price_day || 0);
    if (sort === "rating") return Number(b.rating || 0) - Number(a.rating || 0);
    return Number(b.rating || 0) - Number(a.rating || 0);
  });

  return <><Navbar/><main className="section"><div className="container">
    <span className="eyebrow">Search results</span>
    <div className="section-head"><div><h1 style={{ fontSize: 48 }}>Gaadiid diyaar ah</h1><p className="muted">Live listings-ka shirkadaha iyo milkiilayaasha la ansixiyey.</p></div><span className="badge">{vehicles.length} gaadhi</span></div>
    <div className="marketplace-layout"><aside className="card filter-panel" aria-labelledby="vehicle-filters-title"><h2 id="vehicle-filters-title">Filters</h2><form className="auth-form" method="get"><div className="field"><label htmlFor="filter-location">Magaalada</label><select id="filter-location" name="location" defaultValue={location}><option value="">Dhammaan</option>{locations.map(option => <option key={option}>{option}</option>)}</select></div><div className="field"><label htmlFor="filter-category">Category</label><select id="filter-category" name="category" defaultValue={category}><option value="">Dhammaan</option>{categories.map(option => <option key={option}>{option}</option>)}</select></div><div className="field"><label htmlFor="filter-max-price">Qiimaha ugu badan / maalintii</label><input id="filter-max-price" name="maxPrice" type="number" min="0" max="10000" defaultValue={maxPrice || ""} placeholder="100"/></div><div className="field"><label htmlFor="filter-sort">Sort</label><select id="filter-sort" name="sort" defaultValue={sort}><option value="recommended">Recommended</option><option value="price-low">Lowest price</option><option value="price-high">Highest price</option><option value="rating">Highest rating</option></select></div><div className="actions"><button className="btn btn-primary" type="submit">Apply filters</button>{hasFilters && <Link className="btn btn-secondary" href="/vehicles">Clear filters</Link>}</div></form></aside><section aria-labelledby="vehicle-results-title"><h2 className="sr-only" id="vehicle-results-title">Natiijooyinka gaadiidka</h2><div className="grid-3 vehicle-results">{vehicles.map((vehicle) => {
      const firstImage = [...(vehicle.vehicle_images || [])].sort((a,b)=>(a.sort_order || 0)-(b.sort_order || 0))[0]?.public_url;
      return <VehicleCard key={vehicle.id} id={vehicle.id} name={vehicle.name} category={vehicle.category || "Vehicle"} price={Number(vehicle.price_day || 0)} imageUrl={firstImage} location={vehicle.locations?.name || vehicle.locations?.city || "Somalia"} rating={Number(vehicle.rating || 0).toFixed(1)}/>;
    })}</div>{!vehicles.length&&<div className="card empty-state"><h2>Gaadhi ku habboon lama helin</h2><p>Filters-ka beddel ama magaalo kale dooro.</p>{hasFilters && <Link className="btn btn-secondary" href="/vehicles">Clear filters</Link>}</div>}</section></div>
  </div></main></>;
}
