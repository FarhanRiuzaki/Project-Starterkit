export const NOTIFICATION_CATEGORIES = ["action_required", "activity", "system", "security"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const NOTIFICATION_SORTS = ["createdAt", "title"] as const;
export const DELIVERY_STATUSES = ["pending", "sending", "accepted", "retry_wait", "unknown", "failed", "suppressed", "expired"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTIFICATION_EMAIL_ATTEMPTS = 8;
export const NOTIFICATION_LABEL: Record<NotificationCategory, string> = { action_required: "Needs action", activity: "Activity", system: "System", security: "Security" };
