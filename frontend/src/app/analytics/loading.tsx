import { AppShell } from '@/components/AppShell';
import { FilterBarSkeleton, KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';

export default function AnalyticsLoading() {
  return (
    <AppShell>
      <div className="space-y-4">
        <div className="h-10 w-48 rounded bg-neutral-200/70 animate-pulse motion-reduce:animate-none" />
        <KpiStripSkeleton cells={6} rows={1} />
        <FilterBarSkeleton items={4} />
        <TableSkeleton columns={10} rows={8} />
      </div>
    </AppShell>
  );
}
