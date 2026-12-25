import { redirect } from "next/navigation";
import ChangePasswordForm from "@/components/ChangePasswordForm";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const staff = await requireStaff();
  if (!staff) redirect("/admin/login");
  return <main className="auth-page"><ChangePasswordForm /></main>;
}
