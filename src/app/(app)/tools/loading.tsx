import { PageHeaderSkeleton, TabsSkeleton } from "@/components/ui/route-skeletons";

export default function ToolsLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton withAction={false} />
      <TabsSkeleton count={6} />
      <div className="card p-6 space-y-4">
        <div className="h-5 w-48 bg-elevated rounded animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-48 bg-elevated/50 rounded-xl animate-pulse" />
          <div className="h-48 bg-elevated/50 rounded-xl animate-pulse" />
        </div>
      </div>
    </div>
  );
}
