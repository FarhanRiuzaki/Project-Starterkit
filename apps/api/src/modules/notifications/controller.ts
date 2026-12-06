import { Elysia } from "elysia";
import { NotificationListQuery, ReadNotificationsBody, UpdateNotificationBody, UpdateNotificationPreferencesBody } from "@starterkit/shared/contracts/notifications";
import { body, idParam } from "../../kernel/parse";
import { notificationStream } from "./stream";
import { guard } from "../auth";
import { notificationDetail, notificationPage, notificationPreference, notificationSummary, readAllNotifications, saveNotificationPreference, updateNotification } from "./service";

/** Every route operates on the authenticated recipient only; no recipient id is accepted from the browser. */
export const notificationsController = () => new Elysia().use(guard)
  .get("/v1/notifications/stream", ({ ctx, request }) => notificationStream(ctx, request), { guard: null })
  .get("/v1/notifications/summary", ({ ctx }) => notificationSummary(ctx), { guard: null })
  .get("/v1/notifications/preferences", ({ ctx }) => notificationPreference(ctx.user.id), { guard: null })
  .put("/v1/notifications/preferences", async c => saveNotificationPreference(c.ctx, await body(c, UpdateNotificationPreferencesBody)), { guard: null })
  .post("/v1/notifications/read-all", async c => readAllNotifications(c.ctx, (await body(c, ReadNotificationsBody)).snapshot), { guard: null })
  .get("/v1/notifications", ({ ctx, query }) => notificationPage(ctx, query), { query: NotificationListQuery, guard: null })
  .get("/v1/notifications/:id", ({ ctx, params }) => notificationDetail(ctx, idParam(params.id, "notification")), { guard: null })
  .patch("/v1/notifications/:id", async c => {
    const b = await body(c, UpdateNotificationBody);
    return updateNotification(c.ctx, idParam(c.params.id, "notification"), b);
  }, { guard: null });
