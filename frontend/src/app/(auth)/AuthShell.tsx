import { Suspense, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "./auth.module.css";

export default function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.wordmark}>
          <strong>DBIT</strong><span>Incubation<br />Centre</span>
        </Link>
        <Link href="/" className={styles.homeLink}>
          <ArrowLeft size={16} aria-hidden="true" /> Home
        </Link>
      </header>
      <main className={styles.layout}>
        <aside className={styles.campus} aria-label="Don Bosco Institute of Technology">
          <Image src="/dbit-campus.jpg" alt="" fill sizes="(max-width: 960px) 100vw, 46vw" className={styles.photo} />
          <div className={styles.campusCopy}>
            <p>Don Bosco Institute of Technology, Mumbai</p>
            <strong>Incubation<br /> at DBIT.</strong>
          </div>
        </aside>
        <div className={styles.formPanel}>
          <div className={styles.formInner}>
            <Suspense fallback={<div className={styles.loading} role="status">Loading account form…</div>}>
              {children}
            </Suspense>
          </div>
        </div>
      </main>
    </div>
  );
}
