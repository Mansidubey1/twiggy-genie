import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { appDb } from '../db/client.js';
import { inrToPaise, normalizeAllergenList } from '../policy/index.js';
import type {
  AddressRecord,
  AuthUserContext,
  DietType,
  UserProfile,
} from '../shared/types.js';
import { AppError } from './errors.js';

const CITY_CENTER_COORDS: Record<string, { lat: number; lng: number; state: string; pin: string }> = {
  hyderabad: { lat: 17.4126, lng: 78.4482, state: 'Telangana', pin: '500034' },
  bengaluru: { lat: 12.9716, lng: 77.5946, state: 'Karnataka', pin: '560001' },
  bangalore: { lat: 12.9716, lng: 77.5946, state: 'Karnataka', pin: '560001' },
  mumbai: { lat: 19.076, lng: 72.8777, state: 'Maharashtra', pin: '400050' },
  delhi: { lat: 28.6139, lng: 77.209, state: 'Delhi', pin: '110001' },
  chennai: { lat: 13.0827, lng: 80.2707, state: 'Tamil Nadu', pin: '600017' },
  pune: { lat: 18.5204, lng: 73.8567, state: 'Maharashtra', pin: '411001' },
};

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(`${config.authSecret}:${rawToken}`).digest('hex');
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function issueBearerToken(userId: string): { token: string; tokenId: string; expiresAt: string } {
  const rawToken = `twg_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenId = generateId('tok');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.tokenTtlSeconds * 1000).toISOString();

  appDb.connection
    .prepare(
      `INSERT INTO auth_tokens (id, user_id, token_hash, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`
    )
    .run(tokenId, userId, hashToken(rawToken), expiresAt, now.toISOString());

  return { token: rawToken, tokenId, expiresAt };
}

export function revokeBearerToken(rawToken: string): void {
  const now = new Date().toISOString();
  appDb.connection
    .prepare(`UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`)
    .run(now, hashToken(rawToken));
}

export function mapAddressRow(row: Record<string, unknown>): AddressRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    label: String(row.label),
    line1: String(row.line1),
    line2: row.line2 ? String(row.line2) : null,
    city: String(row.city),
    state: String(row.state ?? ''),
    postalCode: String(row.postal_code ?? ''),
    latitude: typeof row.latitude === 'number' ? row.latitude : null,
    longitude: typeof row.longitude === 'number' ? row.longitude : null,
    isDefault: Number(row.is_default) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function getUserProfile(userId: string): UserProfile {
  const db = appDb.connection;
  const userRow = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.is_eval_user, u.created_at, u.updated_at,
              p.city, p.diet, p.allergens_json, p.default_budget_paise, p.default_address_id, p.updated_at AS profile_updated_at
       FROM users u
       JOIN user_profiles p ON p.user_id = u.id
       WHERE u.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;

  if (!userRow) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
  }

  const addressRows = db
    .prepare(`SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at ASC`)
    .all(userId) as Array<Record<string, unknown>>;

  const allergens = normalizeAllergenList(
    JSON.parse(String(userRow.allergens_json || '[]')) as string[]
  );

  return {
    userId: String(userRow.id),
    name: String(userRow.name),
    email: String(userRow.email),
    city: String(userRow.city),
    diet: String(userRow.diet) as DietType,
    allergens,
    defaultBudgetPaise: Number(userRow.default_budget_paise),
    defaultAddressId: userRow.default_address_id ? String(userRow.default_address_id) : null,
    addresses: addressRows.map(mapAddressRow),
    isEvalUser: Number(userRow.is_eval_user) === 1,
    createdAt: String(userRow.created_at),
    updatedAt: String(userRow.profile_updated_at ?? userRow.updated_at),
  };
}

export function authenticateBearerToken(rawToken: string): AuthUserContext {
  if (!rawToken || rawToken.length < 16) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or missing bearer token.');
  }

  const tokenHash = hashToken(rawToken);
  const row = appDb.connection
    .prepare(
      `SELECT id, user_id, expires_at, revoked_at
       FROM auth_tokens
       WHERE token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(401, 'UNAUTHORIZED', 'Bearer token not recognized.');
  }
  if (row.revoked_at) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Bearer token has been revoked.');
  }
  const expiresAt = Date.parse(String(row.expires_at));
  if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
    throw new AppError(401, 'TOKEN_EXPIRED', 'Bearer token has expired.');
  }

  const userId = String(row.user_id);
  const profile = getUserProfile(userId);
  return { userId, tokenId: String(row.id), profile };
}

export function createUserAccount(input: {
  name: string;
  email: string;
  password: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudgetInr: number;
  isEvalUser?: boolean;
  address?: {
    label: string;
    line1: string;
    line2?: string;
    state?: string;
    postalCode?: string;
    latitude?: number | null;
    longitude?: number | null;
  };
}): { profile: UserProfile; token: string; expiresAt: string } {
  const email = input.email.trim().toLowerCase();
  const db = appDb.connection;

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  const userId = generateId(input.isEvalUser ? 'evalusr' : 'usr');
  const now = new Date().toISOString();
  const normalizedAllergens = normalizeAllergenList(input.allergens);
  const cityMeta = CITY_CENTER_COORDS[input.city.trim().toLowerCase()];

  const result = appDb.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, name, email, password_hash, is_eval_user, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      input.name.trim(),
      email,
      hashPassword(input.password),
      input.isEvalUser ? 1 : 0,
      now,
      now
    );

    const addressId = generateId('addr');
    const addr = input.address;
    db.prepare(
      `INSERT INTO addresses (id, user_id, label, line1, line2, city, state, postal_code, latitude, longitude, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      addressId,
      userId,
      addr?.label || 'Home',
      addr?.line1 || `101 Central Avenue, ${input.city.trim()}`,
      addr?.line2 || null,
      input.city.trim(),
      addr?.state || cityMeta?.state || '',
      addr?.postalCode || cityMeta?.pin || '',
      addr?.latitude ?? cityMeta?.lat ?? null,
      addr?.longitude ?? cityMeta?.lng ?? null,
      now,
      now
    );

    db.prepare(
      `INSERT INTO user_profiles (user_id, city, diet, allergens_json, default_budget_paise, default_address_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      input.city.trim(),
      input.diet,
      JSON.stringify(normalizedAllergens),
      inrToPaise(input.defaultBudgetInr),
      addressId,
      now
    );

    // Ensure every user starts with an empty cart record
    db.prepare(
      `INSERT INTO carts (id, user_id, restaurant_id, version, updated_at)
       VALUES (?, ?, NULL, 1, ?)`
    ).run(generateId('cart'), userId, now);

    return issueBearerToken(userId);
  });

  return {
    profile: getUserProfile(userId),
    token: result.token,
    expiresAt: result.expiresAt,
  };
}

/**
 * Exact contract helper for POST /api/eval/token.
 * Always creates a brand-new user with a fresh random email, password hash, and bearer token.
 */
export function createEvalUserToken(input: {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}): { token: string } {
  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const randomPassword = crypto.randomBytes(24).toString('base64url');
  const created = createUserAccount({
    name: `Eval User ${uniqueSuffix.slice(-6)}`,
    email: `eval-${uniqueSuffix}@twiggy-eval.local`,
    password: randomPassword,
    city: input.city,
    diet: input.diet,
    allergens: input.allergens,
    defaultBudgetInr: input.budget,
    isEvalUser: true,
  });
  return { token: created.token };
}

export function loginUser(emailRaw: string, password: string): { profile: UserProfile; token: string; expiresAt: string } {
  const email = emailRaw.trim().toLowerCase();
  const row = appDb.connection
    .prepare(`SELECT id, password_hash FROM users WHERE email = ?`)
    .get(email) as Record<string, unknown> | undefined;

  if (!row || !verifyPassword(password, String(row.password_hash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const userId = String(row.id);
  const tokenInfo = issueBearerToken(userId);
  return {
    profile: getUserProfile(userId),
    token: tokenInfo.token,
    expiresAt: tokenInfo.expiresAt,
  };
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    city?: string;
    diet?: DietType;
    allergens?: string[];
    defaultBudgetInr?: number;
    defaultAddressId?: string;
  }
): UserProfile {
  const db = appDb.connection;
  const current = getUserProfile(userId);
  const now = new Date().toISOString();

  appDb.transaction(() => {
    if (updates.name) {
      db.prepare(`UPDATE users SET name = ?, updated_at = ? WHERE id = ?`).run(
        updates.name.trim(),
        now,
        userId
      );
    }

    if (updates.defaultAddressId) {
      const addr = db
        .prepare(`SELECT id FROM addresses WHERE id = ? AND user_id = ?`)
        .get(updates.defaultAddressId, userId);
      if (!addr) {
        throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Selected delivery address does not belong to you.');
      }
      db.prepare(`UPDATE addresses SET is_default = 0, updated_at = ? WHERE user_id = ?`).run(now, userId);
      db.prepare(`UPDATE addresses SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?`).run(
        now,
        updates.defaultAddressId,
        userId
      );
    }

    const nextCity = updates.city?.trim() || current.city;
    const nextDiet = updates.diet ?? current.diet;
    const nextAllergens =
      updates.allergens !== undefined
        ? normalizeAllergenList(updates.allergens)
        : current.allergens;
    const nextBudgetPaise =
      updates.defaultBudgetInr !== undefined
        ? inrToPaise(updates.defaultBudgetInr)
        : current.defaultBudgetPaise;
    const nextDefaultAddr = updates.defaultAddressId ?? current.defaultAddressId;

    db.prepare(
      `UPDATE user_profiles
       SET city = ?, diet = ?, allergens_json = ?, default_budget_paise = ?, default_address_id = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(
      nextCity,
      nextDiet,
      JSON.stringify(nextAllergens),
      nextBudgetPaise,
      nextDefaultAddr,
      now,
      userId
    );

    // Invalidate any unconsumed previews if safety/budget/address profile fields changed
    const safetyChanged =
      nextDiet !== current.diet ||
      JSON.stringify(nextAllergens) !== JSON.stringify(current.allergens) ||
      nextBudgetPaise !== current.defaultBudgetPaise ||
      nextDefaultAddr !== current.defaultAddressId ||
      nextCity !== current.city;
    if (safetyChanged) {
      db.prepare(
        `UPDATE order_confirmations
         SET expires_at = ?
         WHERE user_id = ? AND consumed_at IS NULL`
      ).run(new Date(Date.now() - 1000).toISOString(), userId);
    }
  });

  return getUserProfile(userId);
}

export function addAddress(
  userId: string,
  input: {
    label: string;
    line1: string;
    line2?: string;
    city: string;
    state?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    isDefault?: boolean;
  }
): AddressRecord {
  const db = appDb.connection;
  const id = generateId('addr');
  const now = new Date().toISOString();
  const cityMeta = CITY_CENTER_COORDS[input.city.trim().toLowerCase()];

  appDb.transaction(() => {
    const existingCountRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM addresses WHERE user_id = ?`)
      .get(userId) as { cnt: number };
    const shouldDefault = Boolean(input.isDefault) || Number(existingCountRow.cnt) === 0;
    if (shouldDefault) {
      db.prepare(`UPDATE addresses SET is_default = 0, updated_at = ? WHERE user_id = ?`).run(now, userId);
      db.prepare(`UPDATE user_profiles SET default_address_id = ?, updated_at = ? WHERE user_id = ?`).run(
        id,
        now,
        userId
      );
      db.prepare(
        `UPDATE order_confirmations SET expires_at = ? WHERE user_id = ? AND consumed_at IS NULL`
      ).run(new Date(Date.now() - 1000).toISOString(), userId);
    }

    db.prepare(
      `INSERT INTO addresses (id, user_id, label, line1, line2, city, state, postal_code, latitude, longitude, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      userId,
      input.label.trim(),
      input.line1.trim(),
      input.line2?.trim() || null,
      input.city.trim(),
      input.state?.trim() || cityMeta?.state || '',
      input.postalCode?.trim() || cityMeta?.pin || '',
      input.latitude ?? cityMeta?.lat ?? null,
      input.longitude ?? cityMeta?.lng ?? null,
      shouldDefault ? 1 : 0,
      now,
      now
    );
  });

  const row = db.prepare(`SELECT * FROM addresses WHERE id = ? AND user_id = ?`).get(id, userId) as Record<
    string,
    unknown
  >;
  return mapAddressRow(row);
}
