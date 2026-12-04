import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowUpRight,
  Check,
  CircleCheck,
  Clock3,
  Pause,
  Play,
  RefreshCw,
  TicketPlus,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import {
  getQueueDashboard,
  type QueueEntry,
} from "@/lib/queue-dashboard.functions";
import { estimateWaitMinutes, isValidServiceMinutes } from "@/lib/queue-estimate";

const queueDashboardQueryKey = ["queue-dashboard"] as const;

const queueDashboardQueryOptions = queryOptions({
  queryKey: queueDashboardQueryKey,
  queryFn: getQueueDashboard,
  staleTime: 10_000,
});

const serviceOptions = ["General", "Admissions", "Billing", "Support"];

type Feedback = { kind: "success" | "error"; text: string };
type ConnectionState = "connecting" | "live" | "reconnecting" | "offline";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "QueueCast — Live Queue Operations" },
      {
        name: "description",
        content:
          "Manage public demo tokens, service counters, live queue status, and baseline wait estimates with QueueCast.",
      },
      { property: "og:title", content: "QueueCast — Live Queue Operations" },
      {
        property: "og:description",
        content:
          "A real-time operations dashboard for tokens, service counters, and baseline waiting-time estimates.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(queueDashboardQueryOptions),
  component: QueueCastDashboard,
});

function QueueCastDashboard() {
  const { data } = useSuspenseQuery(queueDashboardQueryOptions);
  const queryClient = useQueryClient();
  const [serviceType, setServiceType] = useState("General");
  const [serviceMinutesDraft, setServiceMinutesDraft] = useState(
    data.averageServiceMinutes === null ? "" : String(data.averageServiceMinutes),
  );
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const waitingEntries = data.entries.filter((entry) => entry.status === "WAITING");
  const servingEntries = data.entries.filter((entry) => entry.status === "SERVING");
  const waitEstimate =
    data.averageServiceMinutes === null
      ? null
      : estimateWaitMinutes(
          data.waitingCount,
          data.averageServiceMinutes,
          data.activeCounterCount,
        );
  const isBusy = pendingAction !== null;

  useEffect(() => {
    setServiceMinutesDraft(
      data.averageServiceMinutes === null ? "" : String(data.averageServiceMinutes),
    );
  }, [data.averageServiceMinutes]);

  useEffect(() => {
    let hasSubscribed = false;

    const refreshQueue = () => {
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: queueDashboardQueryKey });
      }, 180);
    };

    const channel = supabase
      .channel(`queuecast-dashboard-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "queue_entries" },
        refreshQueue,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "queue_entries" },
        refreshQueue,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "queue_counters" },
        refreshQueue,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "queue_settings" },
        refreshQueue,
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (hasSubscribed) {
            void queryClient.invalidateQueries({ queryKey: queueDashboardQueryKey });
          }
          hasSubscribed = true;
          setConnection("live");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnection("reconnecting");
        } else if (status === "CLOSED") {
          setConnection("offline");
        }
      });

    return () => {
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const runAction = async (label: string, action: () => Promise<string>) => {
    setPendingAction(label);
    setFeedback(null);
    try {
      const message = await action();
      await queryClient.invalidateQueries({ queryKey: queueDashboardQueryKey });
      setFeedback({ kind: "success", text: message });
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "That action could not be completed.",
      });
    } finally {
      setPendingAction(null);
    }
  };

  const issueToken = () =>
    runAction("Issue token", async () => {
      const { data: token, error } = await supabase.rpc("issue_queue_token", {
        _service_type: serviceType,
      });
      if (error) throw error;
      return token ? `Token #${token.token_number} issued.` : "Token issued.";
    });

  const callNextToken = (counterId: string, counterName: string) =>
    runAction("Call next token", async () => {
      const { data: token, error } = await supabase.rpc("call_next_token", {
        _counter_id: counterId,
      });
      if (error) throw error;
      return token
        ? `Token #${token.token_number} is now serving at ${counterName}.`
        : "No waiting tokens are available.";
    });

  const finishToken = (token: QueueEntry, outcome: "COMPLETED" | "NO_SHOW") =>
    runAction(outcome === "COMPLETED" ? "Complete token" : "Mark no-show", async () => {
      const { error } = await supabase.rpc("finish_queue_token", {
        _token_id: token.id,
        _outcome: outcome,
      });
      if (error) throw error;
      return outcome === "COMPLETED"
        ? `Token #${token.token_number} completed.`
        : `Token #${token.token_number} marked as a no-show.`;
    });

  const toggleCounter = (counterId: string, counterName: string, active: boolean) =>
    runAction(active ? "Pause counter" : "Resume counter", async () => {
      const { error } = await supabase.rpc("set_queue_counter_active", {
        _counter_id: counterId,
        _active: !active,
      });
      if (error) throw error;
      return `${counterName} ${active ? "paused" : "resumed"}.`;
    });

  const saveAverageServiceTime = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const minutes = Number(serviceMinutesDraft);
    if (!isValidServiceMinutes(minutes)) {
      setFeedback({ kind: "error", text: "Enter a whole number from 1 to 120 minutes." });
      return;
    }

    await runAction("Save service time", async () => {
      const { error } = await supabase.rpc("set_queue_average_service_minutes", {
        _minutes: minutes,
      });
      if (error) throw error;
      return `Average service time set to ${minutes} minutes.`;
    });
  };

  const connectionLabel = {
    connecting: "Connecting",
    live: "Live updates",
    reconnecting: "Reconnecting",
    offline: "Offline",
  }[connection];

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-[1460px] flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Activity aria-hidden="true" className="size-5" />
            </div>
            <div>
              <p className="font-mono text-xs font-medium uppercase text-primary">QueueCast</p>
              <p className="text-sm font-semibold">Operations desk</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <div className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-medium text-muted-foreground">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${connection === "live" ? "bg-primary" : "bg-secondary-foreground"}`}
              />
              <span role="status" aria-live="polite">{connectionLabel}</span>
            </div>
            <Button
              aria-label="Refresh queue"
              title="Refresh queue"
              variant="outline"
              size="icon"
              disabled={isBusy}
              onClick={() => void queryClient.invalidateQueries({ queryKey: queueDashboardQueryKey })}
            >
              <RefreshCw aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1460px] px-4 pb-10 pt-7 sm:px-7 sm:pt-9">
        <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 font-mono text-xs uppercase text-muted-foreground">Public demo · token-only</p>
            <h1 className="text-2xl font-bold tracking-normal sm:text-3xl">Queue operations</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Monitor today’s service flow and keep counters moving.
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock3 aria-hidden="true" className="size-4" />
            <span>Baseline estimates</span>
          </div>
        </div>

        {feedback ? (
          <div
            aria-live="polite"
            className={`mb-5 flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm ${
              feedback.kind === "error"
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-primary/20 bg-primary/10 text-primary"
            }`}
          >
            {feedback.kind === "success" ? (
              <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            ) : null}
            <span>{feedback.text}</span>
          </div>
        ) : null}

        <section aria-label="Queue summary" className="mb-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <MetricTile label="Issued today" value={data.issuedTodayCount} icon={<TicketPlus />} note="tokens generated" />
          <MetricTile label="Waiting" value={data.waitingCount} icon={<Users />} note="in the queue" tone="secondary" />
          <MetricTile label="Serving" value={data.servingCount} icon={<Activity />} note="at counters" tone="accent" />
          <MetricTile label="Completed today" value={data.completedTodayCount} icon={<CircleCheck />} note="service finished" />
        </section>

        <div className="grid gap-7 xl:grid-cols-[minmax(0,1.55fr)_minmax(310px,0.8fr)]">
          <div className="min-w-0 space-y-7">
            <section aria-labelledby="counters-heading">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <h2 id="counters-heading" className="text-lg font-semibold">Service counters</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {data.activeCounterCount} of {data.counters.length} open
                  </p>
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {servingEntries.length} serving now
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                {data.counters.map((counter) => {
                  const currentToken = servingEntries.find((entry) => entry.counter_id === counter.id);
                  return (
                    <article key={counter.id} className="rounded-md border border-border bg-card p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="font-semibold">{counter.name}</h3>
                          <p className={`mt-1 text-xs font-medium ${counter.is_active ? "text-primary" : "text-muted-foreground"}`}>
                            {counter.is_active ? "Open" : "Paused"}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void toggleCounter(counter.id, counter.name, counter.is_active)}
                        >
                          {counter.is_active ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                          {counter.is_active ? "Pause" : "Resume"}
                        </Button>
                      </div>
                      <div className="mt-4 min-h-14 border-t border-border pt-3">
                        {currentToken ? (
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <p className="font-mono text-lg font-medium">#{String(currentToken.token_number).padStart(3, "0")}</p>
                              <p className="text-xs text-muted-foreground">{currentToken.service_type}</p>
                            </div>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                disabled={isBusy}
                                onClick={() => void finishToken(currentToken, "COMPLETED")}
                              >
                                <Check aria-hidden="true" /> Done
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => void finishToken(currentToken, "NO_SHOW")}
                              >
                                No-show
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-sm text-muted-foreground">No token in service</p>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!counter.is_active || waitingEntries.length === 0 || isBusy}
                              onClick={() => void callNextToken(counter.id, counter.name)}
                            >
                              Call next <ArrowUpRight aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="queue-heading">
              <div className="mb-3 flex items-end justify-between gap-3">
                <div>
                  <h2 id="queue-heading" className="text-lg font-semibold">Waiting queue</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Oldest token is served first.</p>
                </div>
                <span className="rounded-md bg-secondary px-2.5 py-1 font-mono text-xs font-medium text-secondary-foreground">
                  {data.waitingCount} waiting
                </span>
              </div>
              <div className="overflow-hidden rounded-md border border-border bg-card">
                {waitingEntries.length > 0 ? (
                  <div className="divide-y divide-border">
                    {waitingEntries.map((entry, index) => {
                      const estimate =
                        data.averageServiceMinutes === null
                          ? null
                          : estimateWaitMinutes(index + 1, data.averageServiceMinutes, data.activeCounterCount);
                      return (
                        <div key={entry.id} className="flex items-center justify-between gap-4 px-4 py-3.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-sm font-medium">
                              #{String(entry.token_number).padStart(3, "0")}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">{entry.service_type}</p>
                              <p className="mt-0.5 text-xs text-muted-foreground">Issued {formatClock(entry.created_at)}</p>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-mono text-sm font-medium">{formatMinutes(estimate)}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">estimated wait</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex min-h-36 flex-col items-center justify-center px-5 text-center">
                    <CircleCheck aria-hidden="true" className="mb-2 size-6 text-primary" />
                    <p className="text-sm font-medium">The queue is clear</p>
                    <p className="mt-1 text-xs text-muted-foreground">New tokens will appear here as they’re issued.</p>
                  </div>
                )}
              </div>
            </section>
          </div>

          <aside className="space-y-5">
            <section aria-labelledby="issue-heading" className="rounded-md border border-border bg-card p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase text-muted-foreground">New arrival</p>
                  <h2 id="issue-heading" className="mt-1 text-lg font-semibold">Issue a token</h2>
                </div>
                <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <TicketPlus aria-hidden="true" className="size-4" />
                </div>
              </div>
              <Label htmlFor="service-type" className="mb-2 block text-xs text-muted-foreground">Service type</Label>
              <Select value={serviceType} onValueChange={setServiceType}>
                <SelectTrigger id="service-type" aria-label="Service type">
                  <SelectValue placeholder="Choose a service" />
                </SelectTrigger>
                <SelectContent>
                  {serviceOptions.map((option) => (
                    <SelectItem key={option} value={option}>{option}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button className="mt-3 w-full" disabled={isBusy} onClick={() => void issueToken()}>
                <TicketPlus aria-hidden="true" />
                {pendingAction === "Issue token" ? "Issuing…" : "Issue token"}
              </Button>
              <p className="mt-3 text-center text-xs text-muted-foreground">
                No names or contact details are collected.
              </p>
            </section>

            <section aria-labelledby="estimate-heading" className="rounded-md border border-border bg-card p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase text-muted-foreground">Queue outlook</p>
                  <h2 id="estimate-heading" className="mt-1 text-base font-semibold">Baseline wait estimate</h2>
                </div>
                <Clock3 aria-hidden="true" className="mt-1 size-4 text-muted-foreground" />
              </div>
              <p className="mt-5 font-mono text-4xl font-medium tracking-normal text-primary">
                {formatMinutes(waitEstimate)}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {data.waitingCount} waiting × {data.averageServiceMinutes ?? "—"} min ÷ {data.activeCounterCount} open counters
              </p>
              <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
                A baseline calculation, not a trained prediction model.
              </p>
            </section>

            <section aria-labelledby="settings-heading" className="rounded-md border border-border bg-card p-5">
              <div className="mb-4">
                <p className="font-mono text-[11px] uppercase text-muted-foreground">Service pace</p>
                <h2 id="settings-heading" className="mt-1 text-base font-semibold">Average service time</h2>
              </div>
              <form className="flex items-end gap-3" onSubmit={(event) => void saveAverageServiceTime(event)}>
                <div className="min-w-0 flex-1">
                  <Label htmlFor="average-service-minutes" className="mb-2 block text-xs text-muted-foreground">
                    Minutes per token
                  </Label>
                  <Input
                    id="average-service-minutes"
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    value={serviceMinutesDraft}
                    onChange={(event) => setServiceMinutesDraft(event.target.value)}
                    aria-label="Average service minutes"
                  />
                </div>
                <Button type="submit" variant="outline" disabled={isBusy}>
                  Save
                </Button>
              </form>
              <p className="mt-3 text-xs text-muted-foreground">Whole minutes, from 1 to 120.</p>
            </section>

            <section aria-labelledby="recent-heading" className="border-t border-border pt-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="recent-heading" className="text-sm font-semibold">Recent outcomes</h2>
                <span className="font-mono text-xs text-muted-foreground">Today</span>
              </div>
              {data.recentCompleted.length > 0 ? (
                <ul className="space-y-2">
                  {data.recentCompleted.slice(0, 4).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-mono">#{String(entry.token_number).padStart(3, "0")}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.service_type}</span>
                      <span className={entry.status === "NO_SHOW" ? "text-xs text-destructive" : "text-xs text-primary"}>
                        {entry.status === "NO_SHOW" ? "No-show" : "Completed"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No finished tokens yet today.</p>
              )}
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}

function MetricTile({
  label,
  value,
  icon,
  note,
  tone = "primary",
}: {
  label: string;
  value: number;
  icon: ReactNode;
  note: string;
  tone?: "primary" | "secondary" | "accent";
}) {
  const toneClass = {
    primary: "bg-primary/10 text-primary",
    secondary: "bg-secondary text-secondary-foreground",
    accent: "bg-accent text-accent-foreground",
  }[tone];

  return (
    <article className="min-w-0 rounded-md border border-border bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-md ${toneClass}`}>
          {icon}
        </span>
      </div>
      <p className="mt-3 font-mono text-3xl font-medium">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </article>
  );
}

function formatMinutes(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
}

function formatClock(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}