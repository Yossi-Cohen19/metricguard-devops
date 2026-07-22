import Link from 'next/link';
import { Shield } from 'lucide-react';
import { Separator } from '@/components/ui/separator';

const footerUtm = (path: string) => {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}utm_source=footer&utm_medium=marketing`;
};

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-4 pb-6 pt-10 md:flex-row md:justify-between md:px-6">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Shield className="h-4 w-4 text-primary" />
          <span className="font-medium text-foreground">MetricGuard</span>
          <Separator orientation="vertical" className="mx-1 h-4" />
          <span>&copy; {new Date().getFullYear()}</span>
          {process.env.NEXT_PUBLIC_APP_VERSION && (
            <>
              <Separator orientation="vertical" className="mx-1 h-4" />
              <span className="font-mono text-xs">v{process.env.NEXT_PUBLIC_APP_VERSION}</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <a
            href="https://github.com/Yossi-Cohen19/MetricGuard"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground transition-colors"
          >
            GitHub
          </a>
          <Link href={footerUtm('/pricing')} className="hover:text-foreground transition-colors">
            Pricing
          </Link>
          <Link href={footerUtm('/docs')} className="hover:text-foreground transition-colors">
            Documentation
          </Link>
          <Link href={footerUtm('/faq')} className="hover:text-foreground transition-colors">
            FAQ
          </Link>
          <Link href={footerUtm('/terms')} className="hover:text-foreground transition-colors">
            Terms
          </Link>
          <Link href={footerUtm('/privacy')} className="hover:text-foreground transition-colors">
            Privacy
          </Link>
          <Link href={footerUtm('/subprocessors')} className="hover:text-foreground transition-colors">
            Subprocessors
          </Link>
          <Link href={footerUtm('/refunds')} className="hover:text-foreground transition-colors">
            Refunds
          </Link>
          <a
            href="mailto:support@metricguard.io?subject=Security%20report"
            className="hover:text-foreground transition-colors"
          >
            Security
          </a>
          <a href="mailto:support@metricguard.io" className="hover:text-foreground transition-colors">
            Support
          </a>
          <a href="mailto:contact@metricguard.io" className="hover:text-foreground transition-colors">
            Contact
          </a>
        </div>

        <p className="text-xs text-muted-foreground">Built for platform engineers.</p>
      </div>

      <div className="mx-auto max-w-6xl px-4 pb-10 md:px-6">
        <p className="text-center text-xs text-muted-foreground md:text-left">
          MetricGuard, Corp. &middot; 131 Continental Dr, Suite 305, Newark, DE 19713, USA
        </p>
      </div>
    </footer>
  );
}
