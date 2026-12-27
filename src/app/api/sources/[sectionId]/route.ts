import { eq } from "drizzle-orm";
import { z } from "zod";

import type { SourceSection } from "@/components/source-drawer/source-drawer";
import { getDb } from "@/core/db/client";
import { documents, sections } from "@/core/db/schema";

// GET /api/sources/:sectionId: the full section a citation points into, for the
// source drawer (PLAN.md §3.4). Section ids change when a filing is re-ingested,
// so a chip from an older answer can get a 404.

export async function GET(_request: Request, { params }: RouteContext<"/api/sources/[sectionId]">) {
  const id = z.uuid().safeParse((await params).sectionId);
  if (!id.success) return notFound();

  try {
    const [row] = await getDb()
      .select({
        text: sections.text,
        path: sections.path,
        title: documents.title,
        metadata: documents.metadata,
        sourceUrl: documents.sourceUri,
      })
      .from(sections)
      .innerJoin(documents, eq(sections.documentId, documents.id))
      .where(eq(sections.id, id.data));
    if (!row) return notFound();

    const { metadata, ...section } = row;
    return Response.json({
      ...section,
      company: metadata.company,
      fiscalYear: metadata.fiscalYear,
    } as SourceSection);
  } catch (error) {
    console.error("[sources]", error);
    return Response.json({ error: "The source could not be loaded." }, { status: 500 });
  }
}

function notFound(): Response {
  return Response.json({ error: "This source no longer exists." }, { status: 404 });
}
