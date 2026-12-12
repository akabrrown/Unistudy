'use client';

import React, { useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2, ShieldAlert } from 'lucide-react';

export function TakedownForm() {
  const [reporterName, setReporterName] = useState('');
  const [reporterEmail, setReporterEmail] = useState('');
  const [reporterRole, setReporterRole] = useState('Lecturer / Course Coordinator');
  const [targetUrlOrTitle, setTargetUrlOrTitle] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [reason, setReason] = useState<'copyright' | 'confidential_exam' | 'privacy' | 'other'>('copyright');
  const [details, setDetails] = useState('');
  const [goodFaithConfirmed, setGoodFaithConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSubmittedMessage(null);

    try {
      const res = await fetch('/api/takedown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reporterName,
          reporterEmail,
          reporterRole,
          targetUrlOrTitle,
          courseCode,
          reason,
          details,
          goodFaithConfirmed,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit takedown notice.');
      }
      setSubmittedMessage(
        data.message || 'Your takedown request has been logged for priority review.'
      );
      setReporterName('');
      setReporterEmail('');
      setTargetUrlOrTitle('');
      setCourseCode('');
      setDetails('');
      setGoodFaithConfirmed(false);
    } catch (err: any) {
      setError(err?.message || 'Submission failed. Please retry or email unistudy.ai@gmail.com.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-5 sm:p-6 space-y-4 shadow-2xs"
    >
      <div className="flex items-center gap-2 text-sm font-bold text-[#00004E] dark:text-white">
        <ShieldAlert className="w-4 h-4 text-[#D89A06]" />
        <span>Submit Copyright or Restricted Exam Notice</span>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {submittedMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{submittedMessage}</span>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4 text-xs">
        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Full Name / Authority *</span>
          <input
            type="text"
            required
            value={reporterName}
            onChange={(e) => setReporterName(e.target.value)}
            placeholder="e.g. Dr. Kwame Mensah"
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          />
        </label>

        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Contact Email *</span>
          <input
            type="email"
            required
            value={reporterEmail}
            onChange={(e) => setReporterEmail(e.target.value)}
            placeholder="name@institution.edu.gh"
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          />
        </label>

        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Role / Relationship *</span>
          <input
            type="text"
            required
            value={reporterRole}
            onChange={(e) => setReporterRole(e.target.value)}
            placeholder="Rights Holder, Lecturer, Registry Officer, Student"
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          />
        </label>

        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Course Code (optional)</span>
          <input
            type="text"
            value={courseCode}
            onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
            placeholder="e.g. DCIT 301"
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          />
        </label>
      </div>

      <div className="grid sm:grid-cols-2 gap-4 text-xs">
        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Material Title, URL, or ID *</span>
          <input
            type="text"
            required
            value={targetUrlOrTitle}
            onChange={(e) => setTargetUrlOrTitle(e.target.value)}
            placeholder="Link or exact file title on UniStudy"
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          />
        </label>

        <label className="space-y-1.5 block">
          <span className="font-semibold text-foreground">Reason for Removal *</span>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value as any)}
            className="w-full h-9 rounded-xl border border-border bg-background px-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
          >
            <option value="copyright">Copyright infringement (unauthorized material)</option>
            <option value="confidential_exam">Confidential / leaked active exam paper</option>
            <option value="privacy">Personal or sensitive third-party data exposure</option>
            <option value="other">Other legal or academic policy concern</option>
          </select>
        </label>
      </div>

      <label className="space-y-1.5 block text-xs">
        <span className="font-semibold text-foreground">Verification &amp; Details *</span>
        <textarea
          required
          minLength={15}
          rows={4}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Identify the copyrighted work or restricted examination, and confirm your authority to request removal."
          className="w-full rounded-xl border border-border bg-background p-3 focus:outline-hidden focus:ring-2 focus:ring-[#D89A06]/50"
        />
      </label>

      <label className="flex items-start gap-2.5 text-xs text-muted-foreground cursor-pointer select-none">
        <input
          type="checkbox"
          required
          checked={goodFaithConfirmed}
          onChange={(e) => setGoodFaithConfirmed(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-border accent-[#00004E] dark:accent-[#D89A06] cursor-pointer shrink-0"
        />
        <span className="leading-relaxed">
          I declare in good faith that the identified material is not authorized by the rights holder, university, or law, and that the information in this notice is accurate.
        </span>
      </label>

      <button
        type="submit"
        disabled={submitting || !goodFaithConfirmed}
        className="inline-flex items-center gap-2 rounded-xl bg-[#00004E] hover:bg-[#000038] text-white dark:bg-[#D89A06] dark:text-[#00004E] dark:hover:bg-[#c48b05] px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
      >
        {submitting ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Submitting Notice...</span>
          </>
        ) : (
          <span>Submit Takedown Notice</span>
        )}
      </button>
    </form>
  );
}
