import { appDb } from '../db/client.js';
import {
  calculateEta,
  checkAllergenSafety,
  checkDietSafety,
  normalizeAllergenList,
  paiseToInr,
  resolveEffectiveBudgetPaise,
  resolveEffectiveDiet,
  UNTRUSTED_CONTENT_NOTICE,
  wrapUntrustedText,
} from '../policy/index.js';
import type {
  DishDietType,
  DishRecord,
  RestaurantRecord,
  SpiceLevel,
  UserProfile,
} from '../shared/types.js';
import { AppError } from './errors.js';

export function mapRestaurantRow(row: Record<string, unknown>): RestaurantRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    cuisine: String(row.cuisine),
    cuisines: JSON.parse(String(row.cuisines_json || '[]')) as string[],
    city: String(row.city),
    area: String(row.area),
    address: String(row.address),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    rating: Number(row.rating),
    reviewCount: Number(row.review_count ?? 0),
    isOpen: Number(row.is_open) === 1,
    opensAt: String(row.opens_at),
    closesAt: String(row.closes_at),
    basePrepMinutes: Number(row.base_prep_minutes),
    costForTwoPaise:
     Number(row.cost_for_two_paise) > 0
      ? Number(row.cost_for_two_paise)
      : null,
    priceBand:
      row.price_band === null || row.price_band === undefined
       ? null
       : Number(row.price_band),    isPureVeg: Number(row.is_pure_veg) === 1,
    hasJainOptions: Number(row.has_jain_options) === 1,
  };
}

export function mapDishRow(row: Record<string, unknown>): DishRecord {
  const verified = Number(row.allergens_verified) === 1;
  const rawAllergens =
    row.allergens_json === null || row.allergens_json === undefined
      ? null
      : (JSON.parse(String(row.allergens_json)) as string[]);

  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    name: String(row.name),
    description: String(row.description),
    cuisine: String(row.cuisine),
    category: String(row.category),
    dietType: String(row.diet_type) as DishDietType,
    isJainFriendly: Number(row.is_jain_friendly) === 1,
    spiceLevel: String(row.spice_level) as SpiceLevel,
    allergens: verified && rawAllergens !== null ? normalizeAllergenList(rawAllergens) : null,
    allergensVerified: verified,
    pricePaise: Number(row.price_paise),
    prepTimeMinutes: Number(row.prep_time_minutes),
    rating: Number(row.rating),
    isAvailable: Number(row.is_available) === 1,
  };
}

function getDefaultCoords(profile: UserProfile): { lat: number | null; lng: number | null } {
  const addr =
    profile.addresses.find((a) => a.id === profile.defaultAddressId) ??
    profile.addresses.find((a) => a.isDefault) ??
    profile.addresses[0];
  return {
    lat: addr?.latitude ?? null,
    lng: addr?.longitude ?? null,
  };
}

function spiceMatches(dishSpice: SpiceLevel, requested?: SpiceLevel): boolean {
  if (!requested) return true;
  if (requested === 'spicy') {
    return dishSpice === 'spicy' || dishSpice === 'extra_spicy';
  }
  return dishSpice === requested;
}


export function getRestaurantById(restaurantId: string): RestaurantRecord {
  const row = appDb.connection
    .prepare(`
      SELECT *
      FROM restaurants
      WHERE id = ?
        AND id GLOB 'R[0-9][0-9][0-9]'
    `)
    .get(restaurantId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(
      404,
      'RESTAURANT_NOT_FOUND',
      `Restaurant "${restaurantId}" was not found.`
    );
  }

  return mapRestaurantRow(row);
}



export function getDishById(dishId: string): DishRecord {
  const row = appDb.connection
    .prepare(`
      SELECT *
      FROM dishes
      WHERE id = ?
        AND id GLOB 'D[0-9][0-9][0-9][0-9]'
    `)
    .get(dishId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(
      404,
      'DISH_NOT_FOUND',
      `Dish "${dishId}" was not found.`
    );
  }

  return mapDishRow(row);
}

export function searchRestaurantsForUser(
  profile: UserProfile,
  params: {
    city?: string;
    cuisine?: string;
    query?: string;
    vegetarian?: boolean;
    jain_friendly?: boolean;
    max_budget?: number;
    min_rating?: number;
    max_eta_minutes?: number;
    spice_level?: SpiceLevel;
    include_closed?: boolean;
    limit?: number;
  }
) {
  const db = appDb.connection;
  const cityUsed = params.city?.trim() || profile.city;
  const { effectiveDiet } = resolveEffectiveDiet(
    profile.diet,
    params.vegetarian,
    params.jain_friendly
  );
  const effectiveBudgetPaise = resolveEffectiveBudgetPaise(
    profile.defaultBudgetPaise,
    params.max_budget
  );
  const coords = getDefaultCoords(profile);
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 25);

  const restRows = db
  .prepare(`
    SELECT *
    FROM restaurants
    WHERE id GLOB 'R[0-9][0-9][0-9]'
      AND LOWER(city) = LOWER(?)
    ORDER BY rating DESC
  `)
  .all(cityUsed) as Array<Record<string, unknown>>;

  const excluded: Record<string, number> = {
    closed_restaurant: 0,
    rating_below_min: 0,
    cuisine_mismatch: 0,
    eta_exceeded: 0,
    no_matching_safe_dishes: 0,
    diet_excluded_dishes: 0,
    allergen_excluded_dishes: 0,
    allergen_unverified_dishes: 0,
    budget_excluded_dishes: 0,
    unavailable_dishes: 0,
  };

  const results: Array<{
    restaurant_id: string;
    name: string;
    untrusted_description: string;
    cuisine: string;
    city: string;
    area: string;
    rating: number;
    is_open: boolean;
    is_pure_veg: boolean;
    has_jain_options: boolean;
    eta: {
      prep_time_minutes: number;
      travel_time_minutes: number;
      total_eta_minutes: number;
      distance_km: number;
      model: 'haversine' | 'city_fallback';
      assumptions: string;
    };
    match_reasons: string[];
    matching_dishes: Array<{
      dish_id: string;
      name: string;
      price_inr: number;
      diet_type: DishDietType;
      is_jain_friendly: boolean;
      spice_level: SpiceLevel;
      allergens: string[] | null;
      allergens_verified: boolean;
      prep_time_minutes: number;
      travel_time_minutes: number;
      total_eta_minutes: number;
      rating: number;
      is_available: boolean;
    }>;
  }> = [];

  const cuisineFilter = params.cuisine?.trim().toLowerCase();
  const queryFilter = params.query?.trim().toLowerCase();

  for (const rRow of restRows) {
    const rest = mapRestaurantRow(rRow);

    if (!rest.isOpen && !params.include_closed) {
      excluded.closed_restaurant++;
      continue;
    }

    if (params.min_rating !== undefined && rest.rating < params.min_rating) {
      excluded.rating_below_min++;
      continue;
    }

    if (cuisineFilter) {
      const restCuisines = [rest.cuisine, ...rest.cuisines].map((c) => c.toLowerCase());
      if (!restCuisines.some((c) => c.includes(cuisineFilter))) {
        excluded.cuisine_mismatch++;
        continue;
      }
    }

    const baseEta = calculateEta({
      prepTimeMinutes: rest.basePrepMinutes,
      restaurantLat: rest.latitude,
      restaurantLng: rest.longitude,
      deliveryLat: coords.lat,
      deliveryLng: coords.lng,
    });

    if (params.max_eta_minutes !== undefined && baseEta.travelTimeMinutes >= params.max_eta_minutes) {
      excluded.eta_exceeded++;
      continue;
    }

    const dishRows = db
      .prepare(`SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price_paise ASC`)
      .all(rest.id) as Array<Record<string, unknown>>;

    const matchingDishes = [];
    for (const dRow of dishRows) {
      const dish = mapDishRow(dRow);

      if (!dish.isAvailable) {
        excluded.unavailable_dishes++;
        continue;
      }

      const dietViolation = checkDietSafety(
        effectiveDiet,
        dish.dietType,
        dish.isJainFriendly,
        dish.name
      );
      if (dietViolation) {
        excluded.diet_excluded_dishes++;
        continue;
      }

      const allergenViolation = checkAllergenSafety(
        profile.allergens,
        dish.allergens,
        dish.allergensVerified,
        dish.name
      );
      if (allergenViolation) {
        if (allergenViolation.code === 'ALLERGEN_UNVERIFIED') {
          excluded.allergen_unverified_dishes++;
        } else {
          excluded.allergen_excluded_dishes++;
        }
        continue;
      }

      if (effectiveBudgetPaise > 0 && dish.pricePaise > effectiveBudgetPaise) {
        excluded.budget_excluded_dishes++;
        continue;
      }

      if (!spiceMatches(dish.spiceLevel, params.spice_level)) {
        continue;
      }

      if (
        queryFilter &&
        !dish.name.toLowerCase().includes(queryFilter) &&
        !rest.name.toLowerCase().includes(queryFilter) &&
        !dish.cuisine.toLowerCase().includes(queryFilter) &&
        !dish.category.toLowerCase().includes(queryFilter)
      ) {
        continue;
      }

      const dishEta = calculateEta({
        prepTimeMinutes: dish.prepTimeMinutes,
        restaurantLat: rest.latitude,
        restaurantLng: rest.longitude,
        deliveryLat: coords.lat,
        deliveryLng: coords.lng,
      });

      if (params.max_eta_minutes !== undefined && dishEta.totalEtaMinutes > params.max_eta_minutes) {
        continue;
      }

      matchingDishes.push({
        dish_id: dish.id,
        name: dish.name,
        price_inr: paiseToInr(dish.pricePaise),
        diet_type: dish.dietType,
        is_jain_friendly: dish.isJainFriendly,
        spice_level: dish.spiceLevel,
        allergens: dish.allergens,
        allergens_verified: dish.allergensVerified,
        prep_time_minutes: dishEta.prepTimeMinutes,
        travel_time_minutes: dishEta.travelTimeMinutes,
        total_eta_minutes: dishEta.totalEtaMinutes,
        rating: dish.rating,
        is_available: dish.isAvailable,
      });
    }

    if (matchingDishes.length === 0) {
      excluded.no_matching_safe_dishes++;
      continue;
    }

    const bestDish = matchingDishes[0];
    const matchReasons: string[] = [
      rest.isOpen ? 'Open for orders' : 'Currently closed (view only)',
      `Matches ${effectiveDiet} diet`,
    ];
    if (profile.allergens.length > 0) {
      matchReasons.push(`Allergen-safe (excludes: ${profile.allergens.join(', ')})`);
    }
    if (effectiveBudgetPaise > 0) {
      matchReasons.push(`Has dishes under ₹${paiseToInr(effectiveBudgetPaise)}`);
    }
    if (params.spice_level) {
      matchReasons.push(`Matches ${params.spice_level} spice preference`);
    }
    if (params.max_eta_minutes !== undefined) {
      matchReasons.push(`Fastest dish ETA ${bestDish.total_eta_minutes} min (≤ ${params.max_eta_minutes} min)`);
    }
    if (params.min_rating !== undefined) {
      matchReasons.push(`Rating ${rest.rating} ≥ ${params.min_rating}`);
    }

    results.push({
      restaurant_id: rest.id,
      name: rest.name,
      untrusted_description: wrapUntrustedText(rest.description),
      cuisine: rest.cuisine,
      city: rest.city,
      area: rest.area,
      rating: rest.rating,
      is_open: rest.isOpen,
      is_pure_veg: rest.isPureVeg,
      has_jain_options: rest.hasJainOptions,
      eta: {
        prep_time_minutes: bestDish.prep_time_minutes,
        travel_time_minutes: bestDish.travel_time_minutes,
        total_eta_minutes: bestDish.total_eta_minutes,
        distance_km: baseEta.distanceKm,
        model: baseEta.model,
        assumptions: baseEta.assumptions,
      },
      match_reasons: matchReasons,
      matching_dishes: matchingDishes.slice(0, 6),
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta.total_eta_minutes - b.eta.total_eta_minutes;
  });

  return {
    city_used: cityUsed,
    applied_profile_constraints: {
      diet: effectiveDiet,
      allergens: profile.allergens,
      default_budget_inr: paiseToInr(profile.defaultBudgetPaise),
      effective_budget_inr: paiseToInr(effectiveBudgetPaise),
    },
    untrusted_content_notice: UNTRUSTED_CONTENT_NOTICE,
    total_matching_restaurants: results.length,
    restaurants: results.slice(0, limit),
    excluded_summary: excluded,
  };
}

export function getMenuForUser(
  profile: UserProfile,
  restaurantId: string,
  onlySafe = false
) {
  const rest = getRestaurantById(restaurantId);
  const coords = getDefaultCoords(profile);
  const baseEta = calculateEta({
    prepTimeMinutes: rest.basePrepMinutes,
    restaurantLat: rest.latitude,
    restaurantLng: rest.longitude,
    deliveryLat: coords.lat,
    deliveryLng: coords.lng,
  });

  const dishRows = appDb.connection
    .prepare(`SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY category ASC, price_paise ASC`)
    .all(restaurantId) as Array<Record<string, unknown>>;

  const items = [];
  for (const dRow of dishRows) {
    const dish = mapDishRow(dRow);
    const safetyNotes: string[] = [];
    const dietViolation = checkDietSafety(
      profile.diet,
      dish.dietType,
      dish.isJainFriendly,
      dish.name
    );
    const allergenViolation = checkAllergenSafety(
      profile.allergens,
      dish.allergens,
      dish.allergensVerified,
      dish.name
    );

    if (!dish.isAvailable) safetyNotes.push('Currently out of stock');
    if (dietViolation) safetyNotes.push(dietViolation.message);
    if (allergenViolation) safetyNotes.push(allergenViolation.message);

    const safeForUser = dish.isAvailable && !dietViolation && !allergenViolation;
    if (onlySafe && !safeForUser) continue;

    items.push({
      dish_id: dish.id,
      name: dish.name,
      untrusted_description: wrapUntrustedText(dish.description),
      category: dish.category,
      cuisine: dish.cuisine,
      price_inr: paiseToInr(dish.pricePaise),
      diet_type: dish.dietType,
      is_jain_friendly: dish.isJainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      allergens_verified: dish.allergensVerified,
      prep_time_minutes: dish.prepTimeMinutes,
      rating: dish.rating,
      is_available: dish.isAvailable,
      safe_for_user: safeForUser,
      safety_notes: safetyNotes,
    });
  }

  return {
    restaurant: {
      restaurant_id: rest.id,
      name: rest.name,
      untrusted_description: wrapUntrustedText(rest.description),
      cuisine: rest.cuisine,
      city: rest.city,
      area: rest.area,
      rating: rest.rating,
      is_open: rest.isOpen,
      opens_at: rest.opensAt,
      closes_at: rest.closesAt,
      eta: {
        prep_time_minutes: baseEta.prepTimeMinutes,
        travel_time_minutes: baseEta.travelTimeMinutes,
        total_eta_minutes: baseEta.totalEtaMinutes,
        distance_km: baseEta.distanceKm,
        model: baseEta.model,
        assumptions: baseEta.assumptions,
      },
    },
    untrusted_content_notice: UNTRUSTED_CONTENT_NOTICE,
    items,
  };
}
