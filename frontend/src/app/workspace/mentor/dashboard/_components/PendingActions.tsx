"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircleIcon, ClipboardDocumentListIcon, PlusIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { cleanName } from "@/lib/displayName";
import { formatShortDate } from "@/lib/formatDate";
import { useApiList } from "@/lib/useApiList";
import PanelCard, { PanelMessage } from "@/components/shared/PanelCard";
import { PanelRowsSkeleton } from "./DashboardSkeleton";

interface TaskItem {
  id: string;
  title: string;
  projectId: string;
  startup: string;
  assignedTo: string;
  assignedRole: string;
  due?: string;
  high: boolean;
  status: string;
}

interface TaskRecord {
  id?: string;
  _id?: string;
  title?: string;
  projectId?: string;
  projectTitle?: string;
  assignedTo?: string;
  assignedStudent?: string;
  assignedRole?: string;
  dueDate?: string;
  priority?: string;
  status?: string;
}

interface ProjectOption {
  id: string;
  title: string;
  leadStudent?: string;
}

function toItems(records: unknown[]): TaskItem[] {
  return (records as TaskRecord[]).map((t, i) => ({
    id: t.id || t._id || `task-${i}`,
    title: t.title || "Pending task",
    projectId: t.projectId || "",
    startup: t.projectTitle || cleanName(t.assignedStudent || "Cohort project"),
    assignedTo: cleanName(t.assignedTo || "Team"),
    assignedRole: t.assignedRole || "student",
    due: formatShortDate(t.dueDate),
    high: t.priority === "High",
    status: t.status || "Pending",
  }));
}

function toProjectOptions(records: unknown[]): ProjectOption[] {
  return (records as { id?: string; title?: string; leadStudent?: string }[])
    .filter((p) => p.id && p.title)
    .map((p) => ({
      id: String(p.id),
      title: String(p.title),
      leadStudent: p.leadStudent ? cleanName(p.leadStudent) : undefined,
    }));
}

export default function PendingActions() {
  const { items, loading, failed, reload } = useApiList("/api/faculty/tasks", toItems);
  const { items: projects } = useApiList("/api/faculty/projects", toProjectOptions);

  const [tab, setTab] = useState<"open" | "completed" | "all">("open");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);

  const [projectId, setProjectId] = useState("");
  const [title, setTitle] = useState("");
  const [assignedRole, setAssignedRole] = useState<"student" | "mentor">("student");
  const [priority, setPriority] = useState<"High" | "Medium" | "Low">("Medium");
  const [dueDate, setDueDate] = useState("2026-12-20");
  const [description, setDescription] = useState("");

  const openItems = items.filter((t) => t.status !== "Completed");
  const completedItems = items.filter((t) => t.status === "Completed");
  const visible = tab === "open" ? openItems : tab === "completed" ? completedItems : items;

  async function toggleStatus(task: TaskItem) {
    const nextStatus = task.status === "Completed" ? "Pending" : "Completed";
    setBusyId(task.id);
    try {
      const res = await fetch(`/api/faculty/tasks/${encodeURIComponent(task.id)}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        toast.error(json?.message || "Could not update task status.");
        return;
      }
      toast.success(nextStatus === "Completed" ? `Completed: ${task.title}` : `Reopened: ${task.title}`);
      await reload();
    } catch {
      toast.error("Failed to update task status.");
    } finally {
      setBusyId(null);
    }
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    const selectedProj = projectId || projects[0]?.id || "";
    if (!selectedProj) {
      toast.error("No assigned startup found to attach this task to.");
      return;
    }
    if (!title.trim()) {
      toast.error("Enter a task title.");
      return;
    }
    const projMeta = projects.find((p) => p.id === selectedProj);
    setCreating(true);
    try {
      const res = await fetch("/api/faculty/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: selectedProj,
          title: title.trim(),
          assignedRole,
          assignedTo: assignedRole === "student" ? projMeta?.leadStudent || "Student Founder" : "Mentor Review",
          priority,
          dueDate: dueDate || "2026-12-20",
          description: description.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        toast.error(json?.message || "Could not create mentor task.");
        return;
      }
      toast.success("Mentor task assigned", { description: `${title.trim()} (${projMeta?.title || selectedProj})` });
      setTitle("");
      setDescription("");
      setShowForm(false);
      await reload();
    } catch {
      toast.error("Network error while creating task.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <PanelCard
      title="Mentor Tasks & Action Items"
      count={loading || failed ? undefined : openItems.length}
      description="Track your mentorship tasks and assign milestones to founders."
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-1" role="tablist" aria-label="Task filter">
          {(["open", "completed", "all"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition-colors",
                tab === key ? "bg-brand-soft font-semibold text-brand" : "text-muted-ink hover:bg-nav-hover hover:text-ink"
              )}
            >
              {key} ({key === "open" ? openItems.length : key === "completed" ? completedItems.length : items.length})
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            if (!projectId && projects[0]?.id) setProjectId(projects[0].id);
            setShowForm((prev) => !prev);
          }}
          className="inline-flex items-center gap-1 rounded-md border border-brand/30 bg-brand-soft px-2.5 py-1 text-[12px] font-semibold text-brand transition-colors hover:bg-brand/15"
        >
          <PlusIcon className="size-3.5" aria-hidden="true" />
          {showForm ? "Cancel" : "Assign Task"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={createTask} className="space-y-2.5 border-b border-line bg-canvas/60 px-4 py-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-ink">Startup</label>
            <select
              value={projectId || projects[0]?.id || ""}
              onChange={(e) => setProjectId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] text-ink outline-none focus:border-brand"
            >
              {projects.length === 0 ? (
                <option value="">No assigned startups</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-ink">Task Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Share clinical validation dataset metrics"
              className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] text-ink outline-none focus:border-brand"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-ink">Assign To</label>
              <select
                value={assignedRole}
                onChange={(e) => setAssignedRole(e.target.value as "student" | "mentor")}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="student">Student</option>
                <option value="mentor">Mentor</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-ink">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as "High" | "Medium" | "Low")}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-ink">Due Date</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-1.5 text-[12px] text-ink outline-none focus:border-brand"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={creating || projects.length === 0}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-brand px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
          >
            {creating ? "Assigning..." : "Create Task"}
          </button>
        </form>
      )}

      {loading ? (
        <PanelRowsSkeleton rows={3} compact />
      ) : failed ? (
        <PanelMessage onRetry={() => void reload()}>We couldn&apos;t load your tasks right now.</PanelMessage>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-5 py-8 text-center">
          <CheckCircleIcon className="size-6 text-success" aria-hidden="true" />
          <p className="text-[13px] text-muted-ink">
            {tab === "open" ? "You're all caught up. No open mentor tasks." : "No tasks in this view."}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line p-2">
          {visible.slice(0, 8).map((action) => {
            const isCompleted = action.status === "Completed";
            return (
              <li key={action.id} className="flex items-start justify-between gap-2.5 rounded-lg px-3 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border",
                      isCompleted
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : action.high
                        ? "border-brand-gold/25 bg-brand-gold/10 text-brand-gold-ink"
                        : "border-line bg-canvas text-icon"
                    )}
                  >
                    <ClipboardDocumentListIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-[13px] font-semibold leading-snug",
                        isCompleted ? "text-muted-ink line-through" : "text-ink"
                      )}
                    >
                      {action.title}
                    </p>
                    <p className="mt-0.5 truncate text-[12px] text-muted-ink">
                      {action.startup} · {action.assignedRole === "student" ? `Founder (${action.assignedTo})` : "Mentor Action"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px]">
                      {action.due && (
                        <span className={cn(action.high && !isCompleted ? "font-medium text-brand-gold-ink" : "text-muted-ink")}>
                          Due {action.due}
                        </span>
                      )}
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10.5px] font-semibold",
                          isCompleted
                            ? "bg-emerald-50 text-emerald-700"
                            : action.status === "In Progress"
                            ? "bg-brand-cyan-soft text-brand-cyan-ink"
                            : "bg-canvas text-muted-ink"
                        )}
                      >
                        {action.status}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === action.id}
                  onClick={() => void toggleStatus(action)}
                  className={cn(
                    "shrink-0 rounded-md border px-2 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-50",
                    isCompleted
                      ? "border-line bg-white text-muted-ink hover:bg-nav-hover hover:text-ink"
                      : "border-brand/30 bg-brand-soft text-brand hover:bg-brand/15"
                  )}
                >
                  {busyId === action.id ? "..." : isCompleted ? "Reopen" : "Complete"}
                </button>
              </li>
            );
          })}
          {visible.length > 8 && (
            <li className="px-3 pb-1 pt-2 text-[12px] text-muted-ink">
              Showing 8 of {visible.length} tasks ·{" "}
              <Link href="/workspace/mentor/feedback" className="font-semibold text-brand hover:underline">
                View mentee inquiries
              </Link>
            </li>
          )}
        </ul>
      )}
    </PanelCard>
  );
}
