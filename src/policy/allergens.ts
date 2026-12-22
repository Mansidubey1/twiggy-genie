import type { PolicyViolation } from '../shared/types.js';

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanuts',
  peanuts: 'peanuts',
  groundnut: 'peanuts',
  groundnuts: 'peanuts',
  moongphali: 'peanuts',
  shengdana: 'peanuts',
  nut: 'tree_nuts',
  nuts: 'tree_nuts',
  tree_nut: 'tree_nuts',
  tree_nuts: 'tree_nuts',
  treenut: 'tree_nuts',
  treenuts: 'tree_nuts',
  almond: 'tree_nuts',
  almonds: 'tree_nuts',
  cashew: 'tree_nuts',
  cashews: 'tree_nuts',
  kaju: 'tree_nuts',
  walnut: 'tree_nuts',
  walnuts: 'tree_nuts',
  pistachio: 'tree_nuts',
  pistachios: 'tree_nuts',
  hazelnut: 'tree_nuts',
  pecan: 'tree_nuts',
  milk: 'dairy',
  dairy: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  atta: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  seafood: 'shellfish',
  fish: 'fish',
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  mustard: 'mustard',
  rai: 'mustard',
  sulfite: 'sulfites',
  sulfites: 'sulfites',
  sulphites: 'sulfites',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z_]/g, '');
  if (!cleaned) return '';
  return ALLERGEN_ALIASES[cleaned] ?? cleaned;
}

export function normalizeAllergenList(rawList: string[] | null | undefined): string[] {
  if (!rawList || !Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const norm = normalizeAllergen(item);
    if (norm) seen.add(norm);
  }
  return Array.from(seen).sort();
}

export function checkAllergenSafety(
  userAllergens: string[],
  dishAllergens: string[] | null,
  allergensVerified: boolean,
  dishName: string
): PolicyViolation | null {
  const restricted = normalizeAllergenList(userAllergens);
  if (restricted.length === 0) {
    return null;
  }

  // Conservative policy: if user has ANY allergen restriction and metadata is missing/unverified, block it.
  if (!allergensVerified || dishAllergens === null) {
    return {
      code: 'ALLERGEN_UNVERIFIED',
      message: `"${dishName}" has incomplete/unverified allergen metadata. Excluded under conservative safety policy for your restrictions (${restricted.join(', ')}) — please verify directly with the restaurant.`,
      details: { dishName, userAllergens: restricted, allergensVerified },
    };
  }

  const normalizedDishAllergens = normalizeAllergenList(dishAllergens);
  const dishSet = new Set(normalizedDishAllergens);
  const conflicts = restricted.filter((a) => dishSet.has(a));

  if (conflicts.length > 0) {
    return {
      code: 'ALLERGEN_VIOLATION',
      message: `"${dishName}" contains restricted allergen(s): ${conflicts.join(', ')}.`,
      details: { dishName, conflicts, dishAllergens: normalizedDishAllergens },
    };
  }

  return null;
}
