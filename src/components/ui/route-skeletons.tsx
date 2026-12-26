export function PageHeaderSkeleton({ withAction = true }: { withAction?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between items-end gap-3 pb-1">
      <div className="space-y-2">
        <div className="h-7 w-48 bg-elevated rounded-lg animate-pulse" />
        <div className="h-3.5 w-64 max-w-full bg-elevated/80 rounded animate-pulse" />
      </div>
      {withAction && <div className="h-9 w-36 bg-elevated rounded-xl animate-pulse" />}
    </div>
  );
}

export function KpiRowSkeleton({ cols = 3 }: { cols?: 2 | 3 | 4 }) {
  const grid =
    cols === 4
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
      : cols === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-1 sm:grid-cols-3";
  return (
    <div className={`grid ${grid} gap-4`}>
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="card p-5 space-y-3">
          <div className="h-3 w-24 bg-elevated rounded animate-pulse" />
          <div className="h-7 w-36 bg-elevated rounded-lg animate-pulse" />
          <div className="h-3 w-20 bg-elevated/70 rounded animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ count = 6, cols = "md:grid-cols-2 lg:grid-cols-3" }: { count?: number; cols?: string }) {
  return (
    <div className={`grid grid-cols-1 ${cols} gap-4`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="h-5 w-36 bg-elevated rounded animate-pulse" />
            <div className="h-5 w-16 bg-elevated/80 rounded-full animate-pulse" />
          </div>
          <div className="h-6 w-28 bg-elevated rounded animate-pulse" />
          <div className="h-2.5 w-full bg-elevated/60 rounded-full animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export function ListRowsSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div className="card p-5 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 py-2 border-b border-border/60 last:border-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-elevated animate-pulse shrink-0" />
            <div className="space-y-1.5 flex-1">
              <div className="h-4 w-44 max-w-[70%] bg-elevated rounded animate-pulse" />
              <div className="h-3 w-28 bg-elevated/70 rounded animate-pulse" />
            </div>
          </div>
          <div className="h-5 w-24 bg-elevated rounded animate-pulse shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function TabsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-9 w-28 bg-elevated rounded-xl animate-pulse" />
      ))}
    </div>
  );
}
