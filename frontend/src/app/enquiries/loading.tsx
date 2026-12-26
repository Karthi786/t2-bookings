import { AppShell } from '@/components/AppShell';
import { FilterBarSkeleton, KpiStripSkeleton, TableSkeleton } from '@/components/Skeletons';

export default function EnquiriesLoading() {
  return (
    <AppShell>
      <div className="space-y-5">
        <div className="h-10 w-44 rounded bg-neutral-200/70 animate-pulse motion-reduce:animate-none" />
        <KpiStripSkeleton cells={4} rows={1} />
        <FilterBarSkeleton items={4} />
        <TableSkeleton columns={7} rows={6} />
      </div>
    </AppShell>
  );
}
