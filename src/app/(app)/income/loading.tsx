import { KpiRowSkeleton, ListRowsSkeleton, PageHeaderSkeleton, TabsSkeleton } from "@/components/ui/route-skeletons";

export default function IncomeLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <TabsSkeleton count={5} />
      <KpiRowSkeleton cols={3} />
      <ListRowsSkeleton rows={6} />
    </div>
  );
}
