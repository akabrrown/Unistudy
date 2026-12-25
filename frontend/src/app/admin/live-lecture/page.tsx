import { LiveLectureAdminClient } from './LiveLectureAdminClient';

export const metadata = {
  title: 'UniLecture Live | UniStudy Admin',
  description: 'UniLecture Live usage, sessions and checkpoint results',
};

export const dynamic = 'force-dynamic';

export default function AdminLiveLecturePage() {
  return <LiveLectureAdminClient />;
}
