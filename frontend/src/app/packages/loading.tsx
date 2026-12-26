import { AppShell } from '@/components/AppShell';
import { FilterBarSkeleton, TableSkeleton } from '@/components/Skeletons';

export default function PackagesLoading() {
  return (
    <AppShell>
      <div className="space-y-4">
        <div className="h-10 w-40 rounded bg-neutral-200/70 animate-pulse motion-reduce:animate-none" />
        <FilterBarSkeleton items={3} />
        <TableSkeleton columns={7} rows={6} />
      </div>
    </AppShell>
  );
}
