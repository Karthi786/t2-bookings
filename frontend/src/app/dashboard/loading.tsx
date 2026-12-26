import { AppShell } from '@/components/AppShell';
import { KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';

export default function DashboardLoading() {
  return (
    <AppShell>
      <div className="space-y-5">
        <div className="h-10 w-44 rounded bg-neutral-200/70 animate-pulse motion-reduce:animate-none" />
        <KpiStripSkeleton cells={4} rows={2} />
        <TableSkeleton columns={7} rows={5} />
      </div>
    </AppShell>
  );
}
