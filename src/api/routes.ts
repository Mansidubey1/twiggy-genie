import { Router } from 'express';
import { getOrCreateSession, getSessionMessages, runGenieTurn } from '../agent/genieAgent.js';
import { config } from '../config/env.js';
import { appDb } from '../db/client.js';
import { paiseToInr } from '../policy/index.js';
import {
  addAddress,
  authenticateBearerToken,
  createEvalUserToken,
  createUserAccount,
  getUserProfile,
  loginUser,
  revokeBearerToken,
  updateUserProfile,
} from '../services/authService.js';
import {
  addOrUpdateCartItem,
  clearCart,
  getCartView,
  updateCartItemQuantity,
} from '../services/cartService.js';
import { AppError } from '../services/errors.js';
import {
  cancelOrderForUser,
  getOrderForUser,
  listOrdersForUser,
  placeOrder,
  previewOrder,
} from '../services/orderService.js';
import {
  getDishById,
  getMenuForUser,
  getRestaurantById,
  searchRestaurantsForUser,
} from '../services/restaurantService.js';
import {
  AddToCartInputSchema,
  AgentChatRequestSchema,
  CancelOrderInputSchema,
  CreateAddressSchema,
  EvalTokenRequestSchema,
  LoginRequestSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SignupRequestSchema,
  SpiceLevelSchema,
  UpdateCartItemSchema,
  UpdateProfileSchema,
} from '../shared/schemas.js';
import type { UserProfile } from '../shared/types.js';
import { createRateLimiter, requireAuth } from './middleware.js';

export function buildApiRouter(): Router {
  const router = Router();
  const authLimiter = createRateLimiter(config.authRateLimitMaxRequests, config.rateLimitWindowMs);

  // Health Check
  router.get('/health', (_req, res) => {
    let dbOk = false;
    let restaurantCount = 0;
    let dishCount = 0;
    try {
      const r = appDb.connection.prepare('SELECT COUNT(*) AS cnt FROM restaurants').get() as { cnt: number };
      const d = appDb.connection.prepare('SELECT COUNT(*) AS cnt FROM dishes').get() as { cnt: number };
      dbOk = true;
      restaurantCount = Number(r.cnt);
      dishCount = Number(d.cnt);
    } catch {
      dbOk = false;
    }

    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      service: 'twiggy-genie',
      database: dbOk ? 'connected' : 'error',
      catalog: { restaurants: restaurantCount, dishes: dishCount },
      mcpEndpoint: '/mcp',
      agentProvider: config.llmProvider === 'local' || !config.llmApiKey ? 'local-deterministic' : config.llmProvider,
      timestamp: new Date().toISOString(),
    });
  });

  // =========================================================
  // EXACT REQUIRED EVALUATION CONTRACT: POST /api/eval/token
  // Creates a fresh user every call and returns ONLY {"token": "..."}
  // =========================================================
  router.post('/api/eval/token', authLimiter, (req, res, next) => {
    try {
      const parsed = EvalTokenRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid eval token request payload.', {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      const { token } = createEvalUserToken(parsed.data);
      res.status(201).json({ token });
    } catch (err) {
      next(err);
    }
  });

  // ---- Auth Routes ----
  router.post('/api/auth/signup', authLimiter, (req, res, next) => {
    try {
      const parsed = SignupRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid signup payload.', {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      const result = createUserAccount(parsed.data);
      res.status(201).json({
        token: result.token,
        expiresAt: result.expiresAt,
        profile: result.profile,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/auth/login', authLimiter, (req, res, next) => {
    try {
      const parsed = LoginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid login payload.');
      }
      const result = loginUser(parsed.data.email, parsed.data.password);
      res.json({
        token: result.token,
        expiresAt: result.expiresAt,
        profile: result.profile,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/auth/logout', requireAuth, (req, res) => {
    if (req.rawBearerToken) {
      revokeBearerToken(req.rawBearerToken);
    }
    res.json({ success: true });
  });

  // ---- Profile & Addresses ----
  router.get('/api/me', requireAuth, (req, res) => {
    res.json(getUserProfile(req.twiggyAuth!.userId));
  });

  router.patch('/api/me', requireAuth, (req, res, next) => {
    try {
      const parsed = UpdateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid profile update payload.', {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      res.json(updateUserProfile(req.twiggyAuth!.userId, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/me/addresses', requireAuth, (req, res, next) => {
    try {
      const parsed = CreateAddressSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid address payload.');
      }
      res.status(201).json(addAddress(req.twiggyAuth!.userId, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  // ---- Restaurants & Dishes ----
  const defaultPublicProfile = (city?: string): UserProfile => ({
    userId: 'public',
    name: 'Guest',
    email: 'guest@local',
    city: city || 'Hyderabad',
    diet: 'nonveg',
    allergens: [],
    defaultBudgetPaise: 0,
    defaultAddressId: null,
    addresses: [],
    isEvalUser: false,
    createdAt: '',
    updatedAt: '',
  });

  router.get('/api/restaurants', (req, res, next) => {
    try {
      const authProfile = (() => {
        const hdr = req.headers.authorization;
        if (!hdr?.startsWith('Bearer ')) return defaultPublicProfile(String(req.query.city ?? 'Hyderabad'));
        try {
          return authenticateBearerToken(hdr.slice('Bearer '.length).trim()).profile;
        } catch {
          return defaultPublicProfile(String(req.query.city ?? 'Hyderabad'));
        }
      })();

      const spiceParsed = req.query.spice_level
        ? SpiceLevelSchema.safeParse(String(req.query.spice_level))
        : null;

      const result = searchRestaurantsForUser(authProfile, {
        city: req.query.city ? String(req.query.city) : undefined,
        cuisine: req.query.cuisine ? String(req.query.cuisine) : undefined,
        query: req.query.query ? String(req.query.query) : undefined,
        vegetarian: req.query.vegetarian === 'true' ? true : undefined,
        jain_friendly: req.query.jain_friendly === 'true' ? true : undefined,
        max_budget: req.query.max_budget ? Number(req.query.max_budget) : undefined,
        min_rating: req.query.min_rating ? Number(req.query.min_rating) : undefined,
        max_eta_minutes: req.query.max_eta_minutes ? Number(req.query.max_eta_minutes) : undefined,
        spice_level: spiceParsed?.success ? spiceParsed.data : undefined,
        include_closed: req.query.include_closed === 'true',
        limit: req.query.limit ? Number(req.query.limit) : 12,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/restaurants/:id', (req, res, next) => {
    try {
      res.json(getRestaurantById(String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/restaurants/:id/menu', requireAuth, (req, res, next) => {
    try {
      res.json(
        getMenuForUser(
          getUserProfile(req.twiggyAuth!.userId),
          String(req.params.id),
          req.query.only_safe === 'true'
        )
      );
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/dishes/:id', (req, res, next) => {
    try {
      const dish = getDishById(String(req.params.id));
      res.json({ ...dish, priceInr: paiseToInr(dish.pricePaise) });
    } catch (err) {
      next(err);
    }
  });

  // ---- Cart ----
  router.get('/api/cart', requireAuth, (req, res) => {
    res.json(getCartView(getUserProfile(req.twiggyAuth!.userId)));
  });

  router.post('/api/cart/items', requireAuth, (req, res, next) => {
    try {
      const parsed = AddToCartInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid cart item payload.');
      }
      const { cart, addedItem } = addOrUpdateCartItem(getUserProfile(req.twiggyAuth!.userId), {
        dishId: parsed.data.dish_id,
        quantity: parsed.data.quantity,
        mode: parsed.data.mode,
        replaceCart: parsed.data.replace_cart,
      });
      res.status(201).json({ cart, addedItem });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/api/cart/items/:id', requireAuth, (req, res, next) => {
    try {
      const parsed = UpdateCartItemSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid quantity.');
      }
      res.json(
        updateCartItemQuantity(
          getUserProfile(req.twiggyAuth!.userId),
          String(req.params.id),
          parsed.data.quantity
        )
      );
    } catch (err) {
      next(err);
    }
  });

  router.delete('/api/cart/items/:id', requireAuth, (req, res, next) => {
    try {
      res.json(updateCartItemQuantity(getUserProfile(req.twiggyAuth!.userId), String(req.params.id), 0));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/api/cart', requireAuth, (req, res) => {
    res.json(clearCart(getUserProfile(req.twiggyAuth!.userId)));
  });

  // ---- Orders ----
  router.get('/api/orders', requireAuth, (req, res) => {
    res.json(listOrdersForUser(req.twiggyAuth!.userId));
  });

  router.post('/api/orders/preview', requireAuth, (req, res, next) => {
    try {
      const parsed = PreviewOrderInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid order preview payload.');
      }
      res.json(
        previewOrder(getUserProfile(req.twiggyAuth!.userId), {
          deliveryAddressId: parsed.data.delivery_address_id,
          specialInstructions: parsed.data.special_instructions,
        })
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/orders', requireAuth, (req, res, next) => {
    try {
      const parsed = PlaceOrderInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'CONFIRMATION_REQUIRED', 'A valid confirmation_id is required to place an order.');
      }
      const order = placeOrder(getUserProfile(req.twiggyAuth!.userId), {
        confirmationId: parsed.data.confirmation_id,
        highValueConfirmed: parsed.data.high_value_confirmed,
      });
      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/orders/:id', requireAuth, (req, res, next) => {
    try {
      res.json(getOrderForUser(req.twiggyAuth!.userId, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/orders/:id/cancel', requireAuth, (req, res, next) => {
    try {
      const parsed = CancelOrderInputSchema.safeParse({
        order_id: String(req.params.id),
        reason: req.body?.reason,
      });
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid cancellation request.');
      }
      res.json(cancelOrderForUser(req.twiggyAuth!.userId, parsed.data.order_id, parsed.data.reason));
    } catch (err) {
      next(err);
    }
  });

  // ---- Genie Web Agent (SSE Streaming, calls real /mcp endpoint) ----
  router.get('/api/agent/session', requireAuth, (req, res) => {
    const requestedSessionId = req.query.sessionId ? String(req.query.sessionId) : undefined;
    const session = getOrCreateSession(req.twiggyAuth!.userId, requestedSessionId);
    const messages = getSessionMessages(req.twiggyAuth!.userId, session.id);
    res.json({ sessionId: session.id, messages });
  });

  router.post('/api/agent/chat', requireAuth, async (req, res, next) => {
    const parsed = AgentChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      next(new AppError(400, 'VALIDATION_ERROR', 'Please enter a valid message.'));
      return;
    }

    // Set SSE streaming headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (event: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      const localMcpUrl =
        process.env.MCP_SERVER_URL || `http://127.0.0.1:${req.socket.localPort || config.port}/mcp`;

      await runGenieTurn({
        userId: req.twiggyAuth!.userId,
        profile: getUserProfile(req.twiggyAuth!.userId),
        rawBearerToken: req.rawBearerToken!,
        message: parsed.data.message,
        sessionId: parsed.data.sessionId,
        confirmAction: parsed.data.confirmAction,
        mcpServerUrl: localMcpUrl,
        onEvent: (ev) => writeEvent(ev),
      });
    } catch (err) {
      const msg = err instanceof AppError ? err.message : 'Agent encountered an error.';
      writeEvent({ type: 'error', message: msg });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}
