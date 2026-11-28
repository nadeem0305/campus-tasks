// Job categories live in the app only: the category is saved as a "[id] " prefix on the
// on-chain description, so the program didn't need to change.

export const CATEGORIES = [
  { id: "print", label: "Printing", emoji: "🖨️" },
  { id: "delivery", label: "Delivery", emoji: "🛵" },
  { id: "tutoring", label: "Tutoring", emoji: "📚" },
  { id: "tech", label: "Tech help", emoji: "💻" },
  { id: "errand", label: "Errands", emoji: "🛍️" },
  { id: "other", label: "Other", emoji: "✨" },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];
export type Category = (typeof CATEGORIES)[number];

const OTHER = CATEGORIES[CATEGORIES.length - 1];

export const withCategory = (id: CategoryId, details: string) => `[${id}] ${details}`.trim();

export function splitCategory(description: string): { category: Category; details: string } {
  const m = description.match(/^\[(\w+)\]\s?/);
  const category = CATEGORIES.find((c) => c.id === m?.[1]);
  return category ? { category, details: description.slice(m![0].length) } : { category: OTHER, details: description };
}
