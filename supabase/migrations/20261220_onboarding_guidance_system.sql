-- Onboarding & user guidance system (persistent progress + admin-manageable help content)

create table if not exists public.user_onboarding_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  welcome_completed_at timestamptz,
  welcome_dismissed_at timestamptz,
  checklist_dismissed_at timestamptz,
  tours jsonb not null default '{}'::jsonb,
  checklist jsonb not null default '{}'::jsonb,
  last_tutorial_key text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.user_onboarding_progress enable row level security;

drop policy if exists "Users manage own onboarding progress" on public.user_onboarding_progress;
create policy "Users manage own onboarding progress"
  on public.user_onboarding_progress
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.help_articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  category text not null,
  title text not null,
  body text not null,
  role text not null default 'all' check (role in ('all','student','admin')),
  sort_order integer not null default 0,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.help_articles enable row level security;

drop policy if exists "Authenticated users can read published help articles" on public.help_articles;
create policy "Authenticated users can read published help articles"
  on public.help_articles
  for select
  to authenticated
  using (
    published = true
    and (
      role = 'all'
      or (role = 'student' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('student','admin')))
      or (role = 'admin' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
    )
  );

drop policy if exists "Admins manage help articles" on public.help_articles;
create policy "Admins manage help articles"
  on public.help_articles
  for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create table if not exists public.onboarding_checklist_items (
  id uuid primary key default gen_random_uuid(),
  item_key text not null unique,
  role text not null default 'student' check (role in ('all','student','admin')),
  title text not null,
  description text not null,
  href text not null,
  sort_order integer not null default 0,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.onboarding_checklist_items enable row level security;

drop policy if exists "Authenticated users can read enabled checklist items" on public.onboarding_checklist_items;
create policy "Authenticated users can read enabled checklist items"
  on public.onboarding_checklist_items
  for select
  to authenticated
  using (enabled = true and (role = 'all' or role = 'student' or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')));

drop policy if exists "Admins manage checklist items" on public.onboarding_checklist_items;
create policy "Admins manage checklist items"
  on public.onboarding_checklist_items
  for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- Seed default help articles (idempotent)
insert into public.help_articles (slug, category, title, body, role, sort_order, published)
values
('getting-started', 'Getting Started', 'Getting started with UniStudy', 'Welcome to UniStudy.

1. Create or open a course from Courses & Slides.
2. Upload your lecture slides/PDFs so the tutor can answer from your materials.
3. Open Study Tutor to ask questions and get slide-grounded explanations.
4. Use Past Exam Papers to practice real exam-style questions.
5. Add deadlines in Timetable & Calendar to stay on track.

Tip: Use the Help Center anytime to replay the guided tour.', 'student', 10, true),
('courses-and-slides', 'Modules', 'Courses & Slides', 'Courses keep your materials organized by class.

- Create a course for each subject.
- Open a course to view lecture decks and workspace tools.
- Upload slides/PDFs from the course area.
- Open a lecture to read slide-by-slide, chat about a slide, and generate study aids.

If a course card is clicked, UniStudy opens the slides view for that course.', 'student', 20, true),
('study-tutor', 'Modules', 'Study Tutor (AI)', 'Study Tutor answers questions using your uploaded course materials when available.

How to use it well:
- Ask specific questions (e.g. "Explain slide 5 in simple terms").
- Mention the course/topic.
- Use follow-up questions to go deeper.
- For exam prep, ask for practice questions and marking-scheme style answers.', 'student', 30, true),
('past-papers', 'Modules', 'Past Exam Papers', 'Past Exam Papers lets you practice real questions.

- Browse papers by course/code.
- Open a paper to view/download pages.
- Practice under timed conditions when available.
- Use results to identify weak topics and revisit slides.', 'student', 40, true),
('calendar', 'Modules', 'Timetable & Calendar', 'Use the calendar to plan study sessions and track deadlines.

- Add exams, assignments, and study sessions.
- Switch between calendar and timetable views.
- Review upcoming items before they are due.', 'student', 50, true),
('billing-and-passes', 'Account', 'Passes & Billing', 'UniStudy uses passes/credits for AI-powered actions.

- Your wallet/balance is shown in the dashboard.
- Top up when needed from Passes & Billing.
- If an action fails due to quota/credits, check your balance and try again.', 'student', 60, true),
('troubleshooting', 'Troubleshooting', 'Common issues', 'If something is not showing:
- Refresh the page after a new deployment.
- Confirm you are logged into the correct account.
- Check your internet connection.
- For course/past-paper visibility issues, ensure you are enrolled/using the right course and try again.

If a form fails to submit, your entered values should remain so you can retry.', 'student', 70, true),
('admin-overview', 'Admin', 'Admin portal overview', 'Admins can manage users, content, announcements, support, billing operations, and platform settings from the Admin Portal.

Use role-based access and audit logs for sensitive actions.', 'admin', 10, true)
on conflict (slug) do update set
  category = excluded.category,
  title = excluded.title,
  body = excluded.body,
  role = excluded.role,
  sort_order = excluded.sort_order,
  published = excluded.published,
  updated_at = now();

insert into public.onboarding_checklist_items (item_key, role, title, description, href, sort_order, enabled)
values
('create_course', 'student', 'Create your first course', 'Add a course so your slides and study tools are organized.', '/dashboard/courses?action=new', 10, true),
('upload_slides', 'student', 'Upload lecture slides', 'Upload a PDF/PPT so UniStudy can ground explanations in your material.', '/dashboard/courses', 20, true),
('ask_tutor', 'student', 'Ask the Study Tutor a question', 'Try asking for an explanation of a topic from your course.', '/dashboard/chat', 30, true),
('practice_past_paper', 'student', 'Practice a past paper', 'Open a past paper and test your understanding.', '/dashboard/past-papers', 40, true),
('plan_schedule', 'student', 'Add a study or exam date', 'Use the calendar to plan your next study session.', '/dashboard/calendar?action=add', 50, true)
on conflict (item_key) do update set
  role = excluded.role,
  title = excluded.title,
  description = excluded.description,
  href = excluded.href,
  sort_order = excluded.sort_order,
  enabled = excluded.enabled,
  updated_at = now();
