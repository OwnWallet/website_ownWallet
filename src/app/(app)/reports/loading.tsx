import { KpiRowSkeleton, PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function ReportsLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <KpiRowSkeleton cols={4} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card p-6 space-y-4">
          <div className="h-5 w-44 bg-elevated rounded animate-pulse" />
          <div className="h-64 w-full bg-elevated/40 rounded-xl animate-pulse" />
        </div>
        <div className="card p-6 space-y-4">
          <div className="h-5 w-44 bg-elevated rounded animate-pulse" />
          <div className="h-64 w-full bg-elevated/40 rounded-xl animate-pulse" />
        </div>
      </div>
    </div>
  );
}
