import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export default function OverviewLoading() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-2 h-4 w-80" />
      </div>

      {/* Hero row */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardContent className="flex items-center justify-center py-8">
            <Skeleton className="h-32 w-32 rounded-full" />
          </CardContent>
        </Card>
        <div className="lg:col-span-3 space-y-4">
          <Card>
            <CardContent className="py-6">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="mt-2 h-10 w-48" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="py-4">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="mt-2 h-3 w-3/4" />
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Stats strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <Skeleton className="h-4 w-20" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-16" />
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <Skeleton className="h-5 w-48" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-[250px] w-full" />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <Skeleton className="h-5 w-36" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-[200px] w-[200px] mx-auto rounded-full" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
