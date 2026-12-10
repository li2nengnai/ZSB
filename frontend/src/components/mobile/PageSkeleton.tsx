/**
 * Editorial Washi skeleton loader shown during route lazy-loading instead of plain text.
 */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="页面载入中" className="space-y-4 py-2">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2 flex-1">
          <div className="zsb-skeleton h-6 w-40" />
          <div className="zsb-skeleton h-4 w-56" />
        </div>
        <div className="zsb-skeleton h-10 w-20 shrink-0" />
      </div>

      <div className="flex items-center gap-2 overflow-hidden">
        <div className="zsb-skeleton h-10 w-20 shrink-0" />
        <div className="zsb-skeleton h-10 w-24 shrink-0" />
        <div className="zsb-skeleton h-10 w-20 shrink-0" />
        <div className="zsb-skeleton h-10 w-24 shrink-0" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="zsb-skeleton h-20" />
        <div className="zsb-skeleton h-20" />
        <div className="zsb-skeleton h-20 hidden sm:block" />
        <div className="zsb-skeleton h-20 hidden sm:block" />
      </div>

      <div className="zsb-skeleton h-52 w-full" />
      <div className="zsb-skeleton h-32 w-full" />
    </div>
  );
}
