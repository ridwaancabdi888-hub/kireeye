"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth";
import { readApiResponse } from "@/lib/api-response";
import {
  calculateBookingPrice,
  cashPaymentMethod,
  fallbackCommissionPercent,
  localInputToIso,
  type BookingPrice,
  type BookingVehicle,
  type RentalType,
} from "@/lib/booking-pricing";

const rentalTypeOptions: { value: RentalType; label: string }[] = [
  { value: "daily", label: "Maalinle" },
  { value: "hourly", label: "Saacadle" },
  { value: "weekly", label: "Toddobaadle" },
  { value: "monthly", label: "Bille" },
  { value: "intercity", label: "Safar magaalo kale" },
  { value: "airport", label: "Airport pickup" },
];

const unitLabels: Record<BookingPrice["billingUnit"], string> = {
  hour: "saacadood",
  day: "maalmood",
  week: "toddobaad",
  month: "bilood",
};

function money(value: number) {
  return `$${value.toFixed(2)}`;
}

/** Checks the chosen times in the browser before anything is sent. */
function validateTimes(pickupIso: string, returnIso: string): string {
  if (!pickupIso || !returnIso) return "Dooro waqtiga pickup-ka iyo waqtiga celinta.";
  if (Date.parse(returnIso) <= Date.parse(pickupIso)) return "Waqtiga celinta waa inuu ka dambeeyaa waqtiga pickup-ka.";
  if (Date.parse(pickupIso) < Date.now() - 5 * 60 * 1000) return "Waqtiga pickup-ka ma noqon karo waqti hore u dhacay.";
  return "";
}

export default function BookingPage() {
  const [vehicleId, setVehicleId] = useState("");
  const [vehicleName, setVehicleName] = useState("Gaadhiga la doortay");
  const [vehicle, setVehicle] = useState<BookingVehicle | null>(null);
  const [pickupAt, setPickupAt] = useState("");
  const [returnAt, setReturnAt] = useState("");
  const [rentalType, setRentalType] = useState<RentalType>("daily");
  const [driver, setDriver] = useState(true);
  const [quote, setQuote] = useState<BookingPrice | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoteBlocks, setQuoteBlocks] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function loadVehicle() {
      const id = new URLSearchParams(window.location.search).get("vehicle") || "";
      setVehicleId(id);
      if (!id) return;
      try {
        const supabase = createSupabaseBrowserClient();
        const { data } = await supabase.from("vehicles").select("name,status,price_hour,price_day,price_week,price_month,driver_available,self_drive_allowed,intercity_allowed").eq("id", id).maybeSingle();
        if (data) {
          setVehicleName(data.name);
          setVehicle(data as BookingVehicle);
          if (!data.driver_available && data.self_drive_allowed) setDriver(false);
        }
      } catch {
        // The API remains authoritative when Supabase is configured.
      }
    }
    loadVehicle();
  }, []);

  const pickupIso = localInputToIso(pickupAt);
  const returnIso = localInputToIso(returnAt);
  const timeError = pickupAt && returnAt ? validateTimes(pickupIso, returnIso) : "";
  const timesReady = Boolean(pickupIso && returnIso) && !timeError;

  // Exact price from the server (same rules as the booking itself).
  useEffect(() => {
    setQuote(null);
    setQuoteError("");
    setQuoteBlocks(false);
    if (!vehicleId || !timesReady) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/bookings/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vehicleId, pickupAt: pickupIso, returnAt: returnIso, rentalType, driverRequired: driver }),
          signal: controller.signal,
        });
        // 4xx = the server would refuse this booking too (unavailable, no driver, ...).
        const refused = response.status >= 400 && response.status < 500;
        if (refused) setQuoteBlocks(true);
        const result = await readApiResponse<{ quote: BookingPrice }>(response, "Qiimaha lama xisaabin karin.", ["quote"]);
        setQuote(result.quote);
      } catch (error) {
        if (controller.signal.aborted) return;
        setQuoteError(error instanceof Error ? error.message : "Qiimaha lama xisaabin karin.");
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [vehicleId, pickupIso, returnIso, rentalType, driver, timesReady]);

  // Until the server answers, estimate with the same rules and the default fee.
  const estimate = useMemo(() => {
    if (!vehicle || !timesReady) return null;
    const result = calculateBookingPrice(
      { pickupAt: new Date(pickupIso), returnAt: new Date(returnIso), rentalType, driverRequired: driver },
      vehicle,
      fallbackCommissionPercent,
    );
    return result.ok ? result.value : null;
  }, [vehicle, timesReady, pickupIso, returnIso, rentalType, driver]);

  const price = quote || estimate;
  const exact = Boolean(quote);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    const invalid = !vehicleId ? "Gaadhi lama dooran." : validateTimes(pickupIso, returnIso);
    if (invalid) {
      setMessage(invalid);
      return;
    }

    setLoading(true);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId,
          pickupAt: pickupIso,
          returnAt: returnIso,
          rentalType,
          paymentMethod: form.get("paymentMethod"),
          driverRequired: driver,
        }),
      });
      if (response.status === 401) {
        window.location.href = `/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        return;
      }
      const result = await readApiResponse<{ bookingId: string; paymentMethod: string; total: number }>(response, "Booking-ku wuu fashilmay.", ["bookingId", "paymentMethod", "total"]);

      if (result.paymentMethod === cashPaymentMethod) window.location.href = "/customer/bookings";
      else window.location.href = `/customer/payments/${result.bookingId}?method=${encodeURIComponent(result.paymentMethod)}&amount=${result.total}`;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Booking-ku wuu fashilmay.");
      setLoading(false);
    }
  }

  const problem = timeError || quoteError;
  const blocked = Boolean(timeError) || quoteBlocks;

  return <main className="section"><div className="container"><span className="eyebrow">Secure checkout</span><h1 className="details-title">Dhammaystir booking-ka</h1><form className="checkout-grid" onSubmit={submit} aria-busy={loading}><section className="card auth-form">
    <div className="field"><label htmlFor="booking-pickup-at">Pickup date & time</label><input id="booking-pickup-at" name="pickupAt" type="datetime-local" required value={pickupAt} onChange={event => setPickupAt(event.target.value)}/></div>
    <div className="field"><label htmlFor="booking-return-at">Return date & time</label><input id="booking-return-at" name="returnAt" type="datetime-local" required min={pickupAt || undefined} value={returnAt} onChange={event => setReturnAt(event.target.value)}/></div>
    <div className="field"><label htmlFor="booking-rental-type">Habka kirada</label><select id="booking-rental-type" name="rentalType" value={rentalType} onChange={event => setRentalType(event.target.value as RentalType)}>{rentalTypeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
    <label className="checkbox"><input type="checkbox" checked={driver} onChange={event => setDriver(event.target.checked)}/> Darawal ku dar ($15 maalintii)</label>
    <div className="field"><label htmlFor="booking-payment-method">Habka lacag-bixinta</label><select id="booking-payment-method" name="paymentMethod"><option>ZAAD</option><option>E-Dahab</option><option>EVC Plus</option><option>Sahal</option><option>{cashPaymentMethod}</option></select></div>
    {problem && <p className="form-message" role="status">{problem}</p>}
    <button className="btn btn-primary" type="submit" disabled={loading || blocked}>{loading ? "Waa la xaqiijinayaa..." : "Xaqiiji booking-ka"}</button>
    {message && <p className="form-message" role="alert" aria-live="assertive">{message}</p>}
  </section><aside className="booking-card" aria-live="polite"><h2>{vehicleName}</h2>
    {price ? <>
      <p className="muted">Muddada: {price.durationDays} maalmood ({price.durationHours} saacadood)</p>
      <div className="summary-line"><span>Kirada ({price.billedUnits} {unitLabels[price.billingUnit]} x {money(price.unitPrice)})</span><strong>{money(price.rentalAmount)}</strong></div>
      <div className="summary-line"><span>Darawal</span><strong>{money(price.driverAmount)}</strong></div>
      <div className="summary-line"><span>Service fee ({price.commissionPercent}%){exact ? "" : " qiyaas"}</span><strong>{money(price.commissionAmount)}</strong></div>
      <div className="summary-line total"><span>{exact ? "Total" : "Estimated total"}</span><strong>{money(price.total)}</strong></div>
      <p className="muted">{exact ? "Kani waa qiimaha booking-kan lagaa qaadi doono." : "Qiimaha rasmiga ah waa la xisaabinayaa..."}</p>
    </> : <p className="muted">Dooro waqtiga pickup-ka iyo celinta si aad u aragto qiimaha saxda ah.{vehicle?.price_day ? ` Kirada maalintii: ${money(Number(vehicle.price_day))}.` : ""}</p>}
  </aside></form></div></main>;
}
