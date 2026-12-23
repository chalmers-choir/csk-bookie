import { sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { describeError, log } from "~/log";

interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

/** Ticket deliveries waiting longer than this mean the mail worker or SMTP is stuck. */
const backlogMinutes = 15;

export function deliveryBacklogJob(db: Database): Job {
  return {
    name: "ticket_delivery_backlog",
    everyMs: 10 * 60_000,
    async run() {
      const [row] = await db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from ${ticketDeliveries}
        where ${ticketDeliveries.status} = 'queued'
          and ${ticketDeliveries.createdAt} < statement_timestamp() - make_interval(mins => ${backlogMinutes})`);
      // An alert for maintainers: guests are waiting for their Tickets.
      if (row && row.waiting > 0) log.error("ticket_delivery_backlog", { waiting: row.waiting });
    },
  };
}

/**
 * Background jobs inside the API process: payment reconciliation, the delivery backlog check and
 * guest data retention. Each job runs on its own interval and one at a time. A failed run is logged
 * and tried again at the next interval.
 */
export function createMaintenance(jobs: Job[]) {
  const timers: ReturnType<typeof setInterval>[] = [];
  const running = new Set<Promise<unknown>>();
  const busy = new Set<string>();
  let stopped = false;

  function trigger(job: Job) {
    if (stopped || busy.has(job.name)) return;
    busy.add(job.name);
    const task = job
      .run()
      .catch((error: unknown) =>
        log.error("maintenance_job_failed", { job: job.name, ...describeError(error) }),
      )
      .finally(() => {
        busy.delete(job.name);
        running.delete(task);
      });
    running.add(task);
  }

  return {
    start() {
      stopped = false;
      for (const job of jobs) {
        timers.push(setInterval(() => trigger(job), job.everyMs));
        trigger(job);
      }
    },
    async stop() {
      stopped = true;
      for (const timer of timers.splice(0)) clearInterval(timer);
      await Promise.all(running);
    },
  };
}
