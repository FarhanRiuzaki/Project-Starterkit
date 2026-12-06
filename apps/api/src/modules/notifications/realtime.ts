import type { InTx } from "../../kernel/db";
import { signalIn } from "../../kernel/db-signal";

export const INBOX_CHANNEL = "starterkit_notification_inbox";
/** No notification content or credentials cross the signal channel, only the recipient whose inbox changed. */
export const inboxChanged = (tx: InTx, userId: string) => signalIn(tx, INBOX_CHANNEL, userId);
