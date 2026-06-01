import { SiteNavbar } from "@/components/shared/site-navbar";
import { SiteFooter } from "@/components/shared/site-footer";
import { MarketingAnalytics } from "@/components/analytics/marketing-analytics.client";

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <MarketingAnalytics />
      <SiteNavbar />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
