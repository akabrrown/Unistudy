import { AuthSplitLayout } from '../components/AuthSplitLayout';
import { LoginFormClient } from './LoginFormClient';

export default async function LoginPage(props: { searchParams: Promise<{ error?: string }> }) {
  const searchParams = await props.searchParams;

  return (
    <AuthSplitLayout
      badge="UPSA Student Portal"
      title="Resume Your Semester Coursework"
      description="Open your lecture slides, spaced-repetition flashcards, and timed past examination papers in one workspace."
    >
      <LoginFormClient error={searchParams?.error} />
    </AuthSplitLayout>
  );
}
