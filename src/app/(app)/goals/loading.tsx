import { CardGridSkeleton, KpiRowSkeleton, PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function GoalsLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <KpiRowSkeleton cols={3} />
      <CardGridSkeleton count={4} cols="md:grid-cols-2" />
    </div>
  );
}
