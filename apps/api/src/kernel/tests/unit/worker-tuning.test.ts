import { expect, it } from "bun:test";
import { startWorker, QUEUES } from "../../jobs";
it("rejects invalid concurrency before connecting to the queue for wake and polling workers", async () => {
  for (const queue of [QUEUES.approvalRecipients, QUEUES.maintenance]) {
    for (const value of [0, -1, 1.5, Infinity]) {
      await expect(startWorker({}, { concurrency: { [queue]: value } }).then(stop => stop())).rejects.toThrow("positive integer");
    }
  }
});
it("caps the report queue at two slots even when worker tuning overrides its concurrency", async () => {
  await expect(startWorker({}, { concurrency: { [QUEUES.reportMake]: 3 } })).rejects.toThrow("At most two");
});
