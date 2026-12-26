import { PageHeaderSkeleton } from "@/components/ui/route-skeletons";

export default function SettingsLoading() {
  return (
    <div className="space-y-6 w-full max-w-4xl">
      <PageHeaderSkeleton withAction={false} />
      {[1, 2, 3].map((i) => (
        <div key={i} className="card p-6 space-y-4">
          <div className="h-5 w-48 bg-elevated rounded animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="h-10 bg-elevated/60 rounded-lg animate-pulse" />
            <div className="h-10 bg-elevated/60 rounded-lg animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}
