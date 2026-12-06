"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { Card, SectionHeading, StatusBadge } from "@/components/shared/Surface";
import { EmptyState, ErrorState, ListItemSkeleton, Spinner } from "@/components/shared/loading/primitives";
import { friendlyThrown } from "@/lib/friendlyError";
import { AGENTIC, agenticRequest, formatWhen, useAgentic } from "@/lib/agentic";
import { Inbox, SlidersHorizontal } from "lucide-react";

interface MentorRequestItem {
  id: string;
  status: "pending" | "accepted" | "declined" | "timed_out" | "withdrawn";
  projectTitle: string;
  domain?: string;
  stage?: string;
  description?: string;
  score?: number;
  why: string[];
  dueAt: string;
  expired: boolean;
}

interface WorkloadInfo {
  activeProjectsCount: number;
  pendingRequestsCount: number;
  currentLoad: number;
  maxMentees: number;
  freeSlots: number;
  availability: "available" | "unavailable";
  interests: string[];
}

const STATUS: Record<MentorRequestItem["status"], { label: string; tone: "attention" | "success" | "neutral" | "danger" }> = {
  pending: { label: "Waiting for your decision", tone: "attention" },
  accepted: { label: "Accepted (pending confirmation)", tone: "success" },
  declined: { label: "Rejected (routed to next mentor)", tone: "neutral" },
  timed_out: { label: "Expired", tone: "neutral" },
  withdrawn: { label: "Closed", tone: "neutral" },
};

function Row({ item, canRespond, onDone }: { item: MentorRequestItem; canRespond: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [note, setNote] = useState("");
  const open = item.status === "pending" && !item.expired;
  const status = item.expired && item.status === "pending" ? STATUS.timed_out : STATUS[item.status];

  async function respond(decision: "accept" | "decline") {
    setBusy(decision);
    try {
      const res = await agenticRequest<{ message: string }>(`${AGENTIC}/mentor/requests/${item.id}/respond`, {
        method: "POST",
        json: { decision, note: note.trim() || undefined },
      });
      toast.success(res.message);
      onDone();
    } catch (error) {
      toast.error(friendlyThrown(error, "We could not record your answer. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge label={status.label} tone={status.tone} />
          <span className="text-[14px] font-semibold text-ink">{item.projectTitle}</span>
          {item.domain && (
            <span className="text-[12px] text-muted-ink">
              {item.domain}
              {item.stage ? ` · ${item.stage}` : ""}
            </span>
          )}
        </div>
        {typeof item.score === "number" && item.score > 0 && (
          <span className="rounded-full border border-brand/20 bg-brand-soft px-2.5 py-0.5 text-[11px] font-semibold text-brand">
            AI Fit: {item.score}/100
          </span>
        )}
      </div>

      {item.description && <p className="mt-1 text-[13px] text-muted-ink">{item.description}</p>}

      {item.why.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[12.5px] text-ink">
          {item.why.map((reason, idx) => (
            <li key={idx} className="flex items-start gap-1.5">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-brand" aria-hidden="true" />
              <span>{reason}</span>
            </li>
          ))}
        </ul>
      )}

      {open && canRespond ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Optional note or reason (e.g. interest fit or current workload)..."
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-line bg-white px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          />
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => respond("decline")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger/30 bg-white px-3.5 text-[13px] font-semibold text-danger hover:bg-danger/5 disabled:opacity-60"
          >
            {busy === "decline" && <Spinner className="size-4" />} Reject Project
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => respond("accept")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {busy === "accept" && <Spinner className="size-4" />} Accept Project
          </button>
          <p className="w-full text-[11.5px] text-muted-ink">
            Reply by {formatWhen(item.dueAt)}. Rejecting frees your workload and asks the next least-loaded matching mentor.
          </p>
        </div>
      ) : null}
    </li>
  );
}

/** Incoming mentoring requests from the Mentor-Matching Agent, with workload summary and accept / reject actions. */
export default function MentorRequests({ className }: { className?: string }) {
  const { data: session } = useSession();
  const canRespond = session?.user?.role === "mentor";
  const { data, error, loading, reload } = useAgentic<MentorRequestItem[]>(`${AGENTIC}/mentor/requests`, { refreshMs: 20000 });
  const [workload, setWorkload] = useState<WorkloadInfo | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${AGENTIC}/mentor/profile`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json?.success && json.data) setWorkload(json.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [data]);

  return (
    <section aria-label="Mentoring requests" className={className}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="AI Mentoring Requests" />
        <div className="flex flex-wrap items-center gap-2">
          {workload && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-[12px] font-medium text-ink">
              Workload: <strong>{workload.activeProjectsCount}/{workload.maxMentees}</strong> projects
              {workload.pendingRequestsCount > 0 && (
                <span className="text-muted-ink">({workload.pendingRequestsCount} pending AI)</span>
              )}{" "}
              ·{" "}
              <span className={workload.freeSlots > 0 ? "text-emerald-700 font-semibold" : "text-amber-700 font-semibold"}>
                {workload.freeSlots} free slot(s)
              </span>
            </span>
          )}
          <Link
            href="/workspace/mentor/profile"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1 text-[12px] font-semibold text-brand hover:bg-brand-soft"
          >
            <SlidersHorizontal className="size-3.5" /> Interests & Capacity
          </Link>
        </div>
      </div>

      <Card>
        {loading && !data ? (
          <div className="divide-y divide-line">
            <ListItemSkeleton withAction />
          </div>
        ) : error && !data ? (
          <ErrorState title="Could not load requests" message={error} onRetry={reload} />
        ) : data && data.length > 0 ? (
          <ul className="divide-y divide-line">
            {data.map((r) => (
              <Row key={r.id} item={r} canRespond={canRespond} onDone={reload} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={Inbox}
            title="No pending project allocations"
            description="When a startup matches your recorded interests and you have free project capacity, the AI Mentor-Matching Agent appoints you here so you can Accept or Reject."
          />
        )}
      </Card>
    </section>
  );
}
