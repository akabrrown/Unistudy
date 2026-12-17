# UniStudy Navigation System

## 1) Inspection (before changes)

- **Routes/shells:** Public marketing pages (`/`, `/features`, `/pricing`, `/about`, `/contact`, `/support`, legal pages) use `MarketingNavbar`/footer. Authenticated student area lives under `/dashboard/*` and is wrapped by `frontend/src/app/dashboard/layout.tsx` -> `DashboardShell`. Admin lives under `/admin/*` with `AdminSidebarNav` (`frontend/src/app/admin/layout.tsx`, server-side role enforcement).
- **Roles:** `student` (default dashboard access) and `admin` (admin portal link shown only when `profile.role === 'admin'`; admin routes also enforced server-side in admin layout/actions). No role model changed.
- **Current behavior (before):** Desktop had a persistent/collapsible left sidebar + top header. Mobile used a top hamburger that opened a left off-canvas sheet containing the full nav. Admin had a desktop sidebar + mobile left sheet.
- **Most-used student destinations (by role):** Dashboard, Study Tutor (AI chat), Courses & Slides, Past Exam Papers, Timetable/Calendar (plus quick access to Scanner/Math/Profile/Billing via launcher).

## 2) Signature pattern (chosen for UniStudy)

**Name:** "UPSA Study Dock + More Launcher" (distinct combination)

- **Phone (< 600px / < md):** floating bottom **dock tab bar** with a **raised center primary action** (Study Tutor) + 4 surrounding slots (Dashboard, Courses, Past Papers, More). "More" opens a **bottom-sheet launcher** (searchable, grouped by the same sections as desktop) — secondary sheet, not a hamburger-primary pattern. Slim top bar keeps brand + search/command + theme.
- **Tablet (600–1023px / md):** collapsible **left icon rail** that expands on hover/focus to reveal labels (desktop shell at md+). Content remains single/dual-column responsive via existing layouts.
- **Laptop/desktop (>= 1024px):** persistent **grouped left sidebar** + top header (global search/command palette trigger, context, theme, notifications/profile affordances already present) with collapse/expand rail mode. Grouped sections mirror the mobile launcher.
- **Wide:** same sidebar+header shell; content can use existing multi-column layouts (no route/feature changes).
- **Public website:** existing sticky marketing header retained (separate shell) with mobile menu; not replaced by app dock.

Why: UniStudy is a daily-study workspace; the center Tutor action is the highest-value task, while Courses/Papers/Dashboard are frequent destinations. The dock gives one-thumb access; the searchable More launcher preserves every destination without a cramped tab bar or hamburger-primary UX.

## 3) Implementation (one source of truth)

- **Typed nav config:** `frontend/src/lib/navigation.ts`
  - Exports `STUDENT_NAV_SECTIONS` (grouped sections/items/subitems/icons/routes/keywords/dock flags), `ADMIN_NAV_GROUPS`, `ADMIN_PORTAL_ITEM`, and helpers (`flattenStudentNav`, `getStudentDockConfig`).
  - Student desktop sidebar, mobile dock, and mobile More launcher all render from this config. Admin sidebar renders from `ADMIN_NAV_GROUPS`.
- **Shells by size class:** `DashboardShell` renders mobile top bar + dock (<md) and desktop sidebar/header (md+). `MobileSidebar` is now a controlled bottom-sheet launcher used by "More" (secondary). `AdminSidebarNav` keeps desktop sidebar + mobile sheet.
- **Role-aware:** Admin Portal link rendered only for `profile.role === 'admin'` (from config). Server-side authorization remains the enforcement point (admin layout/actions unchanged).
- **A11y/usability:** 44px+ targets, visible focus rings, keyboard-operable links/buttons/sheets, `aria-label`/`aria-current`/`aria-expanded` on mobile nav controls, current-page indication via active styling + label + `aria-current` (not color alone), reduced-motion respected by existing motion utilities/global reduced-motion CSS. Safe-area padding on dock (`env(safe-area-inset-bottom)`).
- **Transitions:** small 120–200ms color/transform transitions; respects reduced motion.

## 4) How to add a page

1. Add an item to `frontend/src/lib/navigation.ts` in the right section (`STUDENT_NAV_SECTIONS` or `ADMIN_NAV_GROUPS`).
2. Provide: `id`, `label`, `href`, `icon`, optional `keywords`, optional `subItems`.
3. For a top mobile dock slot (student), set `dock: true` (max 3 side slots supported) or `dockPrimary` for the center action (only one). Prefer keeping dock to 5 total destinations.
4. Ensure the route/page exists and server-side auth/role checks allow the intended role.
5. Do not hardcode nav links in shells; they render from config.

## 5) Role rules

- **Student:** sees student workspace/academics/account nav items. No admin-only items.
- **Admin:** sees student nav plus "Admin Portal" entry (desktop sidebar/mobile launcher) linking to `/admin`; admin area has its own admin nav config.
- **Enforcement:** UI hiding is convenience only. Server-side route/layout/action authorization remains authoritative.

## 6) Files changed (navigation)

- `frontend/src/lib/navigation.ts` (new shared typed config)
- `frontend/src/components/layout/DashboardShell.tsx` (dock + launcher + shared config)
- `frontend/src/components/layout/MobileSidebar.tsx` (controlled bottom-sheet More launcher; secondary)
- `frontend/src/components/admin/AdminSidebarNav.tsx` (uses shared admin config)

## 7) Test checklist

- Viewports: 360x800, 414x896, 768x1024, 1024x768, 1280x800, 1440x900 (portrait/landscape where relevant).
- Confirm every destination reachable at each size (dock + More launcher + desktop sidebar).
- Keyboard: Tab/Enter/Space/Escape for launcher, links, command palette.
- Screen reader: nav labels, `aria-current`, dialog labels.
- Roles: student has no admin portal; admin sees admin portal; admin routes still server-protected.
- Safe areas / keyboard / split-screen: dock respects bottom safe area; sheet scrolls.
