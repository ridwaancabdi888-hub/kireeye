export type NotificationReadState = {
  id: string;
  read_at: string | null;
};

export function countUnreadNotifications(items: NotificationReadState[]) {
  return items.reduce((count, item) => count + (item.read_at ? 0 : 1), 0);
}

export function markNotificationAsRead<T extends NotificationReadState>(
  items: T[],
  id: string,
  readAt: string,
) {
  return items.map((item) => (item.id === id && !item.read_at ? { ...item, read_at: readAt } : item));
}

export function markEveryNotificationAsRead<T extends NotificationReadState>(items: T[], readAt: string) {
  return items.map((item) => (item.read_at ? item : { ...item, read_at: readAt }));
}
