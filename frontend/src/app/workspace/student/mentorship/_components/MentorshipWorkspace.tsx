"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Card, EmptyState as SurfaceEmpty, ProgressBar, StatusBadge } from "@/components/shared/Surface";
import { ErrorState, ListItemSkeleton, Spinner } from "@/components/shared/loading/primitives";
import {
  Brain,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  MapPin,
  Search,
  Send,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  MENTORSHIP_API,
  PATHWAY_LABEL,
  canCancelRequest,
  canStudentConfirm,
  formatLocal,
  requestBadge,
  type MentorProfile,
  type MentorRecommendation,
  type MentorshipRequest,
} from "@/lib/mentorship";

interface MentorshipProject {
  id: string;
  title: string;
  domain: string;
  stage: string;
  hasMentor: boolean;
  mentorName: string | null;
}

interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<ApiEnvelope<T>> {
  const response = await fetch(`${MENTORSHIP_API}${path}`, {
    cache: "no-store",
    ...init,
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const body = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok || !body || body.success === false) {
    throw new Error(body?.message || "Something went wrong. Please try again.");
  }
  return body;
}

type Tab = "recommended" | "browse" | "requests";

const TABS: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: "recommended", label: "AI recommended", icon: Sparkles },
  { id: "browse", label: "Browse all mentors", icon: Users },
  { id: "requests", label: "My mentor requests", icon: CalendarDays },
];

function pathLabel(pathway: string): string {
  return PATHWAY_LABEL[pathway] || "Mentor";
}

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-[13px] font-bold text-brand-deep">
      {initials || "M"}
    </span>
  );
}

function MentorCard({
  mentor,
  score,
  reasons,
  pathway,
  disabled,
  disabledReason,
  onRequest,
}: {
  mentor: MentorProfile;
  score?: number;
  reasons?: string[];
  pathway: "ai_recommended" | "student_selected";
  disabled?: boolean;
  disabledReason?: string;
  onRequest: () => void;
}) {
  return (
    <Card className="flex h-full flex-col p-5">
      <div className="flex items-start gap-3">
        <Avatar name={mentor.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-bold text-ink">{mentor.name}</h3>
            {typeof score === "number" && (
              <span className="inline-flex items-center gap-1 rounded-md border border-brand/25 bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-deep">
                <Sparkles className="size-3" /> {score}/100 match
              </span>
            )}
          </div>
          <p className="text-[12.5px] text-muted-ink">
            {mentor.role}
            {mentor.organization ? ` · ${mentor.organization}` : ""}
          </p>
          <p className="mt-0.5 text-[11.5px] font-medium text-emerald-700">
            {mentor.availability === "available"
              ? `${mentor.freeSlots} mentoring slot${mentor.freeSlots === 1 ? "" : "s"} free`
              : mentor.availability === "full"
                ? "At capacity right now"
                : "Not accepting new startups"}
          </p>
        </div>
      </div>

      {mentor.bio && <p className="mt-3 line-clamp-3 text-[12.5px] leading-relaxed text-muted-ink">{mentor.bio}</p>}

      {mentor.expertise.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {mentor.expertise.slice(0, 6).map((item) => (
            <span key={item} className="rounded border border-line bg-canvas px-2 py-0.5 text-[10.5px] font-semibold text-ink">
              {item}
            </span>
          ))}
        </div>
      )}

      {reasons && reasons.length > 0 && (
        <ul className="mt-3 space-y-1">
          {reasons.slice(0, 3).map((reason) => (
            <li key={reason} className="flex items-start gap-1.5 text-[12px] text-muted-ink">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
              {reason}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto pt-4">
        <button
          type="button"
          onClick={onRequest}
          disabled={disabled}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand px-3 text-[13px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          <Send className="size-3.5" />
          {disabled && disabledReason ? disabledReason : "Request mentorship"}
        </button>
      </div>
    </Card>
  );
}

function MeetingDetails({ request }: { request: MentorshipRequest }) {
  const meeting = request.meeting;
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
          New time proposed by {pending.byRole === "student" ? "you" : "the mentor"}: {formatLocal(pending.startUtc)}
          {pending.reason ? ` — ${pending.reason}` : ""}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-ink">
        {meeting.mode && <span className="inline-flex items-center gap-1"><MapPin className="size-3" /> {meeting.mode}</span>}
        {meeting.location && <span className="truncate">{meeting.location}</span>}
        {meeting.agenda && <span className="w-full">Agenda: {meeting.agenda}</span>}
      </div>
    </div>
  );
}

function Timeline({ request }: { request: MentorshipRequest }) {
  const [open, setOpen] = useState(false);
  if (!request.timeline?.length) return null;
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-brand hover:text-brand-hover"
      >
        <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        {open ? "Hide" : "Show"} activity ({request.timeline.length})
      </button>
      {open && (
        <ol className="mt-2 space-y-1.5 border-l border-line pl-3">
          {request.timeline.map((entry, i) => (
            <li key={`${entry.at}-${i}`} className="text-[11.5px] text-muted-ink">
              <span className="font-semibold text-ink">{entry.action.replace(/[._]/g, " ")}</span>
              <span> · {formatLocal(entry.at)}</span>
              {entry.note ? <span> — {entry.note}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function RequestCard({
  request,
  busy,
  onConfirm,
  onCancel,
  onReschedule,
}: {
  request: MentorshipRequest;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onReschedule: () => void;
}) {
  const badge = requestBadge(request);
  const awaitingYou = request.awaiting === "student";
  const awaitingCoordinator = request.awaiting === "coordinator";
  const canReschedule = Boolean(request.meeting) && !request.allocation && !["cancelled", "declined", "withdrawn", "timed_out"].includes(request.status);

  return (
    <li className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={badge.label} tone={badge.tone} />
        <span className="text-[14px] font-bold text-ink">{request.mentor.name || "Mentor"}</span>
        <span className="text-[12px] text-muted-ink">for {request.projectTitle}</span>
        <span className="ml-auto rounded border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-ink">
          {pathLabel(request.pathway)}
        </span>
      </div>

      {request.allocation && (
        <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
          Your mentor is confirmed. The first meeting is on {formatLocal(request.meeting?.startUtc)}.
        </p>
      )}

      {!request.allocation && awaitingYou && (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] font-semibold text-amber-800">
          Action needed: the mentor proposed a meeting. Confirm it or ask for another time.
        </p>
      )}

      {!request.allocation && awaitingCoordinator && (
        <p className="mt-2 rounded-lg border border-line bg-canvas px-3 py-2 text-[12.5px] text-muted-ink">
          The meeting is confirmed. Your faculty coordinator has been asked to approve the formal mentor allocation.
        </p>
      )}

      {request.status === "pending" && (
        <p className="mt-2 text-[12.5px] text-muted-ink">
          Waiting for {request.mentor.name || "the mentor"} to propose a first meeting.
        </p>
      )}

      {request.status === "declined" && (
        <p className="mt-2 text-[12.5px] text-muted-ink">
          This mentor could not take the request. Choose another mentor from the recommendations.
        </p>
      )}

      {request.message && <p className="mt-2 line-clamp-2 text-[12.5px] text-muted-ink">Your message: “{request.message}”</p>}

      <MeetingDetails request={request} />

      {(awaitingYou || canReschedule) && !request.allocation && !["cancelled", "declined", "withdrawn", "timed_out"].includes(request.status) ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {canStudentConfirm(request) && (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {busy ? <Spinner className="size-4" /> : <CheckCircle2 className="size-4" />} Confirm meeting
            </button>
          )}
          {canReschedule && (
            <button
              type="button"
              disabled={busy}
              onClick={onReschedule}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink hover:border-brand/40 disabled:opacity-60"
            >
              <CalendarClock className="size-4" /> Propose another time
            </button>
          )}
          {canCancelRequest(request) && (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-muted-ink hover:border-rose-300 hover:text-rose-700 disabled:opacity-60"
            >
              <X className="size-4" /> Cancel request
            </button>
          )}
          {request.dueAt && ["pending", "meeting_proposed", "awaiting_confirmation"].includes(request.status) && (
            <span className="text-[11.5px] text-muted-ink">Respond by {formatLocal(request.dueAt)}</span>
          )}
        </div>
      ) : null}

      <Timeline request={request} />
    </li>
  );
}

export default function MentorshipWorkspace() {
  const [projects, setProjects] = useState<MentorshipProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [tab, setTab] = useState<Tab>("recommended");
  const [requests, setRequests] = useState<MentorshipRequest[]>([]);
  const [directory, setDirectory] = useState<MentorProfile[]>([]);
  const [recommendations, setRecommendations] = useState<MentorRecommendation[]>([]);
  const [belowThreshold, setBelowThreshold] = useState<MentorRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requestTarget, setRequestTarget] = useState<{ mentor: MentorProfile; pathway: "ai_recommended" | "student_selected" } | null>(null);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<MentorshipRequest | null>(null);
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [rescheduleReason, setRescheduleReason] = useState("");

  const selectedProject = useMemo(() => projects.find((p) => p.id === projectId) || null, [projects, projectId]);

  const loadCore = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [projectRes, requestRes, directoryRes] = await Promise.all([
        api<MentorshipProject[]>("/student/mentorship-projects"),
        api<MentorshipRequest[]>("/student/mentor-requests"),
        api<MentorProfile[]>("/student/mentor-directory"),
      ]);
      setProjects(projectRes.data);
      setRequests(requestRes.data);
      setDirectory(directoryRes.data);
      setProjectId((current) => {
        if (current && projectRes.data.some((p) => p.id === current)) return current;
        return projectRes.data.find((p) => !p.hasMentor)?.id || projectRes.data[0]?.id || "";
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "We could not load your mentorship workspace.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCore();
  }, [loadCore]);

  const loadRecommendations = useCallback(async (targetProjectId: string) => {
    if (!targetProjectId) {
      setRecommendations([]);
      setBelowThreshold([]);
      return;
    }
    setRecommendationLoading(true);
    try {
      const res = await api<{ candidates: MentorRecommendation[]; belowThreshold: MentorRecommendation[] }>(
        `/student/mentor-recommendations?projectId=${encodeURIComponent(targetProjectId)}`
      );
      setRecommendations(res.data.candidates || []);
      setBelowThreshold(res.data.belowThreshold || []);
    } catch (err) {
      setRecommendations([]);
      setBelowThreshold([]);
      toast.error(err instanceof Error ? err.message : "We could not load mentor recommendations.");
    } finally {
      setRecommendationLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecommendations(projectId);
  }, [projectId, loadRecommendations]);

  const reloadRequests = useCallback(async () => {
    try {
      const res = await api<MentorshipRequest[]>("/student/mentor-requests");
      setRequests(res.data);
    } catch {
      // The action already succeeded; a refresh failure should not claim otherwise.
    }
  }, []);

  const activeMentorIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of requests) {
      if (r.projectId === projectId && ["pending", "meeting_proposed", "awaiting_confirmation", "accepted"].includes(r.status)) {
        set.add(r.mentor.id);
      }
    }
    return set;
  }, [requests, projectId]);

  const filteredDirectory = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return directory;
    return directory.filter((m) =>
      [m.name, m.organization, m.bio, m.role, ...(m.expertise || [])].filter(Boolean).join(" ").toLowerCase().includes(query)
    );
  }, [directory, search]);

  function openRequest(mentor: MentorProfile, pathway: "ai_recommended" | "student_selected") {
    if (!selectedProject) {
      toast.error("Select a startup first.");
      return;
    }
    if (selectedProject.hasMentor) {
      toast.error("This startup already has a confirmed mentor.");
      return;
    }
    setMessage("");
    setRequestTarget({ mentor, pathway });
  }

  async function submitRequest() {
    if (!requestTarget || !selectedProject) return;
    setSubmitting(true);
    try {
      const res = await api(`/student/mentor-requests`, {
        method: "POST",
        json: {
          projectId: selectedProject.id,
          mentorUserId: requestTarget.mentor.id,
          pathway: requestTarget.pathway,
          message: message.trim(),
          requestedExpertise: requestTarget.mentor.expertise,
        },
      });
      toast.success(res.message || "Your mentorship request was sent.");
      setRequestTarget(null);
      setMessage("");
      setTab("requests");
      await reloadRequests();
      await loadRecommendations(selectedProject.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "We could not send the request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function act(requestId: string, path: string, body?: Record<string, unknown>, successFallback = "Updated.") {
    setBusyId(requestId);
    try {
      const res = await api(`/student/mentor-requests/${requestId}/${path}`, { method: "POST", json: body || {} });
      toast.success(res.message || successFallback);
      await reloadRequests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "We could not update the request.");
    } finally {
      setBusyId(null);
    }
  }

  function openReschedule(request: MentorshipRequest) {
    setRescheduleTarget(request);
    setRescheduleReason("");
    setStartLocal("");
    setEndLocal("");
  }

  async function submitReschedule() {
    if (!rescheduleTarget) return;
    const start = new Date(startLocal);
    const end = new Date(endLocal);
    if (!startLocal || !endLocal || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      toast.error("Choose a start and end time.");
      return;
    }
    if (end <= start) {
      toast.error("The meeting must end after it starts.");
      return;
    }
    const id = rescheduleTarget.id;
    setBusyId(id);
    try {
      const res = await api(`/student/mentor-requests/${id}/reschedule`, {
        method: "POST",
        json: { startUtc: start.toISOString(), endUtc: end.toISOString(), reason: rescheduleReason.trim() },
      });
      toast.success(res.message || "The new time was sent to the mentor.");
      setRescheduleTarget(null);
      await reloadRequests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "We could not propose the new time.");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <Card className="divide-y divide-line">
        <ListItemSkeleton withAction />
        <ListItemSkeleton withAction />
        <ListItemSkeleton withAction />
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-6">
        <ErrorState title="Could not load mentorship" message={error} onRetry={() => void loadCore()} />
      </Card>
    );
  }

  if (!projects.length) {
    return (
      <Card>
        <div className="flex flex-col items-center gap-2 p-10 text-center">
          <Brain className="size-8 text-muted-ink" />
          <p className="text-[15px] font-bold text-ink">No startup is ready for mentorship yet</p>
          <p className="max-w-md text-[13px] text-muted-ink">
            Once your application is approved and synced to the incubation centre, you can request an AI-recommended mentor or browse the directory here.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {projects.map((project) => (
          <button
            key={project.id}
            type="button"
            onClick={() => setProjectId(project.id)}
            className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
              project.id === projectId ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand/40"
            }`}
          >
            {project.title}
            {project.hasMentor ? " · mentor confirmed" : ""}
          </button>
        ))}
      </div>

      {selectedProject?.hasMentor && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-900">
          <span className="font-bold">Confirmed mentor:</span> {selectedProject.mentorName || "Assigned"}. This startup is already matched, so new requests are disabled.
        </div>
      )}

      <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-canvas/60 p-1">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          const count = item.id === "requests" ? requests.filter((r) => ["pending", "meeting_proposed", "awaiting_confirmation", "accepted"].includes(r.status)).length : 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors ${
                active ? "bg-white text-ink shadow-xs" : "text-muted-ink hover:text-ink"
              }`}
            >
              <Icon className="size-4" />
              {item.label}
              {count > 0 && (
                <span className="rounded-full bg-brand px-1.5 text-[10px] font-bold leading-4 text-white">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      {tab === "recommended" && (
        <section aria-label="AI recommended mentors" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-bold text-ink">Mentors matched to {selectedProject?.title || "your startup"}</h2>
              <p className="text-[12.5px] text-muted-ink">Ranked on expertise overlap, stage fit and free capacity. You can still request any mentor from the directory.</p>
            </div>
            {recommendationLoading && <Spinner className="size-4 text-muted-ink" />}
          </div>

          {!recommendationLoading && recommendations.length === 0 ? (
            <Card>
              <SurfaceEmpty
                icon={Sparkles}
                title="No strong AI match right now"
                description="Try browsing all mentors and choosing one whose profile fits your startup. A request is always yours to make."
              />
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {recommendations.map((candidate) => {
                const profile = candidate.profile || {
                  id: candidate.mentorUserId,
                  name: candidate.name,
                  role: "Mentor",
                  organization: null,
                  bio: null,
                  expertise: [],
                  stages: [],
                  availability: "available" as const,
                  freeSlots: Math.max(0, candidate.capacity - candidate.load),
                };
                const already = activeMentorIds.has(profile.id);
                return (
                  <MentorCard
                    key={profile.id}
                    mentor={profile}
                    score={candidate.score}
                    reasons={candidate.reasons}
                    pathway="ai_recommended"
                    disabled={Boolean(selectedProject?.hasMentor) || already}
                    disabledReason={already ? "Request already open" : selectedProject?.hasMentor ? "Mentor already confirmed" : undefined}
                    onRequest={() => openRequest(profile, "ai_recommended")}
                  />
                );
              })}
            </div>
          )}

          {belowThreshold.length > 0 && (
            <details className="rounded-xl border border-line bg-white p-4">
              <summary className="cursor-pointer text-[12.5px] font-semibold text-ink">
                {belowThreshold.length} more mentor{belowThreshold.length === 1 ? "" : "s"} available (weaker match)
              </summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {belowThreshold.map((candidate) => {
                  const profile = candidate.profile || {
                    id: candidate.mentorUserId,
                    name: candidate.name,
                    role: "Mentor",
                    organization: null,
                    bio: null,
                    expertise: [],
                    stages: [],
                    availability: "available" as const,
                    freeSlots: Math.max(0, candidate.capacity - candidate.load),
                  };
                  const already = activeMentorIds.has(profile.id);
                  return (
                    <MentorCard
                      key={profile.id}
                      mentor={profile}
                      score={candidate.score}
                      reasons={candidate.reasons}
                      pathway="ai_recommended"
                      disabled={Boolean(selectedProject?.hasMentor) || already}
                      disabledReason={already ? "Request already open" : selectedProject?.hasMentor ? "Mentor already confirmed" : undefined}
                      onRequest={() => openRequest(profile, "ai_recommended")}
                    />
                  );
                })}
              </div>
            </details>
          )}
        </section>
      )}

      {tab === "browse" && (
        <section aria-label="Mentor directory" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-bold text-ink">Browse all mentors</h2>
            <div className="relative ml-auto w-full max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-ink" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, expertise or organisation"
                className="h-9 w-full rounded-lg border border-line bg-white pl-8 pr-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              />
            </div>
          </div>

          {filteredDirectory.length === 0 ? (
            <Card>
              <SurfaceEmpty icon={Users} title="No mentors match that search" description="Try a different name, skill or organisation." />
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredDirectory.map((mentor) => {
                const already = activeMentorIds.has(mentor.id);
                return (
                  <MentorCard
                    key={mentor.id}
                    mentor={mentor}
                    pathway="student_selected"
                    disabled={Boolean(selectedProject?.hasMentor) || already || mentor.availability !== "available"}
                    disabledReason={
                      already
                        ? "Request already open"
                        : selectedProject?.hasMentor
                          ? "Mentor already confirmed"
                          : mentor.availability === "full"
                            ? "At capacity"
                            : "Not available"
                    }
                    onRequest={() => openRequest(mentor, "student_selected")}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}

      {tab === "requests" && (
        <section aria-label="My mentor requests" className="space-y-3">
          <h2 className="text-[16px] font-bold text-ink">My mentor requests</h2>
          <Card>
            {requests.length === 0 ? (
              <SurfaceEmpty
                icon={Clock}
                title="No mentorship requests yet"
                description="Pick an AI-recommended mentor or browse the directory to send your first request. Nothing is allocated until you and the mentor confirm a meeting."
              />
            ) : (
              <ul className="divide-y divide-line">
                {requests.map((request) => (
                  <RequestCard
                    key={request.id}
                    request={request}
                    busy={busyId === request.id}
                    onConfirm={() => void act(request.id, "confirm", undefined, "Meeting confirmed.")}
                    onCancel={() => {
                      if (window.confirm("Cancel this mentorship request? The mentor will be told and no allocation will be created.")) {
                        void act(request.id, "cancel", { reason: "Withdrawn by the founder." }, "Request cancelled.");
                      }
                    }}
                    onReschedule={() => openReschedule(request)}
                  />
                ))}
              </ul>
            )}
          </Card>
        </section>
      )}

      {requestTarget && selectedProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Request mentorship">
          <Card className="w-full max-w-lg p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-ink">Request {requestTarget.mentor.name}</h3>
                <p className="mt-0.5 text-[12.5px] text-muted-ink">
                  {requestTarget.pathway === "ai_recommended" ? "AI-recommended match" : "Chosen from the directory"} for {selectedProject.title}.
                </p>
              </div>
              <button type="button" onClick={() => setRequestTarget(null)} className="rounded p-1 text-muted-ink hover:bg-canvas" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-line bg-canvas/60 p-3 text-[12px] text-muted-ink">
              The mentor will propose the first meeting. Nothing is allocated until you confirm that meeting and the faculty coordinator approves it.
            </div>

            <label className="mt-3 block text-[12px] font-semibold text-ink" htmlFor="mentorship-message">
              Message to the mentor (optional)
            </label>
            <textarea
              id="mentorship-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="What would you like help with? Share the startup context that matters most."
              className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setRequestTarget(null)} disabled={submitting} className="h-9 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink hover:border-line">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitRequest()}
                disabled={submitting}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
              >
                {submitting ? <Spinner className="size-4" /> : <Send className="size-3.5" />} Send request
              </button>
            </div>
          </Card>
        </div>
      )}

      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Propose a new meeting time">
          <Card className="w-full max-w-lg p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-ink">Propose another time</h3>
                <p className="mt-0.5 text-[12.5px] text-muted-ink">
                  The confirmed time stays in place until {rescheduleTarget.mentor.name || "the mentor"} accepts the change.
                </p>
              </div>
              <button type="button" onClick={() => setRescheduleTarget(null)} className="rounded p-1 text-muted-ink hover:bg-canvas" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-[12px] font-semibold text-ink">
                New start
                <input
                  type="datetime-local"
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                />
              </label>
              <label className="text-[12px] font-semibold text-ink">
                New end
                <input
                  type="datetime-local"
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                />
              </label>
            </div>

            <label className="mt-3 block text-[12px] font-semibold text-ink" htmlFor="reschedule-reason">
              Reason (optional)
            </label>
            <input
              id="reschedule-reason"
              value={rescheduleReason}
              onChange={(e) => setRescheduleReason(e.target.value)}
              maxLength={500}
              placeholder="A short note for the mentor"
              className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            />

            <p className="mt-2 text-[11.5px] text-muted-ink">Times are shown and entered in your own timezone; the server stores them in UTC.</p>

            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setRescheduleTarget(null)} disabled={busyId === rescheduleTarget.id} className="h-9 rounded-lg border border-line bg-white px-3 text-[13px] font-semibold text-ink">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitReschedule()}
                disabled={busyId === rescheduleTarget.id}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
              >
                {busyId === rescheduleTarget.id ? <Spinner className="size-4" /> : <CalendarClock className="size-4" />} Send new time
              </button>
            </div>
          </Card>
        </div>
      )}

      <ProgressBar value={requests.some((r) => r.allocation) ? 100 : requests.some((r) => r.status === "accepted") ? 75 : requests.some((r) => r.meeting) ? 50 : requests.length ? 25 : 5} label="Mentorship progress" />
    </div>
  );
}
