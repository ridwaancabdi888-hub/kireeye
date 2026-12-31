import Link from "next/link";

export type VehicleCardProps = {
  id?: string;
  name: string;
  category: string;
  price: number;
  icon?: string;
  imageUrl?: string | null;
  location: string;
  rating: string;
};

export function VehicleCard({ id, name, category, price, icon = "🚙", imageUrl, location, rating }: VehicleCardProps) {
  const slug = id || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const titleId = `vehicle-${slug}-title`;
  return <article className="card" aria-labelledby={titleId}>
    <div className="car-cover">
      {imageUrl ? <img className="vehicle-image" src={imageUrl} alt={`${name} rental vehicle`} loading="lazy" decoding="async" /> : icon}
    </div>
    <div style={{ marginTop: 16 }} className="row"><span className="badge">{category}</span>{Number(rating) > 0 ? <span aria-label={`Rating ${rating} out of 5`}>★ {rating}</span> : <span className="muted">Qiimayn wali ma leh</span>}</div>
    <h3 id={titleId} style={{ fontSize: 22, marginBottom: 4 }}>{name}</h3>
    <p className="muted">📍 {location}</p>
    <div className="row"><div>{price > 0 ? <><span className="price">${price}</span><span className="muted"> / maalintii</span></> : <strong>Qiimaha weydii</strong>}</div><Link className="btn btn-primary" href={`/vehicles/${slug}`} aria-label={`Kirayso ${name}, ${location}`}>Kirayso</Link></div>
  </article>;
}
