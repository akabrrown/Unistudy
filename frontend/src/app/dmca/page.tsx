import React from "react";
import Link from "next/link";
import { CollegiateLegalShell } from "@/components/legal/CollegiateLegalShell";
import { TakedownForm } from "@/components/legal/TakedownForm";

export const dynamic = "force-static";

export const metadata = {
  title: "Copyright & Takedown Policy | UniStudy AI",
  description:
    "How copyright holders, lecturers, and universities can report unauthorized slides or confidential exam papers for rapid removal.",
};

const SECTIONS = [
  { id: "scope", label: "1. Copyright Respect & Safe Harbor" },
  { id: "notice", label: "2. Takedown Notice Requirements" },
  { id: "timeline", label: "3. Review SLA & Repeat Infringers" },
  { id: "submit", label: "4. Submit a Takedown Request" },
];

export default function DmcaPage() {
  return (
    <CollegiateLegalShell
      title="Copyright & Takedown Policy"
      subtitle="Rapid removal channel under the Copyright Act, 2005 (Act 690) of Ghana and international notice-and-takedown standards."
      summaryBanner={
        <>
          <strong>Fast Takedowns:</strong> UniStudy AI isolates user-uploaded slides inside private workspaces. If any copyrighted lecture deck, textbook, or confidential exam paper is uploaded without permission, verified takedown notices are reviewed and acted upon within <strong>48 hours</strong>.
        </>
      }
      sections={SECTIONS}
    >
      <section id="scope" className="space-y-3 scroll-mt-24">
        <h2 className="text-xl font-bold text-[#00004E] dark:text-white tracking-tight">
          1. Respect for authors, lecturers, and universities
        </h2>
        <p>
          UniStudy AI requires every uploader to attest that they have lawful educational permission to study uploaded slides and past question papers. Unauthorized distribution of commercial textbooks, lecturer slides, or confidential examination papers violates our{" "}
          <Link href="/terms" className="text-[#00004E] dark:text-[#D89A06] underline font-semibold">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/academic-integrity" className="text-[#00004E] dark:text-[#D89A06] underline font-semibold">
            Academic Integrity Policy
          </Link>
          .
        </p>
      </section>

      <section id="notice" className="space-y-3 scroll-mt-24">
        <h2 className="text-xl font-bold text-[#00004E] dark:text-white tracking-tight">
          2. Required information in a takedown notice
        </h2>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>Your full name, role (author, lecturer, publisher, or university official), and verifiable email address.</li>
          <li>Exact title, course code, URL, or identifier of the material requested for removal.</li>
          <li>A brief statement explaining why the material is infringing or confidential.</li>
          <li>A good-faith declaration that the use is not authorized by the rights holder or applicable law.</li>
        </ul>
      </section>

      <section id="timeline" className="space-y-3 scroll-mt-24">
        <h2 className="text-xl font-bold text-[#00004E] dark:text-white tracking-tight">
          3. Response timeline and repeat-infringer policy
        </h2>
        <p>
          Complete notices are acknowledged and processed within <strong>48 business hours</strong> (urgent active-exam leak reports are prioritized immediately). Accounts found to repeatedly upload unauthorized materials or leaked exams are permanently suspended.
        </p>
        <p className="text-xs text-muted-foreground">
          Direct designated agent contact:{" "}
          <a href="mailto:unistudy.ai@gmail.com" className="text-[#00004E] dark:text-[#D89A06] underline font-medium">
            unistudy.ai@gmail.com
          </a>
        </p>
      </section>

      <section id="submit" className="space-y-4 scroll-mt-24">
        <h2 className="text-xl font-bold text-[#00004E] dark:text-white tracking-tight">
          4. Submit a takedown or restricted-exam notice
        </h2>
        <TakedownForm />
      </section>
    </CollegiateLegalShell>
  );
}
