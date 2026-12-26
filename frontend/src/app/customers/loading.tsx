import { AppShell } from '@/components/AppShell';
import { TableSkeleton } from '@/components/Skeletons';

export default function CustomersLoading() {
  return (
    <AppShell>
      <div className="space-y-4">
        <div className="h-10 w-44 rounded bg-neutral-200/70 animate-pulse motion-reduce:animate-none" />
        <TableSkeleton columns={9} rows={7} />
      </div>
    </AppShell>
  );
}
