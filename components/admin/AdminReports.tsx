"use client";

import { useCallback, useMemo, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi, money } from "./api";
import { userMessage } from "@/lib/user-message";

type Report = {
  range: { from: string; to: string; days: number };
  timezone: string;
  locale: string;
  currency: string;
  summary: {
    visits: number;
    completed: number;
    completedRevenueCents: number;
    collectedDepositCents: number;
    refundedDepositCents: number;
    averageTicketCents: number;
    noShowRatePercent: number;
    cancellationRatePercent: number;
    newCustomers: number;
    returningCustomers: number;
  };
  statusCounts: Record<string, number>;
  daily: { date: string; visits: number; completed: number; revenueCents: number }[];
  byService: { id: string; name: string; visits: number; revenueCents: number; minutes: number }[];
  byTechnician: { technicianId: string; technicianName: string; bookedMinutes: number; availableMinutes: number; utilizationPercent: number; visits: number; revenueCents: number }[];
};

function shiftLocalDate(dateValue: string, days: number) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function RevenueChart({ data, locale, currency }: { data: Report["daily"]; locale: string; currency: string }) {
  const width = 900;
  const height = 230;
  const pad = 32;
  const max = Math.max(1, ...data.map((item) => item.revenueCents));
  const points = data.map((item, index) => {
    const x = data.length <= 1 ? width / 2 : pad + (index / (data.length - 1)) * (width - pad * 2);
    const y = height - pad - (item.revenueCents / max) * (height - pad * 2);
    return { ...item, x, y };
  });
  return <div className="report-chart"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Ingresos diarios"><line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} className="chart-axis" />{points.length > 1 ? <polyline points={points.map((point) => `${point.x},${point.y}`).join(" ")} className="chart-line" /> : null}{points.map((point) => <g key={point.date}><circle cx={point.x} cy={point.y} r="5" className="chart-dot"><title>{point.date}: {money(point.revenueCents, locale, currency)}</title></circle></g>)}</svg><div className="chart-legend"><span>{data[0]?.date}</span><strong>Ingreso completado por día</strong><span>{data[data.length - 1]?.date}</span></div></div>;
}

export default function AdminReports({ initialToday }: { initialToday: string }) {
  const [from, setFrom] = useState(() => shiftLocalDate(initialToday, -29));
  const [to, setTo] = useState(initialToday);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams({ from, to });
      setReport(await adminApi<Report>(`/api/admin/reports?${query.toString()}`));
    } catch (reason) { setError(userMessage(reason, "No se pudo generar el reporte.")); }
    finally { setLoading(false); }
  }, [from, to]);
  useLoad(load);

  const maxServiceRevenue = useMemo(() => Math.max(1, ...(report?.byService.map((item) => item.revenueCents) || [1])), [report]);
  const csvUrl = useMemo(() => {
    if (!report) return "";
    const rows = [["Fecha", "Visitas", "Completadas", "Ingresos"], ...report.daily.map((row) => [row.date, String(row.visits), String(row.completed), String(row.revenueCents / 100)])];
    return `data:text/csv;charset=utf-8,${encodeURIComponent(rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\n"))}`;
  }, [report]);

  return <div className="admin-section">
    <div className="section-toolbar"><div><h2>Reportes</h2><p>Ingresos, asistencia, clientes y utilización del equipo.</p></div>{csvUrl ? <a className="button ghost" href={csvUrl} download={`reporte-${from}-${to}.csv`}>Exportar CSV</a> : null}</div>
    <form className="filter-bar" onSubmit={(event) => { event.preventDefault(); void load(); }}><label>Desde<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>Hasta<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label><button className="button secondary">Actualizar</button></form>
    {error ? <div className="alert error">{error}</div> : null}{loading ? <div className="loading-card">Calculando indicadores…</div> : null}
    {report ? <>
      <div className="metric-grid report-metrics">
        <article><span>Ingresos completados</span><strong>{money(report.summary.completedRevenueCents, report.locale, report.currency)}</strong><small>{report.summary.completed} visitas completadas</small></article>
        <article><span>Ticket promedio</span><strong>{money(report.summary.averageTicketCents, report.locale, report.currency)}</strong><small>{report.summary.visits} visitas creadas</small></article>
        <article><span>No-show</span><strong>{report.summary.noShowRatePercent}%</strong><small>{report.statusCounts.NO_SHOW || 0} ausencias</small></article>
        <article><span>Cancelación</span><strong>{report.summary.cancellationRatePercent}%</strong><small>{report.statusCounts.CANCELLED || 0} cancelaciones</small></article>
        <article><span>Nuevos clientes</span><strong>{report.summary.newCustomers}</strong><small>{report.summary.returningCustomers} recurrentes</small></article>
        <article><span>Depósitos netos</span><strong>{money(report.summary.collectedDepositCents - report.summary.refundedDepositCents, report.locale, report.currency)}</strong><small>{money(report.summary.refundedDepositCents, report.locale, report.currency)} reembolsado</small></article>
      </div>
      <section className="panel form-stack"><div className="section-toolbar"><div><h3>Tendencia diaria</h3><p>{report.range.days} días · {report.range.from} a {report.range.to}</p></div></div><RevenueChart data={report.daily} locale={report.locale} currency={report.currency} /></section>
      <div className="report-columns">
        <section className="panel form-stack"><h3>Servicios</h3>{report.byService.length ? report.byService.map((item) => <div className="report-bar-row" key={item.id}><div><strong>{item.name}</strong><span>{item.visits} servicios · {money(item.revenueCents, report.locale, report.currency)}</span></div><div className="report-bar"><span style={{ width: `${Math.max(2, Math.round(item.revenueCents / maxServiceRevenue * 100))}%` }} /></div></div>) : <div className="empty-state compact"><strong>Sin ingresos completados</strong></div>}</section>
        <section className="panel form-stack"><h3>Utilización por especialista</h3>{report.byTechnician.map((item) => <div className="report-bar-row" key={item.technicianId}><div><strong>{item.technicianName}</strong><span>{item.utilizationPercent}% · {item.visits} visitas · {money(item.revenueCents, report.locale, report.currency)}</span></div><div className="report-bar"><span style={{ width: `${Math.min(100, Math.max(2, item.utilizationPercent))}%` }} /></div><small>{Math.round(item.bookedMinutes / 60 * 10) / 10} h ocupadas de {Math.round(item.availableMinutes / 60 * 10) / 10} h</small></div>)}</section>
      </div>
    </> : null}
  </div>;
}
