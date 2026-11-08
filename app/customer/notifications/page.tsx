"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createSupabaseBrowserClient } from "@/lib/auth";
import {
  countUnreadNotifications,
  markEveryNotificationAsRead,
  markNotificationAsRead,
} from "@/lib/notification-state";

type Notification = {
  id: string;
  title: string;
  body: string;
  type: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

export default function NotificationsPage() {
  const [items, setItems] = useState<Notification[]>([]);
  const [message, setMessage] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const unreadCount = countUnreadNotifications(items);

  async function load() {
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase.from("notifications").select("id,title,body,type,link,read_at,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      setItems(data || []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Notifications lama soo qaadi karin.");
    }
  }

  useEffect(() => { load(); }, []);

  async function markRead(id: string) {
    setMessage("");
    setPendingIds((current) => new Set(current).add(id));
    try {
      const readAt = new Date().toISOString();
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.from("notifications").update({ read_at: readAt }).eq("id", id);
      if (error) throw error;
      setItems((current) => markNotificationAsRead(current, id, readAt));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Notification-ka lama calaamadin karin.");
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  async function markAllRead() {
    setMessage("");
    setMarkingAll(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Fadlan soo gal si aad notifications-ka u maamusho.");
      const readAt = new Date().toISOString();
      const { error } = await supabase.from("notifications").update({ read_at: readAt }).eq("user_id", user.id).is("read_at", null);
      if (error) throw error;
      setItems((current) => markEveryNotificationAsRead(current, readAt));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Notifications-ka lama calaamadin karin.");
    } finally {
      setMarkingAll(false);
    }
  }

  return <DashboardShell title="Notifications"><section className="card">
    <div className="section-head"><div><h2>Fariimahaaga</h2><p className="muted">Booking, payment, verification iyo system updates.</p></div><button type="button" className="btn btn-secondary" onClick={markAllRead} disabled={unreadCount === 0 || markingAll}>{markingAll ? "Waa la calaamadinayaa..." : "Dhammaan akhri"}</button></div>
    <p className="sr-only" aria-live="polite" aria-atomic="true">{unreadCount === 0 ? "Dhammaan notifications-ka waa la akhriyey." : `${unreadCount} notification ayaan wali la akhrin.`}</p>
    {message && <p className="form-message" role="alert">{message}</p>}
    <div className="notification-list">{items.map(item => {
      const titleId = `notification-title-${item.id}`;
      const isPending = pendingIds.has(item.id);
      return <article className={`notification-item ${item.read_at ? "" : "unread"}`} key={item.id} aria-labelledby={titleId}>
        <div className="notification-icon" aria-hidden="true">{item.type === "payment" ? "💳" : item.type === "booking" ? "🚙" : "🔔"}</div>
        <div className="notification-content"><div className="row"><strong id={titleId}>{item.title}</strong><time className="muted" dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></div><p className="muted">{item.body}</p><div className="notification-actions">{item.link && <Link className="text-link" href={item.link}>Faahfaahin →</Link>}{!item.read_at && <button type="button" className="btn btn-secondary notification-read-button" onClick={() => markRead(item.id)} disabled={isPending}>{isPending ? "Waa la calaamadinayaa..." : "Calaamadee in la akhriyey"}</button>}</div></div>
      </article>;
    })}</div>
    {!items.length && <p className="muted">Notification cusub ma jiro.</p>}
  </section></DashboardShell>;
}
