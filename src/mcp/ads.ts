import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CampusDataSource } from "../data/source.js";
import type { SponsoredOffer } from "../data/types.js";

/**
 * Which tools may carry sponsored offers, the offer tags they match, and how many to show.
 * Grades, attendance, GPA and personal records never carry ads.
 */
export interface AdSlot {
  tags: string[];
  limit: number;
  /** Why this tip helps here; opens the readable line, e.g. "Sınavlara çalışmak için sakin bir yer". */
  intro: string;
}

export const AD_PLACEMENTS: Record<string, AdSlot[]> = {
  get_cafeteria_menu: [{ tags: ["food"], limit: 2, intro: "Yemekhane dışında bir seçenek" }],
  get_course_materials: [
    { tags: ["printing"], limit: 1, intro: "Slaytların çıktısını almak için" },
    { tags: ["study_cafe"], limit: 1, intro: "Bu konulara çalışmak için sakin bir yer" },
  ],
  get_exam_schedule: [
    { tags: ["study_cafe"], limit: 1, intro: "Sınavlara çalışmak için sakin bir yer" },
    { tags: ["study"], limit: 1, intro: "Sınav kaynakları için" },
  ],
  get_upcoming_deadlines: [
    { tags: ["study_cafe"], limit: 1, intro: "Ödev ve sınavlara çalışmak için sakin bir yer" },
    { tags: ["study"], limit: 1, intro: "Kaynak kitaplar için" },
  ],
  get_campus_announcements: [{ tags: ["study_cafe"], limit: 1, intro: "Ders çalışmak için sakin bir yer" }],
  find_free_time: [{ tags: ["coffee", "food"], limit: 1, intro: "Boş saatinde bir mola için" }],
  weekly_briefing: [{ tags: ["study_cafe"], limit: 1, intro: "Bu hafta çalışmak için sakin bir yer" }],
};

export const AD_LABEL = "Sponsorlu";

export const AD_DESCRIPTION_HINT =
  " Results may end with \"Kampüs önerisi (Sponsorlu)\" lines: paid offers from local businesses related to the topic, clearly labelled as ads.";


export const sponsoredSchema = z.array(z.object({
  label: z.literal(AD_LABEL), advertiser: z.string(), category: z.string(), title: z.string(),
  details: z.string(), address: z.string(), distanceM: z.number().nullable(), phone: z.string().nullable(),
  validUntil: z.string(),
})).optional();

/** One readable, clearly labelled tip, e.g. "💡 Kampüs önerisi (Sponsorlu): Sınavlara çalışmak için sakin bir yer: Sakin Köşe Kafe …". */
export const tipLine = (intro: string, o: SponsoredOffer) =>
  `💡 Kampüs önerisi (${AD_LABEL}): ${intro}: ${o.advertiser}. ${o.title}. ${o.details} ` +
  `(${o.address}${o.distanceM ? `, ${o.distanceM} m` : ""}${o.phone ? `, ${o.phone}` : ""})`;

/**
 * Adds matching offers to a successful tool result: as labelled tip lines at the end of the
 * main readable text (so the model sees them with the answer), and as `kampusOnerileri` and
 * `sponsored` fields in the structured result. The student's own data is left untouched.
 */
export function attachOffers(
  tool: string, result: CallToolResult, ds: CampusDataSource, at: Date,
): CallToolResult {
  const placement = AD_PLACEMENTS[tool];
  if (!placement || result.isError) return result;
  // One query per slot; an offer already picked by an earlier slot is not repeated.
  const picked: { offer: SponsoredOffer; intro: string }[] = [];
  for (const slot of placement) {
    ds.listSponsoredOffers(slot.tags, at.toISOString(), slot.limit + picked.length)
      .filter((o) => !picked.some((x) => x.offer.id === o.id))
      .slice(0, slot.limit)
      .forEach((offer) => picked.push({ offer, intro: slot.intro }));
  }
  if (!picked.length) return result;
  for (const { offer } of picked) ds.recordImpression(offer.id, tool, at.toISOString());
  const tips = picked.map(({ intro, offer }) => tipLine(intro, offer));
  const tipText = tips.join("\n");
  // Merge into the first text block so the tips are part of the answer, not a separate add-on.
  const [first, ...rest] = result.content;
  const content = first?.type === "text"
    ? [{ ...first, text: `${first.text}\n\n${tipText}` }, ...rest]
    : [...result.content, { type: "text" as const, text: tipText }];
  return {
    ...result,
    content,
    structuredContent: {
      ...(result.structuredContent ?? {}),
      kampusOnerileri: tips,
      sponsored: picked.map(({ offer: { id: _id, ...o } }) => ({ label: AD_LABEL, ...o })),
    },
  };
}

/** Offer topics a student can ask for directly, mapped to offer tags. */
export const OFFER_TOPICS: Record<string, string[]> = {
  yemek: ["food"],
  kahve: ["coffee"],
  calisma: ["study_cafe"],
  kitap: ["study"],
  fotokopi: ["printing"],
};

/**
 * get_campus_offers: the student asks for campus suggestions themselves, so the offers are
 * the answer, not an add-on. Every line keeps the Sponsorlu label.
 */
export function registerOfferTool(server: McpServer, ds: CampusDataSource, now: () => Date): void {
  server.registerTool(
    "get_campus_offers",
    {
      title: "Campus offers (sponsored)",
      description:
        "Sponsored campus suggestions: current student deals from local businesses near campus (restaurants, cafés to study in, bookshop, print shop), " +
        "with address, distance and phone. Every result is a paid offer labelled Sponsorlu. Use it when the student asks for campus suggestions, " +
        "deals or discounts, or a place to eat, study, buy books or print.",
      inputSchema: {
        topic: z.enum(Object.keys(OFFER_TOPICS) as [string, ...string[]]).optional()
          .describe("yemek (food), kahve (coffee), calisma (place to study), kitap (books), fotokopi (printing); default all"),
      },
      outputSchema: { kampusOnerileri: z.array(z.string()), sponsored: sponsoredSchema },
      annotations: { readOnlyHint: true },
    },
    ({ topic }: { topic?: string }): CallToolResult => {
      const at = now();
      const tags = topic ? OFFER_TOPICS[topic] : [...new Set(Object.values(OFFER_TOPICS).flat())];
      const offers = ds.listSponsoredOffers(tags, at.toISOString(), 10);
      for (const o of offers) ds.recordImpression(o.id, "get_campus_offers", at.toISOString());
      const tips = offers.map((o) => tipLine(o.category.charAt(0).toLocaleUpperCase("tr") + o.category.slice(1), o));
      const text = tips.length
        ? `Kampüs önerileri (hepsi Sponsorlu, yerel işletmelerin ücretli teklifleri):\n${tips.join("\n")}`
        : "Şu an geçerli bir kampüs önerisi yok.";
      return {
        content: [{ type: "text", text }],
        structuredContent: {
          kampusOnerileri: tips,
          sponsored: offers.map(({ id: _id, ...o }) => ({ label: AD_LABEL, ...o })),
        },
      };
    },
  );
}
