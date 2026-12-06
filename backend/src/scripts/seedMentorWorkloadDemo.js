require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const crypto = require('crypto');

const User = require('../models/User');
const StartupProfile = require('../models/StartupProfile');
const FacultyProject = require('../models/FacultyProject');
const FacultyTask = require('../models/FacultyTask');
const FacultyMeeting = require('../models/FacultyMeeting');
const SupportRequest = require('../models/SupportRequest');
const MentorRequest = require('../models/MentorRequest');
const MentorAllocation = require('../models/MentorAllocation');
const MentorMatchingRun = require('../models/MentorMatchingRun');
const Approval = require('../models/Approval');
const AgentJob = require('../models/AgentJob');
const AgentNotification = require('../models/AgentNotification');

// Register agent handlers before running jobs
const jobs = require('../agentic/jobs');
const mentorAgent = require('../agentic/agents/mentorAgent');

async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('[Seed] Connected to MongoDB.');

  const [student, mentorVikram, coordinator, rahul, ananya, meera, sanjay] = await Promise.all([
    User.findOne({ email: 'student@aai-dbitic.edu' }).lean(),
    User.findOne({ email: 'mentor@aai-dbitic.edu' }).lean(),
    User.findOne({ email: 'coordinator@aai-dbitic.edu' }).lean(),
    User.findOne({ email: 'rahul.mentor@example.com' }).lean(),
    User.findOne({ email: 'ananya.industry@example.com' }).lean(),
    User.findOne({ email: 'meera.mentor@example.com' }).lean(),
    User.findOne({ email: 'sanjay.mentor@example.com' }).lean(),
  ]);

  if (!student || !mentorVikram || !coordinator || !rahul || !ananya || !meera || !sanjay) {
    throw new Error('Missing expected seeded accounts. Run seedAllUsers.js and seedDemoJourney.js first.');
  }

  const studentId = String(student._id);
  const vikramId = String(mentorVikram._id);
  const coordId = String(coordinator._id);
  const rahulId = String(rahul._id);
  const ananyaId = String(ananya._id);
  const meeraId = String(meera._id);
  const sanjayId = String(sanjay._id);

  // 1. Configure realistic mentor profiles with explicit interests, expertise, stages, and capacities
  await Promise.all([
    User.updateOne(
      { _id: mentorVikram._id },
      {
        $set: {
          profile: {
            ...(mentorVikram.profile || {}),
            organization: 'DeepTech Venture Studio',
            designation: 'Managing Partner & EIR',
            interests: ['AI/ML', 'HealthTech', 'AgriTech'],
            expertise: ['DeepTech', 'Computer Vision', 'Product-Market Fit', 'Go-To-Market', 'Artificial Intelligence', 'Robotics'],
            stages: ['Idea', 'Prototype', 'MVP'],
            maxMentees: 5,
            availability: 'available',
            bio: 'DeepTech venture partner mentoring AI/ML, HealthTech, and AgriTech startups from prototype to clinical/field validation.',
            daysAvailable: ['Tue', 'Thu', 'Fri'],
            timeSlot: '14:00 - 18:00 IST',
            sessionFormat: ['Google Meet', 'In-Person Lab Review'],
          },
        },
      }
    ),
    User.updateOne(
      { _id: rahul._id },
      {
        $set: {
          profile: {
            ...(rahul.profile || {}),
            interests: ['AI/ML', 'HealthTech', 'AgriTech'],
            expertise: ['AI', 'Artificial Intelligence', 'Machine Learning', 'HealthTech', 'AgriTech', 'Product Development'],
            stages: ['Idea', 'Prototype', 'MVP'],
            maxMentees: 3,
            availability: 'available',
          },
        },
      }
    ),
    User.updateOne(
      { _id: ananya._id },
      {
        $set: {
          profile: {
            ...(ananya.profile || {}),
            interests: ['FinTech', 'Enterprise SaaS', 'Sustainability'],
            expertise: ['Enterprise Software', 'FinTech', 'IoT', 'Industry Partnerships'],
            stages: ['Prototype', 'MVP'],
            maxMentees: 2,
            availability: 'available',
          },
        },
      }
    ),
    User.updateOne(
      { _id: meera._id },
      {
        $set: {
          profile: {
            ...(meera.profile || {}),
            interests: ['IoT & Hardware', 'CleanTech', 'Aerospace & Robotics'],
            expertise: ['Sustainability', 'IoT', 'Hardware', 'CleanTech', 'Embedded Systems', 'Robotics', 'Drones'],
            stages: ['Idea', 'Prototype', 'MVP'],
            maxMentees: 3,
            availability: 'available',
          },
        },
      }
    ),
    User.updateOne(
      { _id: sanjay._id },
      {
        $set: {
          profile: {
            ...(sanjay.profile || {}),
            interests: ['FinTech', 'EdTech', 'B2B SaaS'],
            expertise: ['FinTech', 'Finance', 'EdTech', 'SaaS', 'Payments', 'Go-To-Market'],
            stages: ['Idea', 'Prototype', 'MVP', 'Growth'],
            maxMentees: 4,
            availability: 'available',
          },
        },
      }
    ),
  ]);

  // Also ensure any duplicate mentor@aai-dbit.edu doesn't distort demo expectations; pause second legacy duplicate if present
  await User.updateMany(
    { role: 'mentor', email: { $in: ['mentor@aai-dbit.edu'] } },
    { $set: { 'profile.availability': 'unavailable' } }
  );

  // 2. Clear previous mentor assignment on our demo matching targets & balance existing mentor workloads:
  // Target workloads BEFORE running AI matching:
  //   - Rahul Mehta: 3/3 (FULL) -> HealthBridge AI, proj-1, proj-4
  //   - Ananya Desai: 2/2 (FULL) -> proj-2, e1de87c7-6995-4515-9b6b-110647f775e9 (Smart Home Automation)
  //   - Dr. Meera Kulkarni: 2/3 -> proj-3, AquaSense AI (or 1 active + 1 pending)
  //   - Sanjay Iyer: 1/4 -> FinWise
  //   - Vikramaditya Rao: 1/5 -> AgriSense Robotics (owned by student@aai-dbitic.edu)
  // Unassigned startups ready for AI matching:
  //   - NeuroVital Diagnostics (6acd25592f39b9fc60c13bcd, HealthTech/AI, student@aai-dbitic.edu)
  //   - Autonomous Drone Delivery (3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd, Aerospace & Robotics / Hardware, student@aai-dbitic.edu)

  // Clear stale requests/approvals/jobs for our demo test projects
  const matchingProjectIds = [
    '6acd25592f39b9fc60c13bcd', // NeuroVital Diagnostics
    '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd', // Autonomous Drone Delivery
    '6acd25592f39b9fc60c13bce', // Kredence Ledger
  ];
  await Promise.all([
    MentorRequest.deleteMany({ projectId: { $in: [...matchingProjectIds, '6acd25592f39b9fc60c13bcc'] } }),
    MentorAllocation.deleteMany({ projectId: { $in: matchingProjectIds } }),
    MentorMatchingRun.deleteMany({ projectId: { $in: matchingProjectIds } }),
    Approval.deleteMany({ projectId: { $in: matchingProjectIds }, type: 'mentor_allocation' }),
    AgentJob.deleteMany({ projectId: { $in: matchingProjectIds }, type: mentorAgent.JOB_TYPE }),
    AgentNotification.deleteMany({ projectId: { $in: matchingProjectIds }, kind: { $in: ['mentor_request', 'status', 'escalation'] } }),
  ]);

  // Reset projects cleanly to establish exact workloads
  await FacultyProject.updateMany({ mentorUserId: vikramId }, { $set: { mentorUserId: null, allocatedMentorName: null } });
  await FacultyProject.updateMany({ mentorUserId: rahulId }, { $set: { mentorUserId: null, allocatedMentorName: null } });
  await FacultyProject.updateMany({ mentorUserId: ananyaId }, { $set: { mentorUserId: null, allocatedMentorName: null } });
  await FacultyProject.updateMany({ mentorUserId: meeraId }, { $set: { mentorUserId: null, allocatedMentorName: null } });
  await FacultyProject.updateMany({ mentorUserId: sanjayId }, { $set: { mentorUserId: null, allocatedMentorName: null } });
  await MentorRequest.updateMany({ status: { $in: ['pending', 'accepted'] }, projectId: { $nin: matchingProjectIds } }, { $set: { status: 'withdrawn' } });

  // Assign Rahul 3/3 (Full)
  await FacultyProject.updateOne(
    { id: 'de53ab79-7a15-4b15-8f3f-bd114e17290a' }, // HealthBridge AI
    { $set: { mentorUserId: rahulId, allocatedMentorName: rahul.name, coordinatorUserId: coordId, ownerUserId: studentId } }
  );
  await FacultyProject.updateOne(
    { id: 'proj-1' },
    { $set: { mentorUserId: rahulId, allocatedMentorName: rahul.name, coordinatorUserId: coordId } }
  );
  await FacultyProject.updateOne(
    { id: 'proj-4' },
    { $set: { mentorUserId: rahulId, allocatedMentorName: rahul.name, coordinatorUserId: coordId } }
  );

  // Assign Ananya 2/2 (Full)
  await FacultyProject.updateOne(
    { id: 'proj-2' },
    { $set: { mentorUserId: ananyaId, allocatedMentorName: ananya.name, coordinatorUserId: coordId } }
  );
  await FacultyProject.updateOne(
    { id: 'e1de87c7-6995-4515-9b6b-110647f775e9' },
    { $set: { mentorUserId: ananyaId, allocatedMentorName: ananya.name, coordinatorUserId: coordId } }
  );

  // Assign Meera 2/3 (1 free slot)
  await FacultyProject.updateOne(
    { id: 'proj-3' },
    { $set: { mentorUserId: meeraId, allocatedMentorName: meera.name, coordinatorUserId: coordId } }
  );
  await FacultyProject.updateOne(
    { id: '2f8a287f-b288-46f2-bcf7-89a1db76aabf' }, // AquaSense AI
    { $set: { mentorUserId: meeraId, allocatedMentorName: meera.name, coordinatorUserId: coordId } }
  );

  // Assign Sanjay 1/4 (FinWise)
  await FacultyProject.updateOne(
    { id: '62229da4-010e-4268-9e1d-51982500ff29' }, // FinWise
    { $set: { mentorUserId: sanjayId, allocatedMentorName: sanjay.name, coordinatorUserId: coordId, ownerUserId: studentId } }
  );

  // Assign Vikramaditya Rao 1/5 (AgriSense Robotics) owned by student@aai-dbitic.edu
  await FacultyProject.updateOne(
    { id: '6acd25592f39b9fc60c13bcc' },
    {
      $set: {
        title: 'AgriSense Robotics',
        domain: 'AgriTech / AI/ML',
        stage: 'Prototype',
        trl: 4,
        progress: 68,
        health: 'Needs Attention',
        overdueMilestonesCount: 1,
        nextMilestone: 'Edge CNN Accuracy Gate (>=92%)',
        nextMilestoneDate: '2026-11-25',
        leadStudent: student.name,
        ownerUserId: studentId,
        applicationId: '6acd25592f39b9fc60c13bcc',
        coordinatorUserId: coordId,
        assignedCoordinatorName: coordinator.name,
        mentorUserId: vikramId,
        allocatedMentorName: 'Vikramaditya Rao',
        description: 'AI-powered autonomous crop scouting rover using quantized vision models for early leaf blight detection.',
      },
    }
  );
  await StartupProfile.updateOne(
    { applicationId: '6acd25592f39b9fc60c13bcc' },
    { $set: { founderId: studentId, allocatedMentorName: 'Vikramaditya Rao', isApproved: true, sector: 'AgriTech' } }
  );

  // Prepare NeuroVital Diagnostics (HealthTech / AI/ML) & Autonomous Drone Delivery (Robotics / DeepTech) for AI matching
  await FacultyProject.updateOne(
    { id: '6acd25592f39b9fc60c13bcd' },
    {
      $set: {
        title: 'NeuroVital Diagnostics',
        domain: 'HealthTech',
        stage: 'MVP',
        trl: 5,
        progress: 72,
        health: 'On Track',
        leadStudent: student.name,
        ownerUserId: studentId,
        applicationId: '6acd25592f39b9fc60c13bcd',
        coordinatorUserId: coordId,
        assignedCoordinatorName: coordinator.name,
        mentorUserId: null,
        allocatedMentorName: null,
        description: 'AI/ML clinical triage and HealthTech vital-sign anomaly detection platform built with deep neural networks.',
      },
    }
  );
  await StartupProfile.updateOne(
    { applicationId: '6acd25592f39b9fc60c13bcd' },
    { $set: { founderId: studentId, allocatedMentorName: null, isApproved: true, sector: 'HealthTech' } }
  );

  await FacultyProject.updateOne(
    { id: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd' },
    {
      $set: {
        title: 'Autonomous Drone Delivery',
        domain: 'Aerospace & Robotics',
        stage: 'Prototype',
        trl: 4,
        progress: 55,
        health: 'On Track',
        leadStudent: student.name,
        ownerUserId: studentId,
        applicationId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd',
        coordinatorUserId: coordId,
        assignedCoordinatorName: coordinator.name,
        mentorUserId: null,
        allocatedMentorName: null,
        description: 'Computer Vision and Embedded Systems autonomous payload drone using DeepTech obstacle avoidance.',
      },
    }
  );
  // Upsert StartupProfile so student owns Autonomous Drone Delivery too
  await StartupProfile.findOneAndUpdate(
    { applicationId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd' },
    {
      $set: {
        name: 'Autonomous Drone Delivery',
        sector: 'Aerospace & Robotics',
        stage: 'prototype',
        founderId: studentId,
        applicationId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd',
        isApproved: true,
        allocatedMentorName: null,
      },
    },
    { upsert: true }
  );

  // Make sure Kredence Ledger is unassigned for optional verification
  await FacultyProject.updateOne(
    { id: '6acd25592f39b9fc60c13bce' },
    {
      $set: {
        title: 'Kredence Ledger',
        domain: 'FinTech',
        stage: 'Prototype',
        leadStudent: student.name,
        ownerUserId: studentId,
        applicationId: '6acd25592f39b9fc60c13bce',
        coordinatorUserId: coordId,
        assignedCoordinatorName: coordinator.name,
        mentorUserId: null,
        allocatedMentorName: null,
        description: 'B2B FinTech working-capital and SaaS invoice settlement platform.',
      },
    }
  );

  // 3. Seed realistic Mentor & Student Tasks on AgriSense Robotics (plus completed task history)
  const demoTaskIds = ['demo-task-1', 'demo-task-2', 'demo-task-3', 'demo-task-4', 'demo-task-5'];
  await FacultyTask.deleteMany({ id: { $in: demoTaskIds } });
  await FacultyTask.insertMany([
    {
      id: 'demo-task-1',
      title: 'Review quantized YOLOv8 precision-recall curve',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      assignedTo: 'Vikramaditya Rao',
      assignedRole: 'mentor',
      assignedUserId: vikramId,
      dueDate: '2026-12-14',
      priority: 'High',
      status: 'Pending',
      description: 'Verify false-negative rate across low-light leaf blight samples before TRL-4 gate.',
    },
    {
      id: 'demo-task-2',
      title: 'Introduce KVK Nasik field-trial partner',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      assignedTo: 'Vikramaditya Rao',
      assignedRole: 'mentor',
      assignedUserId: vikramId,
      dueDate: '2026-12-19',
      priority: 'Medium',
      status: 'In Progress',
      description: 'Share warm email intro with agriculture pilot coordinator.',
    },
    {
      id: 'demo-task-3',
      title: 'Upload Jetson Nano thermal & battery benchmark logs',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      assignedTo: student.name,
      assignedRole: 'student',
      assignedUserId: studentId,
      dueDate: '2026-12-16',
      priority: 'High',
      status: 'Pending',
      description: 'Include 2-hour continuous field test telemetry CSV.',
    },
    {
      id: 'demo-task-4',
      title: 'Finalize farmer cooperative pilot MoU draft',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      assignedTo: student.name,
      assignedRole: 'student',
      assignedUserId: studentId,
      dueDate: '2026-12-22',
      priority: 'Medium',
      status: 'In Progress',
      description: 'Prepare 1-page non-binding trial consent sheet.',
    },
    {
      id: 'demo-task-5',
      title: 'Initial TRL-3 Hardware BOM Audit',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      assignedTo: 'Vikramaditya Rao',
      assignedRole: 'mentor',
      assignedUserId: vikramId,
      dueDate: '2026-12-03',
      priority: 'Low',
      status: 'Completed',
      completedAt: new Date('2026-12-03T10:00:00Z'),
      description: 'Approved sub-Rs 28k edge camera BOM.',
    },
  ]);

  // 4. Seed Meetings for Mentor Schedule / Summaries / Student Meetings
  const demoMeetingIds = ['demo-mtg-upcoming', 'demo-mtg-held', 'demo-mtg-requested'];
  await FacultyMeeting.deleteMany({ id: { $in: demoMeetingIds } });
  await FacultyMeeting.insertMany([
    {
      id: 'demo-mtg-upcoming',
      title: 'TRL-4 Vision Model Architecture Review',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      participants: [student.name, 'Vikramaditya Rao'],
      date: '2026-12-12',
      startTime: '15:00',
      durationMinutes: 45,
      meetingType: 'Technical Review',
      agenda: 'Walk through YOLOv8n vs MobileNetV3 latency on Jetson Orin Nano and review overdue accuracy gate.',
      meetingProvider: 'Google Meet',
      meetingLinkOrLocation: 'https://meet.google.com/dbit-agrisense-trl4',
      invitationStatus: 'Confirmed',
      source: 'agent',
      startUtc: new Date('2026-12-12T09:30:00Z'),
      endUtc: new Date('2026-12-12T10:15:00Z'),
      attendeeUserIds: [studentId, vikramId],
      outcome: 'pending',
    },
    {
      id: 'demo-mtg-held',
      title: 'Mentor Onboarding & Sprint Planning',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      participants: [student.name, 'Vikramaditya Rao'],
      date: '2026-12-02',
      startTime: '11:00',
      durationMinutes: 30,
      meetingType: 'Onboarding',
      agenda: 'Define December validation KPIs and farmer field trial scope.',
      meetingProvider: 'In-Person (DBITIC Lab 402)',
      meetingLinkOrLocation: 'DBIT Incubation Centre, Lab 402',
      invitationStatus: 'Completed',
      notes: 'Agreed on 92% F1 target on field images; assigned telemetry logging and BOM audit.',
      attendanceLogged: true,
      source: 'agent',
      startUtc: new Date('2026-12-02T05:30:00Z'),
      endUtc: new Date('2026-12-02T06:00:00Z'),
      attendeeUserIds: [studentId, vikramId],
      outcome: 'held',
      outcomeAt: new Date('2026-12-02T06:15:00Z'),
    },
    {
      id: 'demo-mtg-requested',
      title: 'Pilot Pricing & Hardware Lease Review',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      participants: [student.name, 'Vikramaditya Rao'],
      date: '2026-12-18',
      startTime: '16:30',
      durationMinutes: 30,
      meetingType: 'Advisory Check-in',
      agenda: 'Discuss SaaS + hardware leasing pricing with cooperative society.',
      meetingProvider: 'Google Meet',
      meetingLinkOrLocation: 'Pending host confirmation',
      invitationStatus: 'Requested',
      source: 'student_request',
      startUtc: new Date('2026-12-18T11:00:00Z'),
      endUtc: new Date('2026-12-18T11:30:00Z'),
      attendeeUserIds: [studentId, vikramId],
      outcome: 'pending',
    },
  ]);

  // 5. Seed Support Requests on AgriSense Robotics for /workspace/mentor/feedback
  const demoSupportIds = ['demo-sr-open', 'demo-sr-resolved'];
  await SupportRequest.deleteMany({ id: { $in: demoSupportIds } });
  await SupportRequest.insertMany([
    {
      id: 'demo-sr-open',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      studentName: student.name,
      category: 'Technical Advisory',
      question: 'Should we use INT8 quantized YOLOv8n or MobileNetV3-SSD for offline leaf blight inference in bright sunlight?',
      submittedAt: '2026-12-06',
      status: 'Open',
      volunteerResponse: null,
    },
    {
      id: 'demo-sr-resolved',
      projectId: '6acd25592f39b9fc60c13bcc',
      projectTitle: 'AgriSense Robotics',
      studentName: student.name,
      category: 'Pilot Readiness',
      question: 'Do we need a separate liability waiver for student-operated field rovers during college demo days?',
      submittedAt: '2026-12-01',
      status: 'Resolved',
      volunteerResponse: 'Yes — attach the standard DBITIC field-trial safety form before off-campus deployment.',
    },
  ]);

  // 6. Trigger REAL AI Mentor Matching Jobs!
  // Step A: NeuroVital Diagnostics (HealthTech / AI) -> Vikramaditya Rao is 1/5 with AI/ML + HealthTech -> ranked #1!
  const { job: job1 } = await jobs.enqueue({
    type: mentorAgent.JOB_TYPE,
    agent: 'Mentor-Matching Agent',
    dedupeKey: `mentor-match:demo-neurovital:${Date.now()}`,
    projectId: '6acd25592f39b9fc60c13bcd',
    applicationId: '6acd25592f39b9fc60c13bcd',
    subjectType: 'project',
    subjectId: '6acd25592f39b9fc60c13bcd',
    correlationId: `demo-nv-${Date.now()}`,
    data: { phase: 'start', index: 0, tried: [] },
  });
  await jobs.runJobNow(job1._id);

  // Step B: Autonomous Drone Delivery (Robotics / DeepTech / Computer Vision) -> Vikramaditya Rao (2/5, DeepTech/CV/Robotics) & Dr. Meera Kulkarni (2/3, Robotics/Hardware) -> Vikramaditya ranked #1 (tied load 2, higher AI/CV match), Meera ranked #2!
  const { job: job2 } = await jobs.enqueue({
    type: mentorAgent.JOB_TYPE,
    agent: 'Mentor-Matching Agent',
    dedupeKey: `mentor-match:demo-drone:${Date.now()}`,
    projectId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd',
    applicationId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd',
    subjectType: 'project',
    subjectId: '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd',
    correlationId: `demo-drone-${Date.now()}`,
    data: { phase: 'start', index: 0, tried: [] },
  });
  await jobs.runJobNow(job2._id);

  // Print resulting Mentor Requests and Workloads
  const reqs = await MentorRequest.find({ projectId: { $in: ['6acd25592f39b9fc60c13bcd', '3bb5c4b0-9b63-4b8d-90c2-5c84f7c8a0dd'] } }).lean();
  console.log('\n[Seed] AI-Allocated Pending Mentor Requests:');
  for (const r of reqs) {
    console.log(` - ${r.projectTitle} -> ${r.mentorName} (${r.mentorEmail}) | score=${r.score} | reasons=${r.reasons.join(' ; ')}`);
  }

  console.log('\n[Seed] Demo environment ready!');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
