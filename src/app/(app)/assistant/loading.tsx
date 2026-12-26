import { ListRowsSkeleton, PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function AssistantLoading() {
  return (
    <div className="space-y-6 w-full">
      <PageHeaderSkeleton />
      <ListRowsSkeleton rows={3} />
    </div>
  );
}
