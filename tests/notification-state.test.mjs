import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  countUnreadNotifications,
  markEveryNotificationAsRead,
  markNotificationAsRead,
} from "../lib/notification-state.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(resolve(root, "app/customer/notifications/page.tsx"), "utf8");

const notifications = [
  { id: "first", title: "First", read_at: null },
  { id: "second", title: "Second", read_at: "2026-11-07T08:00:00.000Z" },
];

test("counts only unread notifications", () => {
  assert.equal(countUnreadNotifications(notifications), 1);
});

test("marks one notification without changing the existing read timestamp", () => {
  const result = markNotificationAsRead(notifications, "first", "2026-11-08T05:00:00.000Z");

  assert.equal(result[0].read_at, "2026-11-08T05:00:00.000Z");
  assert.equal(result[1], notifications[1]);
  assert.equal(notifications[0].read_at, null);
});

test("marks every unread notification without overwriting prior read timestamps", () => {
  const result = markEveryNotificationAsRead(notifications, "2026-11-08T05:00:00.000Z");

  assert.equal(result[0].read_at, "2026-11-08T05:00:00.000Z");
  assert.equal(result[1].read_at, "2026-11-07T08:00:00.000Z");
});

test("notification actions are semantic and changes are announced", () => {
  assert.doesNotMatch(page, /<article[^>]+onClick=/);
  assert.match(page, /<button[^>]+type="button"[^>]+onClick=\{\(\) => markRead\(item\.id\)\}/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /<time[^>]+dateTime=\{item\.created_at\}/);
  assert.match(page, /className="form-message" role="alert"/);
});
