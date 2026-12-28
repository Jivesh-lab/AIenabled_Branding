"use client";

import { Card, SectionHeading, StatusBadge } from "@/components/shared/Surface";
import { EmptyState, ErrorState, ListItemSkeleton } from "@/components/shared/loading/primitives";
import { AGENTIC, useAgentic } from "@/lib/agentic";
import { Users } from "lucide-react";

interface MentorWorkloadItem {
  id: string;
  name: string;
  email: string;
  organization: string;
  designation: string;
  interests: string[];
  expertise: string[];
  stages: string[];
  availability: "available" | "unavailable";
  maxMentees: number;
  activeProjectsCount: number;
  pendingRequestsCount: number;
  currentLoad: number;
  freeSlots: number;
}

export default function MentorWorkloadPanel({ className }: { className?: string }) {
  const { data, error, loading, reload } = useAgentic<MentorWorkloadItem[]>(`${AGENTIC}/mentors/workload`, {
    refreshMs: 30000,
  });

  return (
    <section aria-label="Mentor workload and interests" className={className}>
      <SectionHeading
        title="Mentor Workload & Interests (AI Allocation Queue)"
        subtitle="Sorted by lowest project load first. AI appoints matching mentors with fewer allocated projects."
      />
      <Card className="mt-3">
        {loading && !data ? (
          <div className="divide-y divide-line">
            <ListItemSkeleton />
            <ListItemSkeleton />
          </div>
        ) : error && !data ? (
          <ErrorState title="Could not load mentor workload" message={error} onRetry={reload} />
        ) : data && data.length > 0 ? (
          <ul className="divide-y divide-line">
            {data.map((m) => (
              <li key={m.id} className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-ink">{m.name}</span>
                    <StatusBadge
                      label={
                        m.availability === "unavailable"
                          ? "Unavailable"
                          : m.freeSlots === 0
                          ? "At Capacity"
                          : `${m.freeSlots} slot(s) free`
                      }
                      tone={m.availability === "unavailable" ? "neutral" : m.freeSlots === 0 ? "attention" : "success"}
                    />
                    {m.organization && <span className="text-[12px] text-muted-ink">{m.organization}</span>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.interests.map((tag) => (
                      <span
                        key={`i-${tag}`}
                        className="rounded-full border border-brand-cyan/30 bg-brand-cyan-soft px-2 py-0.5 text-[10.5px] font-semibold text-brand-cyan-ink"
                      >
                        Interest: {tag}
                      </span>
                    ))}
                    {m.expertise.map((tag) => (
                      <span
                        key={`e-${tag}`}
                        className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-muted-ink"
                      >
                        {tag}
                      </span>
                    ))}
                    {m.interests.length === 0 && m.expertise.length === 0 && (
                      <span className="text-[11px] italic text-muted-ink">No interests set yet</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-4 text-xs tabular-nums">
                  <div className="text-right">
                    <div className="font-bold text-ink">
                      {m.activeProjectsCount} / {m.maxMentees}
                    </div>
                    <div className="text-[10.5px] text-muted-ink">Active projects</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-brand">{m.pendingRequestsCount}</div>
                    <div className="text-[10.5px] text-muted-ink">Pending AI</div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Users} title="No mentors available" description="Active mentor accounts and their interests will appear here." />
        )}
      </Card>
    </section>
  );
}
