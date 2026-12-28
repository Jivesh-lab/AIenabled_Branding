"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ClipboardList,
  FileText,
  GraduationCap,
  Handshake,
  Menu,
  ScanSearch,
  X,
} from "lucide-react";
import styles from "./landing.module.css";

const navigation = [
  { href: "#platform", label: "How it works" },
  { href: "#agents", label: "AI outputs" },
  { href: "#ecosystem", label: "Who it’s for" },
];

const steps = [
  {
    icon: ClipboardList,
    title: "Submit a proposal",
    description: "Describe your idea and attach the research, prototype details, or other material you already have.",
  },
  {
    icon: ScanSearch,
    title: "Follow the review",
    description: "Check your proposal status and see faculty feedback in your project workspace.",
  },
  {
    icon: Handshake,
    title: "Track your progress",
    description: "Manage milestones and mentor sessions, and keep project updates together.",
  },
];

const samples = [
  {
    label: "Market analysis",
    title: "Who needs shared lab access?",
    details: [
      ["First users", "Student research teams that need equipment across departments."],
      ["Alternatives", "Department spreadsheets, email requests, and general booking tools."],
      ["Next test", "Interview lab coordinators and observe how teams book equipment today."],
    ],
  },
  {
    label: "Brand brief",
    title: "Positioning LabShare",
    details: [
      ["Audience", "Research teams and the coordinators who manage shared labs."],
      ["Promise", "Find available equipment and know how to request access."],
      ["Draft tagline", "Find the equipment. Get back to the research."],
    ],
  },
  {
    label: "Pitch outline",
    title: "A pilot for shared campus labs",
    details: [
      ["Problem", "Teams lose time tracking down availability and approval requirements."],
      ["Proposal", "One searchable equipment list with a request flow for each lab."],
      ["Pilot ask", "Invite two departments to test the workflow and compare booking times."],
    ],
  },
];

const audiences = [
  {
    icon: GraduationCap,
    title: "Faculty coordinators",
    description: "Review project submissions, coordinate feedback, and follow teams as their work progresses.",
    link: "Explore the faculty workspace",
    href: "/ecosystem/faculty-coordinators",
  },
  {
    icon: Handshake,
    title: "Mentors",
    description: "Share relevant experience with teams that need feedback on a product, market, or milestone.",
    link: "Explore the mentor workspace",
    href: "/ecosystem/industry-guides",
  },
  {
    icon: ChartNoAxesCombined,
    title: "Investors",
    description: "Explore early ventures and see what teams have validated and what they’re working on next.",
    link: "Explore the investor workspace",
    href: "/ecosystem/investors",
  },
];

function Brand() {
  return (
    <Link className={styles.brand} href="/">
      <strong>DBIT</strong><small>Incubation<br />Centre</small>
    </Link>
  );
}

export default function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sampleIndex, setSampleIndex] = useState(0);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sample = samples[sampleIndex];

  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main-content">Skip to content</a>
      <header
        className={styles.header}
        onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            setMenuOpen(false);
            menuButton.current?.focus();
          }
        }}
      >
        <div className={styles.headerInner}>
          <Brand />
          <button
            className={styles.menu}
            type="button"
            ref={menuButton}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="landing-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
          </button>
          <nav id="landing-navigation" aria-label="Main navigation" className={styles.navigation} data-open={menuOpen}>
            <ul className={styles.navLinks}>
              {navigation.map(({ href, label }) => (
                <li key={href}><a href={href} onClick={() => setMenuOpen(false)}>{label}</a></li>
              ))}
            </ul>
            <div className={styles.account}>
              <Link href="/login">Log in</Link>
              <Link className={styles.outlineButton} href="/signup">Start a project <ArrowUpRight size={15} aria-hidden="true" /></Link>
            </div>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section
          className={styles.hero}
          aria-labelledby="landing-title"
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse" || !window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;
            const hero = event.currentTarget;
            const bounds = hero.getBoundingClientRect();
            const x = (event.clientX - bounds.left) / bounds.width - 0.5;
            const y = (event.clientY - bounds.top) / bounds.height - 0.5;
            hero.style.setProperty("--campus-pitch", (y * -5).toFixed(2) + "deg");
            hero.style.setProperty("--campus-yaw", (x * 7).toFixed(2) + "deg");
          }}
          onPointerLeave={(event) => {
            event.currentTarget.style.removeProperty("--campus-pitch");
            event.currentTarget.style.removeProperty("--campus-yaw");
          }}
        >
          <div className={styles.heroImage}>
            <Image src="/dbit-campus.jpg" alt="Don Bosco Institute of Technology campus in Mumbai, viewed from across the grounds" fill preload sizes="100vw" />
          </div>
          <div className={styles.heroInner}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>Don Bosco Institute of Technology, Mumbai</p>
              <h1 id="landing-title">Incubation <span>at DBIT.</span></h1>
              <p className={styles.heroDescription}>
                Use the Incubation Centre portal to submit a project proposal, follow faculty reviews, track milestones, and manage mentor sessions.
              </p>
              <div className={styles.heroActions}>
                <Link className={styles.primaryButton} href="/signup">Start a project <ArrowUpRight size={18} aria-hidden="true" /></Link>
                <a className={styles.textLink} href="#platform">See how it works <ArrowDown size={17} aria-hidden="true" /></a>
              </div>
            </div>
          </div>
        </section>

        <section id="platform" className={styles.process}>
          <div className={styles.container}>
            <p className={styles.eyebrow}>How it works</p>
            <h2>Manage your incubation project.</h2>
            <ol className={styles.steps}>
              {steps.map(({ icon: Icon, title, description }) => (
                <li key={title}>
                  <Icon size={23} strokeWidth={1.7} aria-hidden="true" />
                  <h3>{title}</h3>
                  <p>{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="agents" className={styles.outputs}>
          <div className={styles.outputInner}>
            <div className={styles.outputCopy}>
              <p className={styles.eyebrow}>AI outputs</p>
              <h2>AI help for your project.</h2>
              <p>Draft market research, a brand brief, or a pitch outline for your project. These samples use LabShare, a fictional campus equipment booking tool.</p>
              <div className={styles.samplePicker} role="group" aria-label="Choose a sample output">
                {samples.map(({ label }, index) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={sampleIndex === index}
                    aria-controls="sample-output"
                    onClick={() => setSampleIndex(index)}
                  >
                    <FileText size={17} aria-hidden="true" />
                    {label}
                    <ArrowRight size={17} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
            <article className={styles.sample} id="sample-output" aria-live="polite" aria-atomic="true">
              <div className={styles.sampleMeta}><span>LabShare</span><span>Sample output</span></div>
              <h3>{sample.title}</h3>
              <dl>
                {sample.details.map(([term, description]) => (
                  <div key={term}><dt>{term}</dt><dd>{description}</dd></div>
                ))}
              </dl>
            </article>
          </div>
        </section>

        <section id="ecosystem" className={styles.ecosystem}>
          <div className={styles.container}>
            <p className={styles.eyebrow}>Who it’s for</p>
            <h2>Build with the DBIT network.</h2>
            <div className={styles.audiences}>
              {audiences.map(({ icon: Icon, title, description, link, href }) => (
                <article key={title}>
                  <span className={styles.audienceIcon}><Icon size={22} strokeWidth={1.7} aria-hidden="true" /></span>
                  <h3>{title}</h3>
                  <p>{description}</p>
                  <Link href={href}>{link} <ArrowUpRight size={16} aria-hidden="true" /></Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.closing}>
          <div className={styles.closingInner}>
            <div>
              <h2>Start your incubation application.</h2>
              <p>Create an account to prepare and submit your project proposal.</p>
            </div>
            <Link className={styles.primaryButton} href="/signup">Start a project <ArrowUpRight size={18} aria-hidden="true" /></Link>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerIdentity}>
            <Brand />
            <p>Don Bosco Institute of Technology, Mumbai</p>
            <a className={styles.photoCredit} href="https://www.dbit.in/institute.html">Campus photo courtesy of DBIT</a>
          </div>
          <nav aria-label="Footer navigation">
            <a href="https://www.dbit.in/">DBIT website <ArrowUpRight size={14} aria-hidden="true" /></a>
            <a href="https://www.dbit.in/ecell.html">Entrepreneurship Cell <ArrowUpRight size={14} aria-hidden="true" /></a>
            <Link href="/login">Log in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
