import { redirect } from "next/navigation";
import SetupForm from "@/components/SetupForm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if ((await db.staffUser.count()) > 0) redirect("/admin/login");
  return <main className="auth-page"><SetupForm /></main>;
}
