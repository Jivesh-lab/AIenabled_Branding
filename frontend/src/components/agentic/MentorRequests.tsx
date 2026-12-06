"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { Card, SectionHeading, StatusBadge } from "@/components/shared/Surface";
import { EmptyState, ErrorState, ListItemSkeleton, Spinner } from "@/components/shared/loading/primitives";
import { friendlyThrown } from "@/lib/friendlyError";
import { AGENTIC, agenticRequest, useAgentic } from "@/lib/agentic";
import { formatLocal, MEETING_LABEL, PATHWAY_LABEL, REQUEST_LABEL } from "@/lib/mentorship";
import type { StatusTone } from "@/types/status";
import { CalendarClock, CheckCircle2, Inbox, Send, SlidersHorizontal, Users, X } from "lucide-react";

interface MentorMeeting {
  id: string;
  status: string | null;
  outcome: string;
  startUtc: string | null;
  endUtc: string | null;
  proposedStartUtc?: string | null;
  proposedEndUtc?: string | null;
  agenda: string;
  mode: string;
  location: string;
  timeZone: string;
  rescheduleCount?: number;
  pendingChange?: { startUtc: string; endUtc: string; byRole: string; reason?: string } | null;
}

interface MentorRequestItem {
  id: string;
  status: string;
  meetingStatus: string;
  pathway: "ai_recommended" | "student_selected" | "agent_outreach";
  projectId: string;
  projectTitle: string;
  domain?: string;
  stage?: string;
  description?: string;
  score?: number;
  studentName?: string;
  message?: string;
  why: string[];
  requestedExpertise?: string[];
  requestedAt: string;
  dueAt: string;
  expired: boolean;
  awaiting: "mentor" | "student" | "coordinator" | null;
  meeting: MentorMeeting | null;
  allocation: { id: string; status: string; activatedAt?: string | null } | null;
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

const OPEN = new Set(["pending", "meeting_proposed", "awaiting_confirmation"]);

function badgeFor(item: MentorRequestItem): { label: string; tone: StatusTone } {
  if (item.allocation) return { label: "Active mentee", tone: "success" };
  if (item.status === "accepted") return { label: "Awaiting coordinator", tone: "info" };
  const meeting = item.meeting?.status ? MEETING_LABEL[item.meeting.status] : null;
  if (meeting && ["awaiting_student_confirmation", "awaiting_mentor_confirmation", "reschedule_requested", "meeting_confirmed"].includes(item.meeting?.status || "")) {
    return meeting;
  }
  return REQUEST_LABEL[item.status] || { label: item.status.replace(/_/g, " "), tone: "neutral" };
}

function MeetingBox({ item }: { item: MentorRequestItem }) {
  const meeting = item.meeting;
  if (!meeting) return null;
  const confirmed = meeting.status === "meeting_confirmed" || meeting.status === "meeting_completed";
  const pending = meeting.pendingChange;
  return (
    <div className="mt-3 rounded-xl border border-line bg-canvas/50 p-3.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-ink">
        <CalendarClock className="size-3.5" /> {confirmed ? "Confirmed meeting" : "Proposed meeting"}
      </p>
      <p className="text-[13px] font-semibold text-ink">
        {confirmed ? formatLocal(meeting.startUtc) : formatLocal(meeting.proposedStartUtc || meeting.startUtc)}
      </p>
      {pending && (
        <p className="mt-1 text-[12px] font-semibold text-amber-800">
          New time proposed by {pending.byRole === "mentor" ? "you" : "the founder"}: {formatLocal(pending.startUtc)}
          {pending.reason ? ` — ${pending.reason}` : ""}
        </p>
      )}
      {(meeting.agenda || meeting.mode || meeting.location) && (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-ink">
          {meeting.mode && <span>{meeting.mode}</span>}
          {meeting.location && <span className="truncate">{meeting.location}</span>}
          {meeting.agenda && <span className="w-full">Agenda: {meeting.agenda}</span>}
        </div>
      )}
    </div>
  );
}

function Row({ item, canRespond, onDone }: { item: MentorRequestItem; canRespond: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [showProposal, setShowProposal] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [agenda, setAgenda] = useState("");
  const [place, setPlace] = useState("");
  const [proposalError, setProposalError] = useState<string | null>(null);

  const badge = badgeFor(item);
  const canPropose = OPEN.has(item.status) && !item.meeting;
  const canAnswerChange =
    item.meeting?.status === "awaiting_mentor_confirmation" ||
    (item.meeting?.status === "reschedule_requested" && item.meeting?.pendingChange?.byRole === "student");
  const canReschedule = Boolean(item.meeting) && !item.allocation && !["cancelled", "declined", "withdrawn", "timed_out"].includes(item.status);

  async function post(path: string, json: Record<string, unknown>, successFallback: string) {
    setBusy(path);
    try {
      const res = await agenticRequest<{ message: string }>(`${AGENTIC}/mentor/requests/${item.id}/${path}`, { method: "POST", json });
      toast.success(res.message || successFallback);
      setShowProposal(false);
      setShowReschedule(false);
      setStartLocal("");
      setEndLocal("");
      setAgenda("");
      setPlace("");
      setReason("");
      onDone();
    } catch (error) {
      toast.error(friendlyThrown(error, "We could not record that. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  function isoRange(): { startUtc: string; endUtc: string } | null {
    const start = new Date(startLocal);
    const end = new Date(endLocal);
    if (!startLocal || !endLocal || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setProposalError("Choose a start and end time.");
      return null;
    }
    if (end <= start) {
      setProposalError("The meeting must end after it starts.");
      return null;
    }
    const minutes = (end.getTime() - start.getTime()) / 60_000;
    if (minutes < 5 || minutes > 480) {
      setProposalError("A meeting must last between 5 minutes and 8 hours.");
      return null;
    }
    setProposalError(null);
    return { startUtc: start.toISOString(), endUtc: end.toISOString() };
  }

  function submitProposal() {
    const range = isoRange();
    if (!range) return;
    void post("propose-meeting", { ...range, agenda: agenda.trim(), mode: "Online", location: place.trim() }, "Your proposed meeting was sent to the founder.");
  }

  function submitReschedule() {
    const range = isoRange();
    if (!range) return;
    void post("reschedule", { ...range, reason: reason.trim() }, "The new time was sent to the founder.");
  }

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={badge.label} tone={badge.tone} />
        <span className="text-[14px] font-semibold text-ink">{item.projectTitle}</span>
        {item.domain && <span className="text-[12px] text-muted-ink">{item.domain}{item.stage ? ` · ${item.stage}` : ""}</span>}
        <span className="ml-auto rounded border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-ink">
          {PATHWAY_LABEL[item.pathway] || "Mentor request"}
        </span>
        {typeof item.score === "number" && item.score > 0 && (
          <span className="rounded-full border border-brand/20 bg-brand-soft px-2.5 py-0.5 text-[11px] font-semibold text-brand">
            AI Fit: {item.score}/100
          </span>
        )}
      </div>

      <p className="mt-1 text-[12.5px] text-muted-ink">
        {item.studentName ? `${item.studentName} · ` : ""}Requested {formatLocal(item.requestedAt)}
      </p>
      {item.description && <p className="mt-1 text-[13px] text-muted-ink">{item.description}</p>}
      {item.message && <p className="mt-1 rounded-lg bg-canvas/60 px-2.5 py-2 text-[12.5px] text-ink">“{item.message}”</p>}
      {item.why.length > 0 && <p className="mt-1 text-[12.5px] text-ink"><span className="font-medium">Why you: </span>{item.why[0]}</p>}

      {item.allocation && (
        <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
          <Users className="mr-1 inline size-3.5" /> Active mentee since {formatLocal(item.allocation.activatedAt)}.
        </p>
      )}

      {item.awaiting === "student" && !item.allocation && (
        <p className="mt-2 text-[12.5px] text-muted-ink">Waiting for the founder to confirm the meeting you proposed.</p>
      )}
      {item.awaiting === "coordinator" && (
        <p className="mt-2 text-[12.5px] text-muted-ink">The meeting is confirmed. The faculty coordinator is reviewing the allocation.</p>
      )}
      {item.status === "pending" && !item.expired && !item.meeting && (
        <p className="mt-2 text-[12.5px] text-muted-ink">This request is waiting for you to propose a first meeting.</p>
      )}
      {item.expired && item.status === "pending" && (
        <p className="mt-2 text-[12.5px] text-muted-ink">This request has expired.</p>
      )}

      <MeetingBox item={item} />

      {showProposal && (
        <div className="mt-3 rounded-xl border border-brand/25 bg-brand-soft/40 p-3.5">
          <p className="text-[12.5px] font-bold text-ink">Propose a first meeting</p>
          <p className="mt-0.5 text-[11.5px] text-muted-ink">The founder must confirm this time. Nothing is allocated until they do and the coordinator approves it.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-[11.5px] font-semibold text-ink">
              Start
              <input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
            </label>
            <label className="text-[11.5px] font-semibold text-ink">
              End
              <input type="datetime-local" value={endLocal} onChange={(e) => setEndLocal(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
            </label>
          </div>
          <label className="mt-2 block text-[11.5px] font-semibold text-ink">
            Agenda (optional)
            <input value={agenda} onChange={(e) => setAgenda(e.target.value)} maxLength={2000} placeholder="What will you cover in the first session?" className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
          </label>
          <label className="mt-2 block text-[11.5px] font-semibold text-ink">
            Meeting link or location (optional)
            <input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={500} placeholder="Video link or room" className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
          </label>
          {proposalError && <p className="mt-1.5 text-[11.5px] font-semibold text-rose-700">{proposalError}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setShowProposal(false)} disabled={busy !== null} className="h-9 rounded-lg border border-line bg-white px-3 text-[12.5px] font-semibold text-ink">Cancel</button>
            <button type="button" onClick={submitProposal} disabled={busy !== null} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[12.5px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60">
              {busy === "propose-meeting" ? <Spinner className="size-4" /> : <Send className="size-3.5" />} Send proposal
            </button>
          </div>
        </div>
      )}

      {showReschedule && (
        <div className="mt-3 rounded-xl border border-brand/25 bg-brand-soft/40 p-3.5">
          <p className="text-[12.5px] font-bold text-ink">Propose another time</p>
          <p className="mt-0.5 text-[11.5px] text-muted-ink">The confirmed time stays in place until the founder accepts the change.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-[11.5px] font-semibold text-ink">
              New start
              <input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
            </label>
            <label className="text-[11.5px] font-semibold text-ink">
              New end
              <input type="datetime-local" value={endLocal} onChange={(e) => setEndLocal(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
            </label>
          </div>
          <label className="mt-2 block text-[11.5px] font-semibold text-ink">
            Reason (optional)
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
          </label>
          {proposalError && <p className="mt-1.5 text-[11.5px] font-semibold text-rose-700">{proposalError}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setShowReschedule(false)} disabled={busy !== null} className="h-9 rounded-lg border border-line bg-white px-3 text-[12.5px] font-semibold text-ink">Cancel</button>
            <button type="button" onClick={submitReschedule} disabled={busy !== null} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[12.5px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60">
              {busy === "reschedule" ? <Spinner className="size-4" /> : <CalendarClock className="size-4" />} Send new time
            </button>
          </div>
        </div>
      )}

      {canRespond && !item.allocation && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {canPropose && !item.expired && (
            <button type="button" disabled={busy !== null} onClick={() => { setShowProposal((v) => !v); setShowReschedule(false); setProposalError(null); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60">
              <CalendarClock className="size-4" /> Propose meeting
            </button>
          )}
          {canAnswerChange && (
            <>
              <button type="button" disabled={busy !== null} onClick={() => void post("confirm", {}, "Meeting confirmed.")} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60">
                {busy === "confirm" ? <Spinner className="size-4" /> : <CheckCircle2 className="size-4" />} Confirm new time
              </button>
              <button type="button" disabled={busy !== null} onClick={() => { setShowReschedule((v) => !v); setShowProposal(false); setProposalError(null); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink hover:border-brand/40 disabled:opacity-60">
                Propose another time
              </button>
            </>
          )}
          {canReschedule && !canAnswerChange && !showReschedule && (
            <button type="button" disabled={busy !== null} onClick={() => { setShowReschedule(true); setShowProposal(false); setProposalError(null); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink hover:border-brand/40 disabled:opacity-60">
              <CalendarClock className="size-4" /> Reschedule
            </button>
          )}
          {OPEN.has(item.status) && (
            <div className="flex flex-1 items-center gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Reason (optional)" className="h-9 min-w-[160px] flex-1 rounded-lg border border-line bg-white px-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" />
              <button type="button" disabled={busy !== null} onClick={() => void post("decline", { reason: reason.trim() }, "Request declined.")} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink hover:border-rose-300 hover:text-rose-700 disabled:opacity-60">
                {busy === "decline" ? <Spinner className="size-4" /> : <X className="size-4" />} Decline
              </button>
            </div>
          )}
        </div>
      )}

      {OPEN.has(item.status) && (
        <p className="mt-2 text-[11.5px] text-muted-ink">Respond by {formatLocal(item.dueAt)}. If you do not, the founder is told and can choose another mentor.</p>
      )}
    </li>
  );
}

/** Incoming mentorship requests. A mentor must propose a meeting; accepting alone never allocates. */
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
        <SectionHeading title="Mentoring requests" subtitle="Propose a first meeting to accept. The founder confirms it, then the coordinator approves the allocation." />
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
            title="No requests right now"
            description="When a founder requests you through the AI recommendations or the mentor directory, the request appears here. Propose a meeting to accept it — a request is not an allocation until the founder confirms and the coordinator approves."
          />
        )}
      </Card>
    </section>
  );
}
