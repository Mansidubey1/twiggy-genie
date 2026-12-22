import fs from 'node:fs';
import path from 'node:path';
import { appDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { inrToPaise, normalizeAllergenList } from '../src/policy/index.js';

interface RawRestaurant {
  id: string;
  name: string;
  description: string;
  cuisine: string;
  cuisines: string[];
  city: string;
  area: string;
  address: string;
  latitude: number;
  longitude: number;
  rating: number;
  review_count: number;
  is_open: boolean;
  opens_at: string;
  closes_at: string;
  base_prep_minutes: number;
  cost_for_two_inr: number;
  is_pure_veg: boolean;
  has_jain_options: boolean;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  description: string;
  cuisine: string;
  category: string;
  diet_type: 'veg' | 'eggetarian' | 'nonveg';
  is_jain_friendly: boolean;
  spice_level: 'mild' | 'medium' | 'spicy' | 'extra_spicy';
  allergens: string[] | null;
  allergens_verified: boolean;
  price_inr: number;
  prep_time_minutes: number;
  rating: number;
  is_available: boolean;
}

export function seedDatabase(dataDir?: string): { restaurants: number; dishes: number } {
  const dir = dataDir ?? path.resolve(process.cwd(), 'data');
  const restaurantsPath = path.join(dir, 'restaurants.json');
  const dishesPath = path.join(dir, 'dishes.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(`Dataset files not found in ${dir}. Run "npm run dataset:generate" first.`);
  }

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, 'utf8')) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, 'utf8')) as RawDish[];
  const now = new Date().toISOString();

  appDb.init();
  runMigrations();
  const db = appDb.connection;

  appDb.transaction(() => {
    const upsertRestaurant = db.prepare(`
      INSERT INTO restaurants (
        id, name, description, cuisine, cuisines_json, city, area, address,
        latitude, longitude, rating, review_count, is_open, opens_at, closes_at,
        base_prep_minutes, cost_for_two_paise, is_pure_veg, has_jain_options, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        cuisine = excluded.cuisine,
        cuisines_json = excluded.cuisines_json,
        city = excluded.city,
        area = excluded.area,
        address = excluded.address,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        rating = excluded.rating,
        review_count = excluded.review_count,
        is_open = excluded.is_open,
        opens_at = excluded.opens_at,
        closes_at = excluded.closes_at,
        base_prep_minutes = excluded.base_prep_minutes,
        cost_for_two_paise = excluded.cost_for_two_paise,
        is_pure_veg = excluded.is_pure_veg,
        has_jain_options = excluded.has_jain_options,
        updated_at = excluded.updated_at
    `);

    for (const r of restaurants) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.description,
        r.cuisine,
        JSON.stringify(r.cuisines ?? [r.cuisine]),
        r.city,
        r.area,
        r.address,
        r.latitude,
        r.longitude,
        r.rating,
        r.review_count ?? 0,
        r.is_open ? 1 : 0,
        r.opens_at,
        r.closes_at,
        r.base_prep_minutes,
        inrToPaise(r.cost_for_two_inr),
        r.is_pure_veg ? 1 : 0,
        r.has_jain_options ? 1 : 0,
        now
      );
    }

    const upsertDish = db.prepare(`
      INSERT INTO dishes (
        id, restaurant_id, name, description, cuisine, category, diet_type,
        is_jain_friendly, spice_level, allergens_json, allergens_verified,
        price_paise, prep_time_minutes, rating, is_available, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        name = excluded.name,
        description = excluded.description,
        cuisine = excluded.cuisine,
        category = excluded.category,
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

    for (const d of dishes) {
      const verified = d.allergens_verified !== false && d.allergens !== null;
      const allergensJson = verified ? JSON.stringify(normalizeAllergenList(d.allergens)) : null;
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.description,
        d.cuisine,
        d.category,
        d.diet_type,
        d.is_jain_friendly ? 1 : 0,
        d.spice_level,
        allergensJson,
        verified ? 1 : 0,
        inrToPaise(d.price_inr),
        d.prep_time_minutes,
        d.rating,
        d.is_available ? 1 : 0,
        now
      );
    }
  });

  return { restaurants: restaurants.length, dishes: dishes.length };
}

if (process.argv[1]?.includes('seed')) {
  const res = seedDatabase();
  console.log(`Seeded ${res.restaurants} restaurants and ${res.dishes} dishes into SQLite.`);
}
