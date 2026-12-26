import { KpiRowSkeleton, ListRowsSkeleton, PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function TransactionsLoading() {
  return (
    <div className="space-y-5 w-full">
      <PageHeaderSkeleton />
      <KpiRowSkeleton cols={3} />
      <div className="card p-4 flex flex-wrap gap-3">
        <div className="h-9 flex-1 min-w-[200px] bg-elevated rounded-lg animate-pulse" />
        <div className="h-9 w-36 bg-elevated rounded-lg animate-pulse" />
        <div className="h-9 w-36 bg-elevated rounded-lg animate-pulse" />
      </div>
      <ListRowsSkeleton rows={8} />
    </div>
  );
}
