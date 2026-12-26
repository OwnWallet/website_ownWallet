import { CardGridSkeleton, KpiRowSkeleton, PageHeaderSkeleton, TabsSkeleton } from "@/components/ui/route-skeletons";

export default function DebtsLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <TabsSkeleton count={3} />
      <KpiRowSkeleton cols={3} />
      <CardGridSkeleton count={4} cols="md:grid-cols-2" />
    </div>
  );
}
