"use client";

import type { StatusTone } from "@/types/status";

/** Shared types and display copy for the two-pathway mentorship workflow. */

export const MENTORSHIP_API = "/api/backend";

export interface MentorshipTimelineEntry {
  at: string;
  action: string;
  from?: string | null;
  to?: string | null;
  byRole?: string | null;
  note?: string;
  meta?: Record<string, unknown>;
}

export interface MentorshipMeeting {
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
  confirmedByUserIds?: string[];
  rescheduleCount?: number;
  pendingChange?: { startUtc: string; endUtc: string; byRole: string; reason?: string } | null;
  proposedByRole?: string | null;
}

export interface MentorshipRequest {
  id: string;
  projectId: string;
  projectTitle: string;
  pathway: "ai_recommended" | "student_selected" | "agent_outreach";
  status: string;
  meetingStatus: string;
  mentor: { id: string; name: string };
  student?: { id: string | null; name: string };
  studentName?: string;
  message: string;
  requestedExpertise: string[];
  reasons: string[];
  score?: number;
  requestedAt: string;
  dueAt: string;
  respondedAt?: string | null;
  attempt?: number;
  awaiting: string | null;
  meeting: MentorshipMeeting | null;
  allocation: { id: string; status: string; mentorName?: string | null; activatedAt?: string | null } | null;
  approval?: { id: string; status: string; decidedAt?: string | null; comment?: string } | null;
  timeline: MentorshipTimelineEntry[];
  description?: string;
  domain?: string;
  stage?: string;
  why?: string[];
  expired?: boolean;
}

export interface MentorProfile {
  id: string;
  name: string;
  role: string;
  organization: string | null;
  bio: string | null;
  expertise: string[];
  stages: string[];
  availability: "available" | "full" | "unavailable";
  freeSlots: number;
}

export interface MentorRecommendation extends MentorProfile {
  mentorUserId: string;
  score: number;
  breakdown: { expertise: number; stage: number; capacity: number };
  reasons: string[];
  capacity: number;
  load: number;
  profile: MentorProfile;
}

export interface MentorshipMetrics {
  total: number;
  awaitingMentor: number;
  awaitingStudent: number;
  awaitingCoordinator: number;
  activeAllocations: number;
  declined: number;
  cancelled: number;
  confirmedMeetings: number;
  conversionRate: number;
}

export const REQUEST_LABEL: Record<string, { label: string; tone: StatusTone }> = {
  pending: { label: "Waiting for mentor", tone: "attention" },
  meeting_proposed: { label: "Meeting proposed", tone: "info" },
  awaiting_confirmation: { label: "Waiting for confirmation", tone: "info" },
  accepted: { label: "Mentor agreed", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  withdrawn: { label: "Closed", tone: "neutral" },
  timed_out: { label: "Expired", tone: "neutral" },
};

export const MEETING_LABEL: Record<string, { label: string; tone: StatusTone }> = {
  pending_mentor_response: { label: "Mentor to propose a time", tone: "attention" },
  mentor_proposed_meeting: { label: "Meeting proposed", tone: "info" },
  awaiting_student_confirmation: { label: "Student confirmation needed", tone: "attention" },
  reschedule_requested: { label: "New time requested", tone: "attention" },
  awaiting_mentor_confirmation: { label: "Mentor confirmation needed", tone: "attention" },
  meeting_confirmed: { label: "Meeting confirmed", tone: "success" },
  meeting_completed: { label: "Meeting completed", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};

export const PATHWAY_LABEL: Record<string, string> = {
  ai_recommended: "AI recommended",
  student_selected: "Chosen by you",
  agent_outreach: "Agent outreach",
};

export function requestBadge(request: Pick<MentorshipRequest, "status" | "meetingStatus" | "allocation">) {
  if (request.allocation) return { label: "Mentor confirmed", tone: "success" as StatusTone };
  if (request.status === "accepted") return { label: "Awaiting coordinator", tone: "info" as StatusTone };
  const meeting = request.meetingStatus ? MEETING_LABEL[request.meetingStatus] : null;
  if (meeting && ["awaiting_student_confirmation", "awaiting_mentor_confirmation", "reschedule_requested", "meeting_confirmed"].includes(request.meetingStatus)) return meeting;
  return REQUEST_LABEL[request.status] || { label: request.status.replace(/_/g, " "), tone: "neutral" as StatusTone };
}

/** Browser-local date/time (the requirement is user-local display; the backend always stores UTC). */
export function formatLocal(value: string | Date | null | undefined): string {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not set";
  return date.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function toIso(value: string): string {
  return new Date(value).toISOString();
}

export function canStudentConfirm(request: MentorshipRequest): boolean {
  const meeting = request.meeting;
  if (!meeting) return false;
  if (meeting.status === "awaiting_student_confirmation") return true;
  if (meeting.status === "mentor_proposed_meeting") return true;
  if (meeting.status === "reschedule_requested" && meeting.pendingChange?.byRole !== "student") return true;
  return false;
}

export function canMentorConfirm(request: MentorshipRequest): boolean {
  const meeting = request.meeting;
  if (!meeting) return false;
  if (meeting.status === "awaiting_mentor_confirmation") return true;
  if (meeting.status === "reschedule_requested" && meeting.pendingChange?.byRole === "student") return true;
  return false;
}

export function canProposeMeeting(request: MentorshipRequest): boolean {
  return ["pending", "meeting_proposed", "awaiting_confirmation"].includes(request.status);
}

export function canCancelRequest(request: MentorshipRequest): boolean {
  return !request.allocation && !["cancelled", "declined", "withdrawn", "timed_out"].includes(request.status);
}
