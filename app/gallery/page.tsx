import type { Metadata } from "next";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Galería" };
export const dynamic = "force-dynamic";

export default async function GalleryPage({ searchParams }: { searchParams: Promise<{ service?: string; technician?: string }> }) {
  const query = await searchParams;
  const [items, services, technicians] = await Promise.all([
    db.galleryItem.findMany({
      where: { active: true, ...(query.service ? { serviceId: query.service } : {}), ...(query.technician ? { technicianId: query.technician } : {}) },
      orderBy: [{ featured: "desc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
      include: { service: true, technician: true },
    }),
    db.service.findMany({ where: { active: true, galleryItems: { some: { active: true } } }, orderBy: { name: "asc" } }),
    db.technician.findMany({ where: { active: true, galleryItems: { some: { active: true } } }, orderBy: { name: "asc" } }),
  ]);
  return (
    <main>
      <section className="page-hero compact-hero"><div className="container"><span className="eyebrow">Portafolio</span><h1>Trabajo real, <em>hecho en el estudio.</em></h1><p>Inspírate con diseños de nuestras clientas y comparte tu referencia al reservar.</p></div></section>
      <section className="section"><div className="container">
        <form className="gallery-filters" action="/gallery">
          <label>Servicio<select name="service" defaultValue={query.service || ""}><option value="">Todos</option>{services.map((service) => <option value={service.id} key={service.id}>{service.name}</option>)}</select></label>
          <label>Especialista<select name="technician" defaultValue={query.technician || ""}><option value="">Todo el equipo</option>{technicians.map((technician) => <option value={technician.id} key={technician.id}>{technician.name}</option>)}</select></label>
          <button className="button secondary">Filtrar</button>
          {(query.service || query.technician) ? <a className="button ghost" href="/gallery">Limpiar</a> : null}
        </form>
        {items.length ? <div className="gallery-grid">{items.map((item) => <article className="gallery-card" key={item.id}><div className="gallery-image"><img src={item.thumbnailUrl || item.imageUrl} alt={item.title} loading="lazy" /></div><div><div className="gallery-card-head"><h2>{item.title}</h2>{item.featured ? <span className="tag">Destacado</span> : null}</div>{item.description ? <p>{item.description}</p> : null}<small>{[item.service?.name, item.technician?.name].filter(Boolean).join(" · ")}</small><div className="action-row"><a className="button secondary small" href={`/booking${item.serviceId ? `?service=${encodeURIComponent(item.serviceId)}` : ""}`}>Quiero algo así</a><a className="button ghost small" href={item.imageUrl} target="_blank" rel="noreferrer">Ver grande</a></div></div></article>)}</div> : (query.service || query.technician) ? <div className="empty-state"><h2>Aún no hay trabajos con estos filtros</h2><p>Explora toda la galería o vuelve pronto.</p></div> : <div className="empty-state"><h2>Pronto verás aquí nuestro trabajo</h2><p>Estamos preparando la galería con fotos reales del estudio. Mientras tanto, reserva tu cita.</p><a className="button" href="/booking">Reservar cita</a></div>}
      </div></section>
    </main>
  );
}
