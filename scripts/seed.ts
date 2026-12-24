
import fs from 'node:fs';
import path from 'node:path';
import { appDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

interface OfficialRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface OfficialDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

interface OfficialIntent {
  id: number;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
  };
  text: string;
  expect: Record<string, unknown>;
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function assertValid(
  condition: unknown,
  message: string
): asserts condition {
  if (!condition) {
    throw new Error(`Dataset validation failed: ${message}`);
  }
}

function parseOpeningHours(value: string): {
  opensAt: string;
  closesAt: string;
} {
  const match = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(value);

  assertValid(match, `Invalid opening hours: ${value}`);

  return {
    opensAt: match[1],
    closesAt: match[2],
  };
}

function mapDiet(value: OfficialDish['veg_type']): string {
  if (value === 'egg') return 'eggetarian';
  return value;
}

function mapSpice(value: number): string {
  if (value >= 0 && value <= 2) return 'mild';
  if (value === 3) return 'medium';
  if (value === 4) return 'spicy';
  if (value === 5) return 'extra_spicy';

  throw new Error(`Unsupported spice level: ${value}`);
}

function validateDataset(
  restaurants: OfficialRestaurant[],
  dishes: OfficialDish[],
  intents: OfficialIntent[]
): void {
  assertValid(restaurants.length === 120, 'Expected 120 restaurants');
  assertValid(dishes.length === 3000, 'Expected 3000 dishes');
  assertValid(intents.length === 40, 'Expected 40 intents');

  const restaurantIds = new Set<string>();

  for (const restaurant of restaurants) {
    assertValid(
      /^R\d{3}$/.test(restaurant.id),
      `Invalid restaurant ID: ${restaurant.id}`
    );

    assertValid(
      !restaurantIds.has(restaurant.id),
      `Duplicate restaurant ID: ${restaurant.id}`
    );

    restaurantIds.add(restaurant.id);

    assertValid(
      Number.isFinite(restaurant.lat) &&
      Number.isFinite(restaurant.lng),
      `Invalid coordinates for ${restaurant.id}`
    );

    assertValid(
      restaurant.price_band >= 1 &&
      restaurant.price_band <= 4,
      `Invalid price band for ${restaurant.id}`
    );

    parseOpeningHours(restaurant.open_hours);
  }

  const dishIds = new Set<string>();
  const dishCounts = new Map<string, number>();

  for (const dish of dishes) {
    assertValid(
      /^D\d{4}$/.test(dish.id),
      `Invalid dish ID: ${dish.id}`
    );

    assertValid(
      !dishIds.has(dish.id),
      `Duplicate dish ID: ${dish.id}`
    );

    dishIds.add(dish.id);

    assertValid(
      restaurantIds.has(dish.restaurant_id),
      `${dish.id} references missing restaurant ${dish.restaurant_id}`
    );

    assertValid(
      ['veg', 'egg', 'nonveg'].includes(dish.veg_type),
      `Invalid diet type for ${dish.id}`
    );

    mapSpice(dish.spice_level);

    assertValid(
      Array.isArray(dish.allergens),
      `Invalid allergen list for ${dish.id}`
    );

    assertValid(
      Number.isFinite(dish.price) && dish.price >= 0,
      `Invalid price for ${dish.id}`
    );

    assertValid(
      Number.isInteger(dish.prep_minutes) && dish.prep_minutes >= 1,
      `Invalid preparation time for ${dish.id}`
    );

    dishCounts.set(
      dish.restaurant_id,
      (dishCounts.get(dish.restaurant_id) ?? 0) + 1
    );
  }

  for (const restaurant of restaurants) {
    assertValid(
      dishCounts.get(restaurant.id) === 25,
      `${restaurant.id} must have exactly 25 dishes`
    );
  }

  for (const intent of intents) {
    assertValid(
      typeof intent.text === 'string' &&
      intent.text.length > 0,
      `Invalid intent ${intent.id}`
    );

    assertValid(
      Array.isArray(intent.profile.allergens),
      `Invalid allergens in intent ${intent.id}`
    );
  }
}

export function seedDatabase(
  dataDir = path.resolve(process.cwd(), 'data_given')
): void {
  const restaurantsPath = path.join(dataDir, 'restaurants.json');
  const dishesPath = path.join(dataDir, 'dishes.json');
  const intentsPath = path.join(dataDir, 'intents.json');

  for (const file of [restaurantsPath, dishesPath, intentsPath]) {
    assertValid(fs.existsSync(file), `Missing file: ${file}`);
  }

  const restaurants =
    readJson<OfficialRestaurant[]>(restaurantsPath);

  const dishes =
    readJson<OfficialDish[]>(dishesPath);

  const intents =
    readJson<OfficialIntent[]>(intentsPath);

  // Validate everything before touching the database.
  validateDataset(restaurants, dishes, intents);

  runMigrations();

  const db = appDb.connection;
  const now = new Date().toISOString();

  const restaurantStatement = db.prepare(`
    INSERT INTO restaurants (
      id, name, description, cuisine, cuisines_json,
      city, area, address, latitude, longitude,
      rating, review_count, is_open, opens_at, closes_at,
      base_prep_minutes, cost_for_two_paise, price_band,
      is_pure_veg, has_jain_options, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      cuisine = excluded.cuisine,
      cuisines_json = excluded.cuisines_json,
      city = excluded.city,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      rating = excluded.rating,
      is_open = excluded.is_open,
      opens_at = excluded.opens_at,
      closes_at = excluded.closes_at,
      base_prep_minutes = excluded.base_prep_minutes,
      cost_for_two_paise = excluded.cost_for_two_paise,
      price_band = excluded.price_band,
      is_pure_veg = excluded.is_pure_veg,
      has_jain_options = excluded.has_jain_options,
      updated_at = excluded.updated_at
  `);

  const dishStatement = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, description, cuisine,
      category, diet_type, is_jain_friendly, spice_level,
      allergens_json, allergens_verified, price_paise,
      prep_time_minutes, rating, is_available, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      cuisine = excluded.cuisine,
      diet_type = excluded.diet_type,
      is_jain_friendly = excluded.is_jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      allergens_verified = excluded.allergens_verified,
      price_paise = excluded.price_paise,
      prep_time_minutes = excluded.prep_time_minutes,
      rating = excluded.rating,
      is_available = excluded.is_available,
      updated_at = excluded.updated_at
  `);

  const dishesByRestaurant = new Map<string, OfficialDish[]>();

  for (const dish of dishes) {
    const existing =
      dishesByRestaurant.get(dish.restaurant_id) ?? [];

    existing.push(dish);
    dishesByRestaurant.set(dish.restaurant_id, existing);
  }

  appDb.transaction(() => {
    for (const restaurant of restaurants) {
      const restaurantDishes =
        dishesByRestaurant.get(restaurant.id)!;

      const hours = parseOpeningHours(restaurant.open_hours);

      const basePrep = Math.min(
        ...restaurantDishes.map((dish) => dish.prep_minutes)
      );

      const isPureVeg = restaurantDishes.every(
        (dish) => dish.veg_type === 'veg'
      );

      const hasJainOptions = restaurantDishes.some(
        (dish) => dish.jain_friendly
      );

      restaurantStatement.run(
        restaurant.id,
        restaurant.name,
        restaurant.description,
        restaurant.cuisine,
        JSON.stringify([restaurant.cuisine]),
        restaurant.city,
        '',
        '',
        restaurant.lat,
        restaurant.lng,
        restaurant.rating,
        0,
        restaurant.is_open ? 1 : 0,
        hours.opensAt,
        hours.closesAt,
        basePrep,
        0,
        restaurant.price_band,
        isPureVeg ? 1 : 0,
        hasJainOptions ? 1 : 0,
        now
      );
    }

    for (const dish of dishes) {
      const restaurant = restaurants.find(
        (item) => item.id === dish.restaurant_id
      )!;

      dishStatement.run(
        dish.id,
        dish.restaurant_id,
        dish.name,
        '',
        restaurant.cuisine,
        'Other',
        mapDiet(dish.veg_type),
        dish.jain_friendly ? 1 : 0,
        mapSpice(dish.spice_level),
        JSON.stringify(dish.allergens),
        1,
        Math.round(dish.price * 100),
        dish.prep_minutes,
        dish.rating,
        1,
        now
      );
    }
  });

  console.log('Official Twiggy dataset imported successfully.');
  console.log(`Restaurants imported: ${restaurants.length}`);
  console.log(`Dishes imported: ${dishes.length}`);
  console.log(`Evaluation intents validated: ${intents.length}`);
  console.log(`Database: ${appDb.resolveSqlitePath()}`);
}

if (process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve('scripts/seed.ts')) {
  try {
    seedDatabase();
  } catch (error) {
    console.error('Dataset import failed:', error);
    process.exitCode = 1;
  }
}
