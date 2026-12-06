import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "../users/schema";
import { spaces } from "../spaces/schema";

export const notificationEvents = pgTable("notification_events", {
  id: uuid("id").primaryKey(), type: text("type").notNull(), schemaVersion: integer("schema_version").notNull(),
  eventKey: text("event_key").notNull(), fingerprint: text("fingerprint").notNull(), module: text("module").notNull(),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "cascade" }),
  subjectId: uuid("subject_id").notNull(), actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  payloadEnc: text("payload_enc").notNull(), recipientIds: uuid("recipient_ids").array().notNull(),
  processed: integer("processed").notNull().default(0), status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex("notification_events_key").on(t.type, t.eventKey), index("notification_events_dispatch").on(t.spaceId, t.status, t.id), check("notification_events_status", sql`${t.status} in ('pending', 'complete', 'quarantined')`)]);

export const notificationInboxState = pgTable("notification_inbox_state", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
});
export const notificationItems = pgTable("notification_items", {
  id: uuid("id").primaryKey(), eventId: uuid("event_id").notNull().references(() => notificationEvents.id, { onDelete: "cascade" }),
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "cascade" }),
  type: text("type").notNull(), module: text("module").notNull(), subjectId: uuid("subject_id").notNull(),
  category: text("category").notNull(), title: text("title").notNull(), body: text("body").notNull(), href: text("href"),
  inboxSeq: bigint("inbox_seq", { mode: "number" }).notNull(), version: integer("version").notNull().default(1),
  readAt: timestamp("read_at", { withTimezone: true }), archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(), expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex("notification_items_recipient").on(t.eventId, t.recipientId),
  uniqueIndex("notification_items_sequence").on(t.recipientId, t.inboxSeq),
  index("notification_items_inbox").on(t.recipientId, t.createdAt, t.id),
  index("notification_items_unread").on(t.recipientId, t.inboxSeq).where(sql`${t.readAt} is null and ${t.archivedAt} is null`),
]);
export const notificationPreferences = pgTable("notification_preferences", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  animateBell: boolean("animate_bell").notNull().default(true), liveUpdates: boolean("live_updates").notNull().default(true),
  email: boolean("email").notNull().default(true), timeZone: text("time_zone").notNull().default("Asia/Jakarta"),
  quietStart: text("quiet_start"), quietEnd: text("quiet_end"), version: integer("version").notNull().default(1),
});
export const notificationDeliveries = pgTable("notification_deliveries", {
  id: uuid("id").primaryKey(), eventId: uuid("event_id").notNull().references(() => notificationEvents.id, { onDelete: "cascade" }),
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"), attempts: integer("attempts").notNull().default(0),
  fence: uuid("fence"), leaseUntil: timestamp("lease_until", { withTimezone: true }), code: text("code"),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("notification_deliveries_identity").on(t.eventId, t.recipientId), index("notification_deliveries_due").on(t.spaceId, t.status, t.nextAttemptAt), check("notification_delivery_status", sql`${t.status} in ('pending', 'sending', 'accepted', 'retry_wait', 'unknown', 'failed', 'suppressed', 'expired')`)]);
export const notificationAttempts = pgTable("notification_attempts", {
  id: uuid("id").primaryKey(), deliveryId: uuid("delivery_id").notNull().references(() => notificationDeliveries.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "cascade" }),
  number: integer("number").notNull(), outcome: text("outcome").notNull(), code: text("code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("notification_attempt_number").on(t.deliveryId, t.number)]);
