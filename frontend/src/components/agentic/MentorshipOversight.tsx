"use client";

import { useEffect, useState } from "react";
import { Card, SectionHeading, StatusBadge } from "@/components/shared/Surface";
import { ListItemSkeleton } from "@/components/shared/loading/primitives";
import { formatLocal, MEETING_LABEL, PATHWAY_LABEL, REQUEST_LABEL, type MentorshipMetrics } from "@/lib/mentorship";
import type { StatusTone } from "@/types/status";
import { Handshake } from "lucide-react";

interface CentreEngagement {
  id: string;
  projectTitle: string;
  pathway: string;
  status: string;
  meetingStatus: string;
  mentor: { id: string; name: string };
  student: { id: string | null; name: string };
  requestedAt: string;
  awaiting: string | null;
  meeting: { status: string | null; startUtc: string | null; proposedStartUtc: string | null } | null;
  allocation: { id: string; status: string } | null;
}

function badge(item: CentreEngagement): { label: string; tone: StatusTone } {
  if (item.allocation) return { label: "Allocated", tone: "success" };
  if (item.status === "accepted") return { label: "Awaiting coordinator", tone: "info" };
  const meeting = item.meeting?.status ? MEETING_LABEL[item.meeting.status] : null;
  if (meeting) return meeting;
  return REQUEST_LABEL[item.status] || { label: item.status.replace(/_/g, " "), tone: "neutral" };
}

/** Centre-wide two-pathway mentorship metrics for the admin dashboard. Read-only oversight. */
export default function MentorshipOversight({ className }: { className?: string }) {
  const [metrics, setMetrics] = useState<MentorshipMetrics | null>(null);
  const [rows, setRows] = useState<CentreEngagement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const [metricsRes, rowsRes] = await Promise.all([
          fetch("/api/backend/faculty/mentor-workflow/metrics", { cache: "no-store" }),
          fetch("/api/backend/faculty/mentor-requests", { cache: "no-store" }),
        ]);
        const metricsBody = metricsRes.ok ? await metricsRes.json() : null;
        const rowsBody = rowsRes.ok ? await rowsRes.json() : null;
        if (!alive) return;
        setMetrics(metricsBody?.data || null);
        setRows(Array.isArray(rowsBody?.data) ? rowsBody.data : []);
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section aria-label="Mentorship workflow" className={className}>
      <SectionHeading title="Mentorship workflow" subtitle="Request → meeting → confirmation → coordinator approval → active allocation." />
      <Card className="p-4">
        {loading ? (
          <div className="divide-y divide-line">
            <ListItemSkeleton withAction />
            <ListItemSkeleton withAction />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-8">
              {[
                { label: "Requests", value: metrics?.total ?? 0 },
                { label: "With mentor", value: metrics?.awaitingMentor ?? 0 },
                { label: "With founder", value: metrics?.awaitingStudent ?? 0 },
                { label: "With coordinator", value: metrics?.awaitingCoordinator ?? 0 },
                { label: "Active mentors", value: metrics?.activeAllocations ?? 0 },
                { label: "Confirmed meetings", value: metrics?.confirmedMeetings ?? 0 },
                { label: "Declined", value: metrics?.declined ?? 0 },
                { label: "Conversion", value: `${metrics?.conversionRate ?? 0}%` },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-line bg-white p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted-ink">{stat.label}</p>
                  <p className="mt-0.5 text-[20px] font-black leading-tight text-ink tabular-nums">{stat.value}</p>
                </div>
              ))}
            </div>

            {rows.length === 0 ? (
              <div className="mt-4 flex flex-col items-center gap-1 rounded-xl border border-dashed border-line p-6 text-center">
                <Handshake className="size-6 text-muted-ink" />
                <p className="text-[13px] font-semibold text-ink">No mentorship engagements yet</p>
                <p className="text-[12px] text-muted-ink">When founders request mentors, the whole lifecycle is visible here.</p>
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-[12px]">
                  <thead className="border-b border-line text-[10.5px] uppercase tracking-wide text-muted-ink">
                    <tr>
                      <th className="py-2 pr-3 font-bold">Startup</th>
                      <th className="py-2 pr-3 font-bold">Founder → Mentor</th>
                      <th className="py-2 pr-3 font-bold">Pathway</th>
                      <th className="py-2 pr-3 font-bold">State</th>
                      <th className="py-2 pr-3 font-bold">Meeting</th>
                      <th className="py-2 font-bold">Awaiting</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.slice(0, 8).map((item) => {
                      const state = badge(item);
                      const meetingTime = item.meeting?.status === "meeting_confirmed" ? item.meeting.startUtc : item.meeting?.proposedStartUtc || item.meeting?.startUtc;
                      return (
                        <tr key={item.id}>
                          <td className="py-2 pr-3 font-semibold text-ink">{item.projectTitle}</td>
                          <td className="py-2 pr-3 text-muted-ink">{item.student?.name || "Founder"} → {item.mentor?.name || "Mentor"}</td>
                          <td className="py-2 pr-3 text-muted-ink">{PATHWAY_LABEL[item.pathway] || item.pathway}</td>
                          <td className="py-2 pr-3"><StatusBadge label={state.label} tone={state.tone} /></td>
                          <td className="py-2 pr-3 text-muted-ink">{meetingTime ? formatLocal(meetingTime) : "Not proposed"}</td>
                          <td className="py-2 capitalize text-muted-ink">{item.awaiting || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>
    </section>
  );
}
