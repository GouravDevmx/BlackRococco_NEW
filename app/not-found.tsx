import Link from "next/link";
import { localePath, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export default async function NotFound() {
  const lang = await currentLang();
  const t = (es: string) => tr(lang, es);
  return <main className="container section"><div className="empty-state tall"><h1>{t("Esta página no existe")}</h1><p>{t("Quizá el enlace cambió. Desde aquí puedes volver al inicio o reservar.")}</p><div className="action-row"><Link className="button" href={localePath(lang, "/")}>{t("Ir al inicio")}</Link><Link className="button secondary" href={localePath(lang, "/booking")}>{t("Reservar cita")}</Link></div></div></main>;
}
