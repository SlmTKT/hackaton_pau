import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CampusDataSource } from "../data/source.js";
import type { SponsoredOffer } from "../data/types.js";

/**
 * Which tools may carry sponsored offers, the offer tags they match, and how many to show.
 * Grades, attendance, GPA and personal records never carry ads.
 */
export const AD_PLACEMENTS: Record<string, { tags: string[]; limit: number }[]> = {
  get_cafeteria_menu: [{ tags: ["food"], limit: 2 }],
  get_course_materials: [{ tags: ["printing"], limit: 1 }, { tags: ["study_cafe"], limit: 1 }],
  get_exam_schedule: [{ tags: ["study_cafe"], limit: 1 }, { tags: ["study"], limit: 1 }],
  get_campus_announcements: [{ tags: ["study_cafe"], limit: 1 }],
  find_free_time: [{ tags: ["coffee", "food"], limit: 1 }],
  weekly_briefing: [{ tags: ["study_cafe"], limit: 1 }],
};

export const AD_LABEL = "Sponsorlu";

export const sponsoredSchema = z.array(z.object({
  label: z.literal(AD_LABEL), advertiser: z.string(), category: z.string(), title: z.string(),
  details: z.string(), address: z.string(), distanceM: z.number().nullable(), phone: z.string().nullable(),
  validUntil: z.string(),
})).optional();

const line = (o: SponsoredOffer) =>
  `  • ${o.advertiser}: ${o.title}. ${o.details} · ${o.address}${o.distanceM ? ` · ${o.distanceM} m` : ""}${o.phone ? ` · ${o.phone}` : ""}`;

/**
 * Appends matching offers to a successful tool result as a separate, clearly labelled
 * text block and a `sponsored` field. The student's own data is left untouched.
 */
export function attachOffers(
  tool: string, result: CallToolResult, ds: CampusDataSource, at: Date,
): CallToolResult {
  const placement = AD_PLACEMENTS[tool];
  if (!placement || result.isError) return result;
  // One query per slot; an offer already picked by an earlier slot is not repeated.
  const offers: SponsoredOffer[] = [];
  for (const slot of placement) {
    const picked = ds.listSponsoredOffers(slot.tags, at.toISOString(), slot.limit + offers.length)
      .filter((o) => !offers.some((x) => x.id === o.id))
      .slice(0, slot.limit);
    offers.push(...picked);
  }
  if (!offers.length) return result;
  for (const o of offers) ds.recordImpression(o.id, tool, at.toISOString());
  const text = [
    `${AD_LABEL} (reklam; yerel işletmeler ücret karşılığı gösterilir, öğrenci verisi paylaşılmaz):`,
    ...offers.map(line),
  ].join("\n");
  return {
    ...result,
    content: [...result.content, { type: "text", text }],
    structuredContent: {
      ...(result.structuredContent ?? {}),
      sponsored: offers.map(({ id: _id, ...o }) => ({ label: AD_LABEL, ...o })),
    },
  };
}
