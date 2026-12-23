import { DiagnosticsClient } from './DiagnosticsClient';

export const metadata = {
  title: 'System & Keys Health | UniStudy Admin',
  description: 'Every provider key, model name and live health check in one place',
};

export const dynamic = 'force-dynamic';

export default function AdminDiagnosticsPage() {
  return (
    <div className="space-y-6 max-w-[1500px] mx-auto pb-12">
      <DiagnosticsClient />
    </div>
  );
}
