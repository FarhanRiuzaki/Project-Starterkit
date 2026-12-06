import { z } from "zod";
import { DELIVERY_STATUSES, NOTIFICATION_CATEGORIES, NOTIFICATION_SORTS } from "../notifications";
import { ListQuery, sortParam } from "./common";

export const NotificationListQuery = ListQuery.extend({
  sort: sortParam(NOTIFICATION_SORTS),
  state: z.enum(["all", "unread", "read", "archived"]).default("all"),
  module: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).optional(),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  spaceId: z.uuid().optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;
export const NotificationDto = z.object({
  id: z.string(), type: z.string(), module: z.string(), category: z.enum(NOTIFICATION_CATEGORIES),
  title: z.string(), body: z.string(), href: z.string().nullable(), spaceId: z.string().nullable(), spaceName: z.string().nullable(),
  createdAt: z.string(), readAt: z.string().nullable(), archivedAt: z.string().nullable(), version: z.number().int(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;
export const NotificationSummaryDto = z.object({ unread: z.number().int(), capped: z.boolean(), snapshot: z.string(), updatedAt: z.string() });
export type NotificationSummaryDto = z.infer<typeof NotificationSummaryDto>;
export const UpdateNotificationBody = z.strictObject({ action: z.enum(["read", "unread", "archive", "restore"]), version: z.number().int().min(1) });
export type UpdateNotificationBody = z.infer<typeof UpdateNotificationBody>;
export const ReadNotificationsBody = z.strictObject({ snapshot: z.string().min(1).max(2048) });
export const NotificationPreferencesDto = z.object({
  animateBell: z.boolean(), liveUpdates: z.boolean(), email: z.boolean(), timeZone: z.string(),
  quietStart: z.string().nullable(), quietEnd: z.string().nullable(), version: z.number().int(),
});
export type NotificationPreferencesDto = z.infer<typeof NotificationPreferencesDto>;
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const UpdateNotificationPreferencesBody = z.strictObject({
  animateBell: z.boolean(), liveUpdates: z.boolean(), email: z.boolean(),
  timeZone: z.string().max(100).refine((s) => { try { new Intl.DateTimeFormat("en", { timeZone: s }); return true; } catch { return false; } }, "Choose a valid time zone"),
  quietStart: clock, quietEnd: clock, version: z.number().int().min(0),
}).refine((p) => (p.quietStart === null) === (p.quietEnd === null) && (!p.quietStart || p.quietStart !== p.quietEnd), "Choose different start and end times, or turn quiet hours off");
export type UpdateNotificationPreferencesBody = z.infer<typeof UpdateNotificationPreferencesBody>;
export const NotificationDeliveryQuery = ListQuery.extend({ sort: sortParam(["createdAt"]), status: z.enum(DELIVERY_STATUSES).optional() });
export type NotificationDeliveryQuery = z.infer<typeof NotificationDeliveryQuery>;
export const NotificationDeliveryDto = z.object({ id: z.string(), eventId: z.string(), type: z.string(), channel: z.literal("email"), status: z.enum(DELIVERY_STATUSES), attempts: z.number().int(), code: z.string().nullable(), createdAt: z.string(), nextAttemptAt: z.string() });
export type NotificationDeliveryDto = z.infer<typeof NotificationDeliveryDto>;
export const RetryNotificationBody = z.strictObject({ reason: z.string().trim().min(3).max(500) });
