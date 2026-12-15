import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "VeloxPrint Admin — Orders & print approvals",
  description: "Private operator workspace for payments, print approvals and customer handover.",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
