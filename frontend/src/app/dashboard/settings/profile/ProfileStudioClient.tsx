'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  User as UserIcon,
  GraduationCap,
  Award,
  Brain,
  ShieldCheck,
  CheckCircle2,
  BookOpen,
  FileText,
  Layers,
  Coins,
  Download,
  Copy,
  Check,
  RefreshCw,
  Accessibility,
  CreditCard,
  History,
  Bot,
  Eye,
  Headphones,
  PenTool,
  Compass,
  Trophy,
  Target,
  Moon,
  Star,
  Building2,
  Mail,
  Calendar,
  ArrowUpRight,
  SlidersHorizontal,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { clearLocalStudyStorage } from '@/lib/localCacheCleanup';
import { motion } from 'motion/react';
import { SPRING_SNAPPY, useAppReducedMotion } from '@/lib/motion';
import { cn, formatAcademicLevel } from '@/lib/utils';
import { CopyableId } from '@/components/ui/copyable-id';
import { RadialRing } from '@/components/ui/sparkline';
import { AvatarEditor } from './AvatarEditor';
import { AcademicSettingsForm } from './AcademicSettingsForm';
import { CalibrateTutorDialog } from '@/components/chat/CalibrateTutorDialog';

export interface ProfileRecord {
  id: string;
  email?: string | null;
  full_name?: string | null;
  username?: string | null;
  avatar_url?: string | null;
  role?: string | null;
  institution_id?: string | null;
  degree_programme?: string | null;
  year_of_study?: number | null;
  study_goal?: string | null;
  learning_style?: string | null;
  tutor_name?: string | null;
  tutor_personality?: 'encouraging' | 'strict' | 'funny' | 'neutral' | null;
  reading_level?: number | null;
  tone_preference?: 'academic' | 'casual' | null;
  created_at?: string | null;
}

export interface ScholarStats {
  coursesCount: number;
  lecturesCount: number;
  quizCount: number;
  quizAvgScore: number;
  perfectQuizCount: number;
  flashcardReps: number;
  pastPapersCount: number;
  walletBalance: number;
}

interface VarkQuestion {
  id: number;
  q: string;
  options: { a: string; style: string }[];
}

type StudioTab = 'dossier' | 'pedagogy' | 'achievements' | 'security';

const LEARNING_STYLE_META: Record<
  string,
  {
    label: string;
    tagline: string;
    description: string;
    icon: React.ElementType;
    color: string;
  }
> = {
  visual: {
    label: 'Visual Spatial Learner',
    tagline: 'Diagrams, flowcharts, and structural mapping',
    description:
      'Your AI Tutor prioritizes concept maps, spatial analogies, and structured visual tables when explaining complex slides.',
    icon: Eye,
    color: 'text-sky-500 bg-sky-500/10 border-sky-500/25',
  },
  auditory: {
    label: 'Auditory Verbal Learner',
    tagline: 'Spoken walkthroughs, Socratic dialogue, and rhythm',
    description:
      'Your AI Tutor emphasizes conversational step-by-step reasoning, mnemonic cadence, and verbalized derivations.',
    icon: Headphones,
    color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/25',
  },
  reading_writing: {
    label: 'Reading / Writing Scholar',
    tagline: 'Formal definitions, structured prose, and Cornell notes',
    description:
      'Your AI Tutor structures explanations as rigorous textbook-grade outlines, theorem statements, and precise definitions.',
    icon: PenTool,
    color: 'text-primary bg-primary/10 border-primary/25',
  },
  kinaesthetic: {
    label: 'Kinaesthetic Applied Learner',
    tagline: 'Worked problems, simulations, and real-world applications',
    description:
      'Your AI Tutor leads with concrete worked examples, numerical boundary cases, and interactive practice problems.',
    icon: Compass,
    color: 'text-amber-500 bg-amber-500/10 border-amber-500/25',
  },
};

export function ProfileStudioClient({
  initialProfile,
  institutionName,
  institutionAbbr,
  stats,
  initialEarnedBadges,
}: {
  initialProfile: ProfileRecord;
  institutionName: string;
  institutionAbbr?: string | null;
  stats: ScholarStats;
  initialEarnedBadges: string[];
}) {
  const [activeTab, setActiveTab] = useState<StudioTab>('dossier');
  const [profile, setProfile] = useState<ProfileRecord>(initialProfile);
  const [earnedBadges, setEarnedBadges] = useState<string[]>(initialEarnedBadges);
  const [syncingBadges, setSyncingBadges] = useState(false);

  // AI Tutor Pedagogy Preferences State
  const [tutorName, setTutorName] = useState(initialProfile.tutor_name || 'Uni');
  const [tutorPersonality, setTutorPersonality] = useState<
    'encouraging' | 'strict' | 'funny' | 'neutral'
  >(initialProfile.tutor_personality || 'encouraging');
  const [readingLevel, setReadingLevel] = useState<number>(initialProfile.reading_level || 3);
  const [tonePreference, setTonePreference] = useState<'academic' | 'casual'>(
    initialProfile.tone_preference || 'academic'
  );
  const [savingPedagogy, setSavingPedagogy] = useState(false);
  const [isCalibrateOpen, setIsCalibrateOpen] = useState(false);

  // VARK Diagnostic State
  const [varkQuestions, setVarkQuestions] = useState<VarkQuestion[]>([]);
  const [varkAnswers, setVarkAnswers] = useState<Record<string, string>>({});
  const [varkCounts, setVarkCounts] = useState<Record<string, number> | null>(null);
  const [submittingVark, setSubmittingVark] = useState(false);

  const [copiedId, setCopiedId] = useState(false);
  const [loadingVark, setLoadingVark] = useState(true);
  const [clearingLocalCache, setClearingLocalCache] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const router = useRouter();
  const reducedMotion = useAppReducedMotion();

  useEffect(() => {
    let active = true;
    fetch('/api/profile/personality')
      .then((r) => (r.ok ? r.json() : { questions: [] }))
      .then((data: { questions?: VarkQuestion[] }) => {
        if (active && Array.isArray(data.questions)) {
          setVarkQuestions(data.questions);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingVark(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Completeness checklist calculation
  const completeness = useMemo(() => {
    const items = [
      { label: 'Full Name', done: Boolean(profile.full_name?.trim()) },
      { label: 'Scholar Handle (@username)', done: Boolean(profile.username?.trim()) },
      { label: 'Profile Avatar / Monogram', done: Boolean(profile.avatar_url?.trim()) },
      {
        label: 'University Institution',
        done: Boolean(institutionName && institutionName !== 'Not provided'),
      },
      { label: 'Degree Programme', done: Boolean(profile.degree_programme?.trim()) },
      { label: 'Academic Level (Level 100 - 400)', done: Boolean(profile.year_of_study) },
      { label: 'Semester Study Goal', done: Boolean(profile.study_goal?.trim()) },
      { label: 'VARK Learning Modality', done: Boolean(profile.learning_style) },
    ];
    const completedCount = items.filter((i) => i.done).length;
    const pct = Math.round((completedCount / items.length) * 100);
    return { items, completedCount, total: items.length, pct };
  }, [profile, institutionName]);

  // Academic Milestone Badges Catalog with live progress
  const badgeCatalog = useMemo(
    () => [
      {
        id: 'quiz_10',
        name: 'Quiz Rookie',
        description: 'Complete 10 course comprehension quizzes',
        icon: FileText,
        current: stats.quizCount,
        target: 10,
        unit: 'quizzes',
      },
      {
        id: 'quiz_100',
        name: 'Quiz Champion',
        description: 'Complete 100 cumulative course quizzes',
        icon: Trophy,
        current: stats.quizCount,
        target: 100,
        unit: 'quizzes',
      },
      {
        id: 'perfect',
        name: 'Perfectionist',
        description: 'Score 100% accuracy on any course quiz',
        icon: Target,
        current: stats.perfectQuizCount > 0 ? 1 : 0,
        target: 1,
        unit: 'perfect score',
      },
      {
        id: 'fc_100',
        name: 'Card Shark',
        description: 'Complete 100 spaced-repetition flashcard reviews',
        icon: Layers,
        current: stats.flashcardReps,
        target: 100,
        unit: 'reviews',
      },
      {
        id: 'fc_1000',
        name: 'Memory Master',
        description: 'Complete 1,000 spaced-repetition flashcard reviews',
        icon: Brain,
        current: stats.flashcardReps,
        target: 1000,
        unit: 'reviews',
      },
      {
        id: 'paper_5',
        name: 'Exam Veteran',
        description: 'Complete 5 timed past-paper examination simulations',
        icon: Award,
        current: stats.pastPapersCount,
        target: 5,
        unit: 'papers',
      },
      {
        id: 'all_courses',
        name: 'Polymath Scholar',
        description: 'Enroll and study across 5 or more university courses',
        icon: Star,
        current: stats.coursesCount,
        target: 5,
        unit: 'courses',
      },
      {
        id: 'night_owl',
        name: 'Late-Night Researcher',
        description: 'Log a deep study session after 11:00 PM',
        icon: Moon,
        current: earnedBadges.includes('night_owl') ? 1 : 0,
        target: 1,
        unit: 'session',
      },
    ],
    [stats, earnedBadges]
  );

  const handleSavePedagogy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPedagogy(true);
    try {
      const res = await fetch('/api/profile/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tutor_name: tutorName.trim() || 'Uni',
          tutor_personality: tutorPersonality,
          reading_level: readingLevel,
          tone_preference: tonePreference,
        }),
      });
      if (!res.ok) throw new Error('Failed to save AI Tutor pedagogy preferences');
      setProfile((prev) => ({
        ...prev,
        tutor_name: tutorName.trim() || 'Uni',
        tutor_personality: tutorPersonality,
        reading_level: readingLevel,
        tone_preference: tonePreference,
      }));
      toast.success('AI Tutor pedagogy calibrated');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save preferences');
    } finally {
      setSavingPedagogy(false);
    }
  };

  const handleSubmitVark = async () => {
    if (Object.keys(varkAnswers).length < varkQuestions.length) {
      toast.error('Please answer all 5 diagnostic questions to compute your learning modality.');
      return;
    }
    setSubmittingVark(true);
    try {
      const res = await fetch('/api/profile/personality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: varkAnswers }),
      });
      const data = (await res.json()) as {
        style?: string;
        counts?: Record<string, number>;
        error?: string;
      };
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Could not compute VARK profile');
      }
      if (data.style) {
        setProfile((prev) => ({ ...prev, learning_style: data.style || null }));
      }
      if (data.counts) {
        setVarkCounts(data.counts);
      }
      toast.success('Learning modality calibrated and saved to your AI Tutor');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit diagnostic');
    } finally {
      setSubmittingVark(false);
    }
  };

  const handleSyncBadges = async () => {
    setSyncingBadges(true);
    try {
      const res = await fetch('/api/profile/badges/check', { method: 'POST' });
      const data = (await res.json()) as { newBadges?: string[] };
      if (!res.ok) throw new Error('Could not verify badges');
      const newlyUnlocked = Array.isArray(data.newBadges) ? data.newBadges : [];
      if (newlyUnlocked.length > 0) {
        setEarnedBadges((prev) => Array.from(new Set([...prev, ...newlyUnlocked])));
        toast.success(`Unlocked ${newlyUnlocked.length} new academic badge(s)!`);
      } else {
        toast.success('All milestone badges are up to date');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to sync badges');
    } finally {
      setSyncingBadges(false);
    }
  };

  const handleExportDossier = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      scholarIdentity: {
        id: profile.id,
        fullName: profile.full_name,
        username: profile.username,
        email: profile.email,
        institution: institutionName,
        degreeProgramme: profile.degree_programme,
        yearOfStudy: profile.year_of_study,
        studyGoal: profile.study_goal,
      },
      aiPedagogyCalibration: {
        tutorName,
        tutorPersonality,
        readingLevel,
        tonePreference,
        learningStyle: profile.learning_style,
      },
      empiricalMetrics: stats,
      unlockedBadges: earnedBadges,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `unistudy-profile-${profile.username || 'backup'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Account data exported as JSON');
  };

  const handleCopyScholarId = async () => {
    const handleText = profile.username ? `@${profile.username}` : profile.id;
    await navigator.clipboard.writeText(handleText);
    setCopiedId(true);
    toast.success(`Copied ${handleText} to clipboard`);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const currentLearningStyleMeta = profile.learning_style
    ? LEARNING_STYLE_META[profile.learning_style]
    : null;

  return (
    <div className="max-w-[1440px] mx-auto space-y-6 pb-12">
      {/* Clean Account & Profile Header (No 'Mr. Ranedeer', 'Dossier', or 4-Card Telemetry Strip) */}
      <header className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-border/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
            Student Profile &amp; Tutor Preferences
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
            Update your university programme details, customize how your study tutor explains concepts, and view your study milestones.
          </p>
        </div>

        {/* Settings Suite Navigation */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-border bg-muted/40 p-1">
            <Link
              href="/dashboard/settings/profile"
              className="inline-flex items-center gap-1.5 rounded-lg bg-background text-foreground shadow-xs px-3 py-1.5 text-xs font-semibold transition-colors"
            >
              <UserIcon className="w-3.5 h-3.5 text-primary" />
              Profile
            </Link>
            <Link
              href="/dashboard/settings/accessibility"
              className="inline-flex items-center gap-1.5 rounded-lg text-muted-foreground hover:text-foreground px-3 py-1.5 text-xs font-semibold transition-colors"
            >
              <Accessibility className="w-3.5 h-3.5" />
              Accessibility
            </Link>
            <Link
              href="/dashboard/settings/billing"
              className="inline-flex items-center gap-1.5 rounded-lg text-muted-foreground hover:text-foreground px-3 py-1.5 text-xs font-semibold transition-colors"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Billing
            </Link>
            <Link
              href="/dashboard/settings/billing/audit"
              className="inline-flex items-center gap-1.5 rounded-lg text-muted-foreground hover:text-foreground px-3 py-1.5 text-xs font-semibold transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              Usage History
            </Link>
          </div>
        </div>
      </header>

      {/* Profile Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-muted/30 p-1">
          {(
            [
              { id: 'dossier', label: 'Academic Profile', icon: GraduationCap },
              { id: 'pedagogy', label: 'Tutor & Learning Style', icon: Brain },
              {
                id: 'achievements',
                label: `Study Milestones (${earnedBadges.length}/${badgeCatalog.length})`,
                icon: Trophy,
              },
              { id: 'security', label: 'Account & Security', icon: ShieldCheck },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'relative inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer',
                  isActive
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="profile-studio-active-tab"
                    transition={reducedMotion ? { duration: 0 } : SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-background shadow-xs border border-border/60"
                  />
                )}
                <Icon className="relative z-10 w-3.5 h-3.5 text-primary" />
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 text-xs font-mono text-muted-foreground tabular-nums">
          <span>Profile Completeness</span>
          <RadialRing
            percent={completeness.pct}
            size={34}
            strokeWidth={3.5}
            label={`${completeness.pct}%`}
          />
        </div>
      </div>

      {/* TAB 1: IDENTITY & ACADEMIC DOSSIER */}
      {activeTab === 'dossier' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Cols: Avatar & Academic Settings Form */}
          <div className="lg:col-span-8 rounded-2xl border border-border/80 bg-card p-5 md:p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-primary" />
                Personal &amp; University Credentials
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Configure your academic identity, verified university affiliation, degree programme,
                and semester objective.
              </p>
            </div>

            <AvatarEditor
              initialUrl={profile.avatar_url}
              initialName={profile.full_name || profile.username}
              onAvatarChanged={(newUrl) =>
                setProfile((prev) => ({ ...prev, avatar_url: newUrl }))
              }
            />

            <AcademicSettingsForm
              initialFullName={profile.full_name}
              initialUsername={profile.username}
              initialYear={profile.year_of_study || 1}
              initialDegree={profile.degree_programme || null}
              institutionName={institutionName}
              initialStudyGoal={profile.study_goal}
              onSaved={(updated) =>
                setProfile((prev) => ({
                  ...prev,
                  full_name: updated.full_name,
                  username: updated.username,
                  year_of_study: updated.year_of_study,
                  degree_programme: updated.degree_programme,
                  study_goal: updated.study_goal,
                }))
              }
            />
          </div>

          {/* Right 4 Cols: Live Scholar ID Card & Completeness Checklist */}
          <div className="lg:col-span-4 space-y-5">
            {/* Live University Scholar ID Card */}
            <div className="rounded-2xl border border-border/80 bg-card overflow-hidden">
              <div className="bg-primary/10 border-b border-primary/20 px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-primary" />
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-primary">
                    {institutionAbbr || 'UNISTUDY SCHOLAR ID'}
                  </span>
                </div>
                <span className="rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-mono font-bold uppercase">
                  Active Standing
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex items-center gap-3.5">
                  {profile.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={profile.avatar_url}
                      alt={profile.full_name || 'Scholar'}
                      className="w-14 h-14 rounded-2xl object-cover border border-border shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-2xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary text-xl font-bold font-mono shrink-0">
                      {(profile.full_name || profile.username || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-bold text-foreground truncate">
                      {profile.full_name || 'Unnamed Scholar'}
                    </h3>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-xs font-mono text-primary font-semibold truncate">
                        @{profile.username || 'set_handle'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyScholarId()}
                        className="text-muted-foreground hover:text-foreground cursor-pointer"
                        title="Copy handle"
                      >
                        {copiedId ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-border/60 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5" />
                      Institution
                    </span>
                    <span className="font-semibold text-foreground text-right truncate max-w-[190px]">
                      {institutionName}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <GraduationCap className="w-3.5 h-3.5" />
                      Programme
                    </span>
                    <span className="font-semibold text-foreground text-right truncate max-w-[190px]">
                      {profile.degree_programme || 'Not specified'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Academic Level
                    </span>
                    <span className="font-mono font-semibold text-foreground">
                      {formatAcademicLevel(profile.year_of_study, profile.degree_programme)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" />
                      Verified Email
                    </span>
                    <span className="font-mono text-muted-foreground truncate max-w-[190px]">
                      {profile.email || 'Authenticated'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <Brain className="w-3.5 h-3.5" />
                      Learning Style
                    </span>
                    <span className="font-mono font-semibold text-primary capitalize">
                      {profile.learning_style
                        ? profile.learning_style.replace('_', '/')
                        : 'Not set'}
                    </span>
                  </div>
                </div>

                {profile.study_goal && (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/8 p-3 space-y-1">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-amber-500 font-semibold flex items-center gap-1">
                      <Target className="w-3 h-3" />
                      Active Semester Objective
                    </span>
                    <p className="text-xs font-medium text-foreground leading-relaxed">
                      {profile.study_goal}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Profile Completeness Checklist */}
            <div className="rounded-2xl border border-border/80 bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-foreground">Profile Completeness</h3>
                <span className="text-xs font-mono font-bold text-primary tabular-nums">
                  {completeness.completedCount}/{completeness.total}
                </span>
              </div>

              <div className="space-y-1.5">
                {completeness.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between text-xs py-1 border-b border-border/40 last:border-0"
                  >
                    <span
                      className={cn(
                        item.done ? 'text-foreground font-medium' : 'text-muted-foreground'
                      )}
                    >
                      {item.label}
                    </span>
                    {item.done ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-500">
                        Pending
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 2: TUTOR STYLE & VARK LEARNING DIAGNOSTIC */}
      {activeTab === 'pedagogy' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 6 Cols: Study Tutor Style Configurator */}
          <div className="lg:col-span-6 rounded-2xl border border-border/80 bg-card p-5 md:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                  <Bot className="w-4 h-4 text-primary" />
                  Tutor Style &amp; Depth
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose how your study tutor structures explanations, `/test` practice drills, and
                  `/plan` study roadmaps.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCalibrateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-xs font-semibold text-foreground transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
                  <span>Advanced Tutor Options</span>
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleSavePedagogy(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground block">
                  Tutor Name
                </label>
                <input
                  type="text"
                  value={tutorName}
                  onChange={(e) => setTutorName(e.target.value)}
                  maxLength={30}
                  placeholder="e.g. Uni, Prof. Mensah, Athena"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground block">
                  Teaching Style
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        id: 'encouraging',
                        label: 'Encouraging Mentor',
                        desc: 'Supportive scaffolding with positive reinforcement',
                      },
                      {
                        id: 'strict',
                        label: 'Rigorous Examiner',
                        desc: 'High-bar precision focused on formal proofs & grading criteria',
                      },
                      {
                        id: 'neutral',
                        label: 'Objective Analyst',
                        desc: 'Direct, textbook-grade derivations with zero filler',
                      },
                      {
                        id: 'funny',
                        label: 'Witty Lecturer',
                        desc: 'Memorable analogies and dry academic wit',
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTutorPersonality(item.id)}
                      className={cn(
                        'rounded-xl border p-3 text-left transition-all cursor-pointer',
                        tutorPersonality === item.id
                          ? 'border-primary bg-primary/10 shadow-xs'
                          : 'border-border bg-muted/20 hover:bg-muted/40'
                      )}
                    >
                      <div className="text-xs font-bold text-foreground">{item.label}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                        {item.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    Explanation Depth Tier (1–5)
                  </label>
                  <span className="text-xs font-mono font-bold text-primary">
                    Tier {readingLevel} / 5
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[
                    { lvl: 1, label: 'Intuitive' },
                    { lvl: 2, label: 'Foundation' },
                    { lvl: 3, label: 'Undergrad' },
                    { lvl: 4, label: 'Honours' },
                    { lvl: 5, label: 'Postgrad' },
                  ].map((item) => (
                    <button
                      key={item.lvl}
                      type="button"
                      onClick={() => setReadingLevel(item.lvl)}
                      className={cn(
                        'rounded-xl border py-2 px-1 text-center transition-colors cursor-pointer',
                        readingLevel === item.lvl
                          ? 'border-primary bg-primary text-primary-foreground font-bold'
                          : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <div className="text-xs font-mono">{item.lvl}</div>
                      <div className="text-[10px] truncate">{item.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground block">
                  Writing Tone
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'academic', label: 'Formal Academic' },
                      { id: 'casual', label: 'Conversational Study Partner' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTonePreference(t.id)}
                      className={cn(
                        'rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer',
                        tonePreference === t.id
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-border/60 flex items-center justify-between">
                <Link
                  href="/dashboard/settings/accessibility"
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                >
                  Open Display &amp; Font Preferences
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
                <button
                  type="submit"
                  disabled={savingPedagogy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {savingPedagogy ? 'Saving...' : 'Save Tutor Style'}
                </button>
              </div>
            </form>
          </div>

          {/* Right 6 Cols: Interactive VARK Learning Style Diagnostic + 4-Axis SVG Radar */}
          <div className="lg:col-span-6 rounded-2xl border border-border/80 bg-card p-5 md:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                  <Brain className="w-4 h-4 text-emerald-500" />
                  VARK Learning Style Quiz
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Answer 5 study-preference scenarios to tailor explanations to Visual, Auditory,
                  Reading/Writing, or Kinaesthetic strengths.
                </p>
              </div>
              {currentLearningStyleMeta && (
                <span
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold shrink-0',
                    currentLearningStyleMeta.color
                  )}
                >
                  {currentLearningStyleMeta.label}
                </span>
              )}
            </div>

            {(currentLearningStyleMeta || varkCounts) && (() => {
              const rawV = varkCounts?.visual ?? (profile.learning_style === 'visual' ? 4 : 2);
              const rawA = varkCounts?.auditory ?? (profile.learning_style === 'auditory' ? 4 : 2);
              const rawR = varkCounts?.reading_writing ?? (profile.learning_style === 'reading_writing' ? 4 : 2);
              const rawK = varkCounts?.kinaesthetic ?? (profile.learning_style === 'kinaesthetic' ? 4 : 2);
              const cx = 80;
              const cy = 80;
              const maxR = 54;
              const norm = (n: number) => Math.max(0.22, Math.min(1, n / 5));
              const pts = [
                `${cx},${cy - maxR * norm(rawV)}`,
                `${cx + maxR * norm(rawA)},${cy}`,
                `${cx},${cy + maxR * norm(rawR)}`,
                `${cx - maxR * norm(rawK)},${cy}`,
              ].join(' ');
              return (
                <div className="rounded-xl border border-border/70 bg-muted/15 p-4 flex flex-col sm:flex-row items-center gap-4">
                  <svg
                    width="160"
                    height="160"
                    viewBox="0 0 160 160"
                    className="shrink-0 overflow-visible"
                    aria-label="4-axis VARK learning modality radar"
                  >
                    {[0.35, 0.7, 1].map((ring) => (
                      <polygon
                        key={ring}
                        points={`${cx},${cy - maxR * ring} ${cx + maxR * ring},${cy} ${cx},${cy + maxR * ring} ${cx - maxR * ring},${cy}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                        className="text-border"
                      />
                    ))}
                    <line x1={cx} y1={cy - maxR} x2={cx} y2={cy + maxR} stroke="currentColor" strokeWidth="1" className="text-border/70" />
                    <line x1={cx - maxR} y1={cy} x2={cx + maxR} y2={cy} stroke="currentColor" strokeWidth="1" className="text-border/70" />
                    <polygon
                      points={pts}
                      fill="#D89A06"
                      fillOpacity="0.22"
                      stroke="#D89A06"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <text x={cx} y={16} textAnchor="middle" className="fill-foreground text-[9px] font-mono font-bold">
                      Visual ({rawV})
                    </text>
                    <text x={154} y={cy + 3} textAnchor="end" className="fill-foreground text-[9px] font-mono font-bold">
                      Aud ({rawA})
                    </text>
                    <text x={cx} y={152} textAnchor="middle" className="fill-foreground text-[9px] font-mono font-bold">
                      Read ({rawR})
                    </text>
                    <text x={6} y={cy + 3} textAnchor="start" className="fill-foreground text-[9px] font-mono font-bold">
                      Kin ({rawK})
                    </text>
                  </svg>
                  <div className="space-y-1.5 text-left flex-1">
                    {currentLearningStyleMeta && (
                      <>
                        <div className="flex items-center gap-2">
                          <currentLearningStyleMeta.icon className="w-4 h-4 text-primary shrink-0" />
                          <span className="text-xs font-bold text-foreground">
                            {currentLearningStyleMeta.label}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {currentLearningStyleMeta.description}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="space-y-4 max-h-[420px] overflow-y-auto pr-1">
              {loadingVark ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="rounded-xl border border-border/60 p-4 space-y-2.5 animate-pulse">
                      <div className="h-3.5 w-3/4 rounded bg-muted" />
                      <div className="grid grid-cols-2 gap-2">
                        <div className="h-8 rounded-lg bg-muted/70" />
                        <div className="h-8 rounded-lg bg-muted/70" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                varkQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-xl border border-border/70 bg-muted/15 p-3.5 space-y-2.5"
                  >
                    <p className="text-xs font-bold text-foreground">
                      <span className="font-mono text-primary mr-1.5">Q{idx + 1}.</span>
                      {q.q}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {q.options.map((opt) => {
                        const selected = varkAnswers[String(q.id)] === opt.style;
                        return (
                          <button
                            key={opt.style}
                            type="button"
                            onClick={() =>
                              setVarkAnswers((prev) => ({ ...prev, [String(q.id)]: opt.style }))
                            }
                            className={cn(
                              'rounded-lg border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                              selected
                                ? 'border-primary bg-primary/15 text-foreground font-semibold'
                                : 'border-border bg-background hover:bg-muted/50 text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {opt.a}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {varkCounts && (
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  Modality Breakdown
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['visual', 'auditory', 'reading_writing', 'kinaesthetic'] as const).map(
                    (mod) => (
                      <div
                        key={mod}
                        className="rounded-lg border border-border bg-background p-2 text-center"
                      >
                        <div className="text-sm font-bold font-mono text-foreground">
                          {varkCounts[mod] || 0}/5
                        </div>
                        <div className="text-[10px] text-muted-foreground capitalize">
                          {mod.replace('_', '/')}
                        </div>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-border/60">
              <span className="text-xs font-mono text-muted-foreground">
                {Object.keys(varkAnswers).length}/{varkQuestions.length || 5} scenarios answered
              </span>
              <button
                type="button"
                onClick={() => void handleSubmitVark()}
                disabled={submittingVark}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {submittingVark ? 'Calibrating...' : 'Compute & Save Modality'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: ACADEMIC MILESTONES & BADGES VAULT */}
      {activeTab === 'achievements' && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                Verified Academic Milestone Vault
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Badges are automatically verified against your quiz attempts, spaced-repetition
                flashcard reviews, and completed past-paper simulations.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSyncBadges()}
              disabled={syncingBadges}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 self-start sm:self-auto"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', syncingBadges && 'animate-spin')} />
              {syncingBadges ? 'Verifying Milestones...' : 'Verify & Sync Badges'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {badgeCatalog.map((badge) => {
              const Icon = badge.icon;
              const isUnlocked =
                earnedBadges.includes(badge.id) || badge.current >= badge.target;
              const progressPct = Math.min(
                100,
                Math.round((badge.current / Math.max(1, badge.target)) * 100)
              );

              return (
                <div
                  key={badge.id}
                  className={cn(
                    'rounded-2xl border p-5 flex flex-col justify-between space-y-4 transition-all',
                    isUnlocked
                      ? 'border-emerald-500/40 bg-emerald-500/5 shadow-xs'
                      : 'border-border/80 bg-card opacity-85'
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-xl border flex items-center justify-center',
                          isUnlocked
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-500'
                            : 'bg-muted/40 border-border text-muted-foreground'
                        )}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <span
                        className={cn(
                          'rounded-md px-2 py-0.5 text-[10px] font-mono font-bold uppercase',
                          isUnlocked
                            ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {isUnlocked ? 'Unlocked' : 'In Progress'}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-foreground">{badge.name}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                        {badge.description}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-border/60">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-muted-foreground">
                        {Math.min(badge.current, badge.target)} / {badge.target} {badge.unit}
                      </span>
                      <span
                        className={cn(
                          'font-bold',
                          isUnlocked ? 'text-emerald-500' : 'text-foreground'
                        )}
                      >
                        {progressPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          isUnlocked ? 'bg-emerald-500' : 'bg-primary'
                        )}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 4: ACCOUNT, SECURITY & DATA EXPORT */}
      {activeTab === 'security' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-2xl border border-border/80 bg-card p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Account &amp; Session Security
                </h2>
                <p className="text-xs text-muted-foreground">
                  Your courses, notes, and attempts are isolated to your student account.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 text-xs">
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Account ID</span>
                <CopyableId value={profile.id} truncateLength={10} toastMessage="Account ID copied" />
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between">
                <span className="text-muted-foreground">Verified Email</span>
                <span className="font-mono text-foreground">{profile.email || 'Verified'}</span>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between">
                <span className="text-muted-foreground">Account Role</span>
                <span className="font-mono uppercase font-bold text-primary">
                  {profile.role || 'student'}
                </span>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between">
                <span className="text-muted-foreground">Study Credits</span>
                <Link
                  href="/dashboard/settings/billing"
                  className="font-mono font-bold text-primary hover:underline inline-flex items-center gap-1 tabular-nums"
                >
                  <Coins className="w-3.5 h-3.5" />
                  {(stats.walletBalance > 500
                    ? (stats.walletBalance / 100).toFixed(2).replace(/\.00$/, '')
                    : String(stats.walletBalance))}{' '}
                  credits
                </Link>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-2xl border border-border/80 bg-card p-6 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <Download className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Account Data Export (JSON)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Download a portable copy of your academic profile, tutor settings, and study milestones.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border/70 bg-muted/20 p-3.5 text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground">Included in Account Backup:</p>
                <p>• University programme, academic level, and semester study goals</p>
                <p>• Study tutor explanation preferences and preferred learning style</p>
                <p>• Quiz scores, flashcard review counts, and earned study badges</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border/60">
              <Link
                href="/forgot-password"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-muted/40 hover:bg-muted px-3.5 py-2 text-xs font-semibold text-foreground transition-colors"
              >
                Reset Account Password
              </Link>

              <button
                type="button"
                onClick={handleExportDossier}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Account Data
              </button>
            </div>
          </div>

          {/* Offline Cache Wipe (Shared Device Protection) + Act 843 Self-Service Account Erasure */}
          <div className="lg:col-span-12 rounded-2xl border border-border/80 bg-card p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-foreground">Shared Device Privacy</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Signing out clears session cookies automatically, or you can manually clear locally cached lecture decks, slide notes, and IndexedDB offline vaults on this browser anytime.
              </p>
              <button
                type="button"
                disabled={clearingLocalCache}
                onClick={async () => {
                  setClearingLocalCache(true);
                  try {
                    const res = await clearLocalStudyStorage();
                    toast.success(
                      `Cleared ${res.clearedLocalStorageKeys} local storage keys and offline IndexedDB caches.`
                    );
                  } catch {
                    toast.error('Failed to clear local device cache.');
                  } finally {
                    setClearingLocalCache(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-muted/40 hover:bg-muted px-3.5 py-2 text-xs font-semibold text-foreground transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', clearingLocalCache && 'animate-spin')} />
                {clearingLocalCache ? 'Clearing Cache...' : 'Clear Local Study Cache'}
              </button>
            </div>

            <div className="space-y-3 md:border-l md:border-border/60 md:pl-6">
              <div className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <h3 className="text-sm font-bold">Permanent Account Erasure (Act 843)</h3>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Exercise your statutory right to erasure: permanently delete your UniStudy AI login, profile, courses, notes, flashcards, and past paper records. This cannot be undone.
              </p>
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmationText('');
                  setDeleteDialogOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-destructive/40 bg-destructive/10 hover:bg-destructive hover:text-destructive-foreground px-3.5 py-2 text-xs font-semibold text-destructive transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete My Account
              </button>
            </div>
          </div>

          {deleteDialogOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
              <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-destructive/10 text-destructive flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base font-bold text-foreground">Permanently delete your account?</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      All courses, slides, notes, flashcards, quiz attempts, and unused credits will be permanently erased. Export your JSON data first if needed.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground block">
                    Type <span className="font-mono text-destructive">DELETE</span> to confirm
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmationText}
                    onChange={(e) => setDeleteConfirmationText(e.target.value)}
                    placeholder="DELETE"
                    className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs font-mono focus:outline-hidden focus:ring-2 focus:ring-destructive/40"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => setDeleteDialogOpen(false)}
                    className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingAccount || deleteConfirmationText !== 'DELETE'}
                    onClick={async () => {
                      setDeletingAccount(true);
                      try {
                        const res = await fetch('/api/account/delete', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ confirmation: deleteConfirmationText }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok) {
                          throw new Error(data.error || 'Could not delete account.');
                        }
                        await clearLocalStudyStorage({ clearAuthCookies: true });
                        toast.success('Your account and local data have been deleted.');
                        router.replace('/');
                        router.refresh();
                      } catch (err: any) {
                        toast.error(err?.message || 'Account deletion failed.');
                      } finally {
                        setDeletingAccount(false);
                      }
                    }}
                    className="rounded-xl bg-destructive text-destructive-foreground hover:bg-destructive/90 px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {deletingAccount ? 'Deleting...' : 'Confirm Permanent Deletion'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Calibrate AI Study Tutor Dialog */}
      <CalibrateTutorDialog
        open={isCalibrateOpen}
        onOpenChange={setIsCalibrateOpen}
        onSaved={(updated) => {
          setTutorName(updated.tutor_name);
          setTutorPersonality(updated.tutor_personality as any);
          setTonePreference(updated.tutor_tone as any);
        }}
      />
    </div>
  );
}

