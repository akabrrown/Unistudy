export type TourStepConfig = {
  id: string;
  title: string;
  description: string;
  href: string; // route to navigate to
  selector?: string; // data-tour selector target (optional)
  placement?: 'top'|'bottom'|'left'|'right'|'center';
};

export type TourConfig = {
  key: string;
  title: string;
  description: string;
  roles: Array<'student'|'admin'>;
  steps: TourStepConfig[];
};

export const STUDENT_TOUR: TourConfig = {
  key: 'student_core_v2',
  title: 'UniStudy quick tour',
  description: 'Learn where everything is and how to start studying.',
  roles: ['student'],
  steps: [
    { id:'welcome-dashboard', title:'Dashboard (Home base)', description:'Your dashboard shows what to study next, recent activity, and quick access to key tools.', href:'/dashboard', selector:'[data-tour="dashboard-main"]', placement:'bottom' },
    { id:'nav-courses', title:'Courses & Slides', description:'Create courses and upload lecture slides/PDFs. Open a course to view lecture decks and study materials.', href:'/dashboard', selector:'[data-tour="nav-courses"]', placement:'right' },
    { id:'nav-chat', title:'Study Tutor', description:'Ask questions and get explanations grounded in your uploaded materials. Great for understanding slides and revising.', href:'/dashboard', selector:'[data-tour="nav-chat"]', placement:'right' },
    { id:'nav-past-papers', title:'Past Exam Papers', description:'Practice real past questions and exam-style papers. Use this to test yourself before exams.', href:'/dashboard', selector:'[data-tour="nav-past-papers"]', placement:'right' },
    { id:'nav-calendar', title:'Timetable & Calendar', description:'Plan study sessions and track exams/assignments so nothing catches you off guard.', href:'/dashboard', selector:'[data-tour="nav-calendar"]', placement:'right' },
    { id:'search', title:'Quick search', description:'Use search/quick jump to find pages and actions fast.', href:'/dashboard', selector:'[data-tour="global-search"]', placement:'bottom' },
    { id:'help', title:'Help & replay tour', description:'Open Help anytime for guides, FAQs, and to replay this tour.', href:'/dashboard', selector:'[data-tour="nav-help"]', placement:'right' },
  ],
};

export const ADMIN_TOUR: TourConfig = {
  key: 'admin_core_v1',
  title: 'Admin portal tour',
  description: 'A quick orientation for admin tools.',
  roles: ['admin'],
  steps: [
    { id:'admin-nav', title:'Admin Portal', description:'Access admin tools for users, content, support, and platform operations.', href:'/dashboard', selector:'[data-tour="nav-admin-portal"]', placement:'right' },
    { id:'help', title:'Help Center', description:'Use Help for admin guides and onboarding content management.', href:'/dashboard', selector:'[data-tour="nav-help"]', placement:'right' },
  ],
};

export function getToursForRole(role?: string | null): TourConfig[] {
  const isAdmin = role === 'admin';
  return isAdmin ? [STUDENT_TOUR, ADMIN_TOUR] : [STUDENT_TOUR];
}
