import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";

const queueEntrySchema = z.object({
  id: z.string().uuid(),
  token_number: z.number().int(),
  service_type: z.string(),
  status: z.enum(["WAITING", "SERVING", "COMPLETED", "NO_SHOW"]),
  created_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  counter_id: z.string().uuid().nullable(),
});

const queueCounterSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  is_active: z.boolean(),
  created_at: z.string(),
});

const queueDashboardSchema = z.object({
  counters: z.array(queueCounterSchema),
  entries: z.array(queueEntrySchema),
  recentCompleted: z.array(queueEntrySchema),
  waitingCount: z.number().int().nonnegative(),
  servingCount: z.number().int().nonnegative(),
  completedTodayCount: z.number().int().nonnegative(),
  issuedTodayCount: z.number().int().nonnegative(),
  activeCounterCount: z.number().int().nonnegative(),
  averageServiceMinutes: z.number().int().positive().nullable(),
});

export type QueueEntry = z.infer<typeof queueEntrySchema>;
export type QueueCounter = z.infer<typeof queueCounterSchema>;
export type QueueDashboard = z.infer<typeof queueDashboardSchema>;

export const getQueueDashboard = createServerFn({ method: "GET" }).handler(async () => {
  const supabaseUrl = process.env["SUPABASE_URL"];
  const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];

  if (!supabaseUrl || !publishableKey) {
    throw new Error("QueueCast's shared queue is unavailable right now.");
  }

  const publicClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (
          publishableKey.startsWith("sb_") &&
          headers.get("Authorization") === `Bearer ${publishableKey}`
        ) {
          headers.delete("Authorization");
        }
        headers.set("apikey", publishableKey);
        return fetch(input, { ...init, headers });
      },
    },
  });

  const { data, error } = await publicClient.rpc("get_queuecast_dashboard");
  if (error || data === null) {
    console.error("QueueCast dashboard read failed", error?.message);
    throw new Error("QueueCast couldn't load the live queue.");
  }

  const result = queueDashboardSchema.safeParse(data);
  if (!result.success) {
    console.error("QueueCast dashboard data did not match its expected shape");
    throw new Error("QueueCast received an unexpected queue update.");
  }

  return result.data;
});