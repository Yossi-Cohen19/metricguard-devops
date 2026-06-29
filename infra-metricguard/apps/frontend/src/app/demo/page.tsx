import { redirect } from "next/navigation";

export const metadata = {
  title: "MetricGuard — Demo",
  robots: { index: false, follow: true },
};

export default function DemoPage() {
  redirect("/preview");
}
