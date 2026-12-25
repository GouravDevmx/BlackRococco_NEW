import { redirect } from "next/navigation";
import AdminLogin from "@/components/AdminLogin";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const staff = await requireStaff();
  if (staff) redirect(staff.mustChangePassword ? "/admin/change-password" : "/admin");
  return <main className="auth-page"><AdminLogin /></main>;
}
