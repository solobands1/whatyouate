// Keeps the app's own food suggestions inside what the person said they don't eat (Profile and
// setup "Dietary" choices). The choices are labels like "No gluten", so matching them against a
// food name directly never worked; each one lists the foods it rules out.

const BLOCKED: Record<string, RegExp> = {
  "no gluten": /\b(wheat|bread|toast|bagel|pasta|noodles?|granola|crackers?|cookies?|cereal|pancakes?|waffles?|barley|rye|couscous|seitan|flour|tortillas?|wraps?|sandwich(es)?|burger|pizza|pastr(y|ies)|muffins?|croissants?|cakes?|beer|bun)\b/,
  "no dairy": /\b(milk|cheese|yogh?urt|butter|cream|whey|latte|ice cream)\b/,
  "no nuts": /\b(nuts?|almonds?|walnuts?|cashews?|pecans?|pistachios?|hazelnuts?|peanuts?|trail mix|granola)\b/,
  "no shellfish": /\b(shrimp|prawns?|crab|lobster|mussels?|clams?|oysters?|scallops?|shellfish)\b/,
  "no pork": /\b(pork|bacon|ham|prosciutto|salami|pepperoni|sausages?|chorizo)\b/,
  "vegetarian": /\b(chicken|beef|pork|bacon|ham|turkey|steak|lamb|fish|tuna|salmon|sardines?|shrimp|prawns?|sausages?|meat)\b/,
  "vegan": /\b(chicken|beef|pork|bacon|ham|turkey|steak|lamb|fish|tuna|salmon|sardines?|shrimp|prawns?|sausages?|meat|eggs?|milk|cheese|yogh?urt|butter|cream|whey|honey)\b/,
};
BLOCKED["halal"] = /\b(pork|bacon|ham|prosciutto|salami|pepperoni|chorizo)\b/;
BLOCKED["kosher"] = /\b(pork|bacon|ham|prosciutto|salami|pepperoni|chorizo|shrimp|prawns?|crab|lobster|mussels?|clams?|oysters?|scallops?)\b/;

// "Gluten-free toast", "dairy free yogurt", "almond milk" and "peanut butter" are not what the
// plain word rules out.
function stripSafePhrases(name: string, restriction: string): string {
  let n = name;
  if (restriction === "no gluten") {
    if (/gluten[- ]free/.test(n)) return "";
    n = n.replace(/\b(corn|rice) (tortillas?|noodles?|crackers?|cereal|flour)\b/g, "");
  }
  if (restriction === "no dairy" || restriction === "vegan") {
    if (/(dairy[- ]free|vegan|plant[- ]based)/.test(n)) return "";
    n = n.replace(/\b(almond|oat|soy|coconut|rice|cashew) (milk|yogh?urt|cream|butter|cheese)\b/g, "");
    n = n.replace(/\b(peanut|nut|apple|seed|sunflower) butter\b/g, "");
  }
  if ((restriction === "vegetarian" || restriction === "vegan") && /(vegan|vegetarian|veggie|plant[- ]based|tofu)/.test(n)) return "";
  return n;
}

export function isRestrictedFood(name: string, restrictions: readonly string[] | undefined): boolean {
  const lower = name.toLowerCase();
  return (restrictions ?? []).some((r) => {
    const key = r.toLowerCase();
    const rule = BLOCKED[key];
    return !!rule && rule.test(stripSafePhrases(lower, key));
  });
}

export function avoidsGluten(restrictions: readonly string[] | undefined): boolean {
  return (restrictions ?? []).some((r) => r.toLowerCase() === "no gluten");
}
