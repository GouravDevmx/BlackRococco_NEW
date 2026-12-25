/**
 * Prisma opens (CPU cores × 2 + 1) connections by default. On a large Railway machine that
 * can exceed what Supabase's shared pooler allows a small project. Unless the URL already
 * says otherwise, cap it (DB_POOL_SIZE, default 5) and wait up to 20 s for a free one.
 */
export function withConnectionLimit(url: string | undefined, poolSize = process.env.DB_POOL_SIZE): string | undefined {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url; // let Prisma report the malformed URL
  }
  const size = Number.parseInt(poolSize ?? "", 10);
  if (!parsed.searchParams.has("connection_limit")) parsed.searchParams.set("connection_limit", String(Number.isFinite(size) && size > 0 && size <= 50 ? size : 5));
  if (!parsed.searchParams.has("pool_timeout")) parsed.searchParams.set("pool_timeout", "20");
  return parsed.toString();
}
