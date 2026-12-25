import { redirect } from "next/navigation";
import AdminDashboard from "@/components/admin/AdminDashboard";
import { requireStaff } from "@/lib/auth";
import { getSalonSettings } from "@/lib/settings";
import { localToday } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await requireStaff();
  if (!user) redirect("/admin/login");
  if (user.mustChangePassword) redirect("/admin/change-password");
  const settings = await getSalonSettings();
  return (
    <AdminDashboard
      user={{ name: user.name, email: user.email, role: user.role }}
      today={localToday(settings.timezone)}
      timezone={settings.timezone}
      locale={settings.locale}
      currency={settings.currency}
      salonName={settings.name}
    />
  );
}
