/** JSON-LD for search engines; "<" is escaped so the data can never close the script tag. */
export default function StructuredData({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
