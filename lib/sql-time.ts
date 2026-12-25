import { Prisma } from "@prisma/client";

/**
 * Prisma stores DateTime columns as `timestamp` (no time zone) holding UTC
 * wall-clock time. A JS Date sent in raw SQL arrives as `timestamptz`, and
 * Postgres converts the column using the *session* time zone before comparing.
 * On a database whose session zone is not UTC (for example America/Mexico_City)
 * that shifts every comparison by hours.
 *
 * Use this in raw SQL wherever a Date meets a DateTime column: it turns the
 * instant into the same UTC wall-clock `timestamp` Prisma writes, whatever the
 * session zone is.
 */
export function utcTimestamp(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}
