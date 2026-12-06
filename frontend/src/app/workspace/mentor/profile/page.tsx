"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import PageContainer from "@/components/shared/PageContainer";
import { Card, StatusBadge } from "@/components/shared/Surface";
import {
  Award,
  Briefcase,
  CheckCircle2,
  Clock,
  Edit2,
  FolderKanban,
  Globe,
  Link as LinkIcon,
  Mail,
  MapPin,
  PauseCircle,
  Phone,
  Plus,
  Save,
  Sparkles,
  User,
  X,
} from "lucide-react";

interface AssignedProject {
  id: string;
  title: string;
  domain: string;
  stage: string;
  health: string;
}

interface MentorProfileData {
  id: string;
  name: string;
  email: string;
  organization: string;
  designation: string;
  location: string;
  phone: string;
  linkedin: string;
  website: string;
  bio: string;
  interests: string[];
  expertise: string[];
  stages: string[];
  availability: "available" | "unavailable";
  maxMentees: number;
  activeProjectsCount: number;
  acceptedAwaitingCount: number;
  pendingRequestsCount: number;
  currentLoad: number;
  freeSlots: number;
  daysAvailable: string[];
  timeSlot: string;
  sessionFormat: string[];
  assignedProjects: AssignedProject[];
}

const PRESET_INTERESTS = [
  "AgriTech",
  "AI/ML",
  "HealthTech",
  "FinTech",
  "IoT",
  "CleanTech",
  "EdTech",
  "B2B SaaS",
  "DeepTech",
  "Hardware",
  "ClimateTech",
  "Cybersecurity",
];

const STAGE_OPTIONS = ["Concept", "Idea", "Prototype", "MVP", "Growth"];

function initialsOf(name: string) {
  return name
    .replace(/\([^)]*\)/g, "")
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2) || "MN";
}

export default function MentorProfilePage() {
  const [profile, setProfile] = useState<MentorProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const [bio, setBio] = useState("");
  const [organization, setOrganization] = useState("");
  const [designation, setDesignation] = useState("");
  const [location, setLocation] = useState("");
  const [phone, setPhone] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [website, setWebsite] = useState("");
  const [timeSlot, setTimeSlot] = useState("");
  const [interests, setInterests] = useState<string[]>([]);
  const [expertise, setExpertise] = useState<string[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [maxMentees, setMaxMentees] = useState(3);
  const [availability, setAvailability] = useState<"available" | "unavailable">("available");
  const [newInterest, setNewInterest] = useState("");
  const [newExpertise, setNewExpertise] = useState("");

  const syncForm = useCallback((d: MentorProfileData) => {
    setBio(d.bio || "");
    setOrganization(d.organization || "");
    setDesignation(d.designation || "");
    setLocation(d.location || "");
    setPhone(d.phone || "");
    setLinkedin(d.linkedin || "");
    setWebsite(d.website || "");
    setTimeSlot(d.timeSlot || "");
    setInterests(d.interests || []);
    setExpertise(d.expertise || []);
    setStages(d.stages || []);
    setMaxMentees(d.maxMentees || 3);
    setAvailability(d.availability || "available");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/backend/agentic/mentor/profile", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.message || "Failed to load mentor profile");
      }
      setProfile(json.data);
      syncForm(json.data);
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Could not load mentor profile.");
    } finally {
      setLoading(false);
    }
  }, [syncForm]);

  useEffect(() => {
    void load();
  }, [load]);

  function addTag(list: string[], setList: (v: string[]) => void, value: string, clear: (v: string) => void) {
    const clean = value.trim();
    if (!clean) return;
    if (!list.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      setList([...list, clean]);
    }
    clear("");
  }

  function toggleStage(stage: string) {
    if (!editing) return;
    setStages((prev) =>
      prev.some((s) => s.toLowerCase() === stage.toLowerCase())
        ? prev.filter((s) => s.toLowerCase() !== stage.toLowerCase())
        : [...prev, stage]
    );
  }

  async function saveProfile(override?: Partial<MentorProfileData>) {
    setSaving(true);
    try {
      const res = await fetch("/api/backend/agentic/mentor/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bio: override?.bio ?? bio,
          organization: override?.organization ?? organization,
          designation: override?.designation ?? designation,
          location: override?.location ?? location,
          phone: override?.phone ?? phone,
          linkedin: override?.linkedin ?? linkedin,
          website: override?.website ?? website,
          timeSlot: override?.timeSlot ?? timeSlot,
          interests: override?.interests ?? interests,
          expertise: override?.expertise ?? expertise,
          stages: override?.stages ?? stages,
          maxMentees: override?.maxMentees ?? maxMentees,
          availability: override?.availability ?? availability,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.message || "Could not save mentor profile.");
      }
      setProfile(json.data);
      syncForm(json.data);
      setEditing(false);
      toast.success("Mentor interests and workload settings saved.");
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageContainer
      title="Mentor Profile, Interests & Workload"
      description="Configure your domain interests, preferred startup stages, and project capacity. AI mentor matching uses these details to appoint startups fairly."
    >
      {loading ? (
        <div className="max-w-4xl space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-2xl border border-line bg-white" />
          ))}
        </div>
      ) : !profile ? (
        <Card className="max-w-4xl p-6 text-sm text-muted-ink">
          Unable to load mentor profile right now.
        </Card>
      ) : (
        <div className="max-w-4xl space-y-6">
          {/* Header & Workload KPIs */}
          <Card className="p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-start">
              <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-brand text-2xl font-bold text-white">
                {initialsOf(profile.name)}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-bold text-ink">{profile.name}</h2>
                      <StatusBadge
                        label={availability === "available" ? "Available for AI Matching" : "Unavailable (Paused)"}
                        tone={availability === "available" ? "success" : "neutral"}
                      />
                    </div>
                    <p className="mt-0.5 text-sm font-semibold text-brand">
                      {profile.designation || "Industry Mentor"}
                      {profile.organization ? ` · ${profile.organization}` : ""}
                    </p>
                    {profile.location && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-ink">
                        <MapPin className="size-3" /> {profile.location}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (editing) syncForm(profile);
                      setEditing(!editing);
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      editing
                        ? "border border-line bg-canvas text-muted-ink"
                        : "bg-brand text-white hover:bg-brand-hover"
                    }`}
                  >
                    {editing ? <><X className="size-3.5" /> Cancel</> : <><Edit2 className="size-3.5" /> Edit Interests & Capacity</>}
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-ink">
                  <a href={`mailto:${profile.email}`} className="flex items-center gap-1 hover:text-brand">
                    <Mail className="size-3" /> {profile.email}
                  </a>
                  {profile.phone && (
                    <span className="flex items-center gap-1"><Phone className="size-3" /> {profile.phone}</span>
                  )}
                  {profile.linkedin && (
                    <span className="flex items-center gap-1"><LinkIcon className="size-3" /> {profile.linkedin}</span>
                  )}
                  {profile.website && (
                    <span className="flex items-center gap-1"><Globe className="size-3" /> {profile.website}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Live Workload Telemetry */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-5 md:grid-cols-4">
              <div className="rounded-lg border border-line bg-canvas p-3 text-center">
                <p className="text-lg font-bold tabular-nums text-ink">{profile.activeProjectsCount}</p>
                <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-ink">Active Projects</p>
              </div>
              <div className="rounded-lg border border-line bg-canvas p-3 text-center">
                <p className="text-lg font-bold tabular-nums text-ink">{profile.pendingRequestsCount}</p>
                <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-ink">Pending Requests</p>
              </div>
              <div className="rounded-lg border border-line bg-canvas p-3 text-center">
                <p className="text-lg font-bold tabular-nums text-brand">{profile.freeSlots}</p>
                <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-ink">Free Slots</p>
              </div>
              <div className="rounded-lg border border-line bg-canvas p-3 text-center">
                <p className="text-lg font-bold tabular-nums text-ink">{profile.maxMentees}</p>
                <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-ink">Max Capacity</p>
              </div>
            </div>
          </Card>

          {/* Workload Cap & Availability Controls */}
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Briefcase className="size-4 text-brand" /> Workload Management & AI Allocation Priority
                </h3>
                <p className="mt-1 text-xs text-muted-ink">
                  AI assigns new startups to interested mentors with fewer allocated projects first. Once you reach your capacity limit or pause availability, AI stops sending new requests to you.
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-line bg-canvas p-4">
                <label htmlFor="mentor-max-mentees" className="block text-xs font-semibold text-ink">
                  Maximum Concurrent Projects (1–20)
                </label>
                <p className="mt-0.5 text-[11px] text-muted-ink">
                  Current workload: {profile.currentLoad} / {maxMentees} slots used
                </p>
                <input
                  id="mentor-max-mentees"
                  type="number"
                  min={1}
                  max={20}
                  disabled={!editing}
                  value={maxMentees}
                  onChange={(e) => setMaxMentees(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className="mt-2 w-28 rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink disabled:bg-slate-50"
                />
              </div>

              <div className="rounded-xl border border-line bg-canvas p-4">
                <span className="block text-xs font-semibold text-ink">Allocation Availability</span>
                <p className="mt-0.5 text-[11px] text-muted-ink">
                  Pause to temporarily stop receiving new AI project proposals.
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={!editing}
                    onClick={() => setAvailability("available")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      availability === "available"
                        ? "bg-emerald-600 text-white"
                        : "border border-line bg-white text-muted-ink"
                    } disabled:opacity-75`}
                  >
                    <CheckCircle2 className="size-3.5" /> Available
                  </button>
                  <button
                    type="button"
                    disabled={!editing}
                    onClick={() => setAvailability("unavailable")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      availability === "unavailable"
                        ? "bg-slate-800 text-white"
                        : "border border-line bg-white text-muted-ink"
                    } disabled:opacity-75`}
                  >
                    <PauseCircle className="size-3.5" /> Pause Requests
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {/* Practical Project Interests (used by AI Matcher) */}
          <Card className="p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
              <Sparkles className="size-4 text-brand-cyan" /> Startup Interests (AI Project Matching)
            </h3>
            <p className="mt-1 text-xs text-muted-ink">
              Add domains and problem areas you are actively interested in mentoring. Projects matching your interests are routed to you when you have free workload capacity.
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              {interests.length === 0 && (
                <span className="text-xs italic text-muted-ink">
                  No interests selected yet — click Edit Interests & Capacity to choose your focus areas.
                </span>
              )}
              {interests.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-brand-cyan/30 bg-brand-cyan-soft px-3 py-1 text-xs font-semibold text-brand-cyan-ink"
                >
                  {tag}
                  {editing && (
                    <button
                      type="button"
                      onClick={() => setInterests((prev) => prev.filter((t) => t !== tag))}
                      className="ml-0.5 hover:text-danger"
                      aria-label={`Remove ${tag}`}
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>

            {editing && (
              <div className="mt-4 space-y-3 border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-muted-ink mr-1">Quick add:</span>
                  {PRESET_INTERESTS.filter((p) => !interests.some((i) => i.toLowerCase() === p.toLowerCase())).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setInterests((prev) => [...prev, preset])}
                      className="rounded-full border border-dashed border-brand/40 bg-white px-2.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-soft"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newInterest}
                    onChange={(e) => setNewInterest(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag(interests, setInterests, newInterest, setNewInterest);
                      }
                    }}
                    placeholder="Add custom interest (e.g. Robotics, MedTech)..."
                    className="h-9 flex-1 rounded-lg border border-line bg-white px-3 text-xs focus:border-brand focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => addTag(interests, setInterests, newInterest, setNewInterest)}
                    className="inline-flex h-9 items-center gap-1 rounded-lg bg-brand px-3 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    <Plus className="size-3.5" /> Add
                  </button>
                </div>
              </div>
            )}
          </Card>

          {/* Areas of Expertise & Preferred Stages */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <Card className="p-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
                <Award className="size-4 text-brand-gold" /> Technical & Domain Expertise
              </h3>
              <div className="flex flex-wrap gap-2">
                {expertise.length === 0 && <span className="text-xs italic text-muted-ink">No expertise tags listed.</span>}
                {expertise.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-brand/20 bg-brand/5 px-2.5 py-1 text-xs font-semibold text-brand"
                  >
                    {tag}
                    {editing && (
                      <button
                        type="button"
                        onClick={() => setExpertise((prev) => prev.filter((t) => t !== tag))}
                        className="ml-0.5 hover:text-danger"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {editing && (
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    value={newExpertise}
                    onChange={(e) => setNewExpertise(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag(expertise, setExpertise, newExpertise, setNewExpertise);
                      }
                    }}
                    placeholder="Add skill or domain..."
                    className="h-8 flex-1 rounded-lg border border-line px-2.5 text-xs focus:border-brand focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => addTag(expertise, setExpertise, newExpertise, setNewExpertise)}
                    className="inline-flex h-8 items-center rounded-lg bg-brand px-2.5 text-xs font-semibold text-white"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
              )}
            </Card>

            <Card className="p-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
                <Clock className="size-4 text-brand-cyan" /> Preferred Startup Stages
              </h3>
              <p className="mb-3 text-xs text-muted-ink">
                Select which stages you prefer mentoring.
              </p>
              <div className="flex flex-wrap gap-2">
                {STAGE_OPTIONS.map((stage) => {
                  const active = stages.some((s) => s.toLowerCase() === stage.toLowerCase());
                  return (
                    <button
                      key={stage}
                      type="button"
                      disabled={!editing}
                      onClick={() => toggleStage(stage)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-brand text-white"
                          : "border border-line bg-canvas text-muted-ink"
                      } disabled:opacity-80`}
                    >
                      {stage}
                    </button>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* Bio & Organization */}
          <Card className="p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
              <User className="size-4 text-brand" /> About & Organization
            </h3>
            {editing ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    placeholder="Organization / Venture Studio"
                    className="h-9 rounded-lg border border-line px-3 text-xs focus:border-brand focus:outline-none"
                  />
                  <input
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="Designation / Role"
                    className="h-9 rounded-lg border border-line px-3 text-xs focus:border-brand focus:outline-none"
                  />
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City / Location"
                    className="h-9 rounded-lg border border-line px-3 text-xs focus:border-brand focus:outline-none"
                  />
                  <input
                    type="text"
                    value={timeSlot}
                    onChange={(e) => setTimeSlot(e.target.value)}
                    placeholder="Preferred Time Window (e.g. 2:00 PM - 5:00 PM IST)"
                    className="h-9 rounded-lg border border-line px-3 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <textarea
                  rows={4}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Share your background, mentoring philosophy, and practical guidance areas..."
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              </div>
            ) : (
              <p className="text-sm leading-relaxed text-muted-ink">
                {bio || "No bio added yet. Add a short introduction and your areas of interest so founders and coordinators understand your mentoring focus."}
              </p>
            )}
          </Card>

          {/* Assigned Projects */}
          <Card className="p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
              <FolderKanban className="size-4 text-brand" /> Currently Assigned Startups ({profile.assignedProjects.length})
            </h3>
            {profile.assignedProjects.length === 0 ? (
              <p className="text-xs text-muted-ink">No active startups allocated right now.</p>
            ) : (
              <div className="divide-y divide-line">
                {profile.assignedProjects.map((proj) => (
                  <div key={proj.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-ink">{proj.title}</p>
                      <p className="text-muted-ink">{proj.domain} · {proj.stage}</p>
                    </div>
                    <StatusBadge
                      label={proj.health || "On Track"}
                      tone={proj.health === "At Risk" ? "danger" : proj.health === "Needs Attention" ? "attention" : "success"}
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>

          {editing && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  syncForm(profile);
                  setEditing(false);
                }}
                className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-muted-ink hover:bg-canvas"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveProfile()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
              >
                <Save className="size-3.5" /> {saving ? "Saving..." : "Save Interests & Capacity"}
              </button>
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
}
