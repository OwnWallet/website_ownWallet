import { CardGridSkeleton, KpiRowSkeleton, PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function InvestmentsLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <KpiRowSkeleton cols={4} />
      <CardGridSkeleton count={6} />
    </div>
  );
}
