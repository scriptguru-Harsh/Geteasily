import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { AuthUser, ProductionStatus } from '../src/types/marketplace.ts';
import { getAuthenticatedUser, verifyMcpBearerAuth } from './auth.ts';
import {
  addInventoryForShop,
  adjustProductStockForShop,
  adjustRawMaterialForShop,
  authenticateUser,
  createProductForShop,
  deleteProductForShop,
  fetchOrdersForShop,
  getCurrentRevision,
  getScopedMarketplaceState,
  placeOrdersForCheckout,
  registerCustomerAccount,
  ServiceError,
  toggleProductAvailabilityForShop,
  updateOrderStatusForShop,
  updateProductForShop,
  updateProductionTaskStatusForShop,
  updateShopSettingsForShop,
} from './marketplaceService.ts';
import { createBakeryMcpServer } from './mcpServer.ts';

function sendError(res: Response, err: unknown) {
  if (err instanceof ServiceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  console.error('[API] Unexpected error:', err);
  res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
}

function requireAdmin(req: Request, res: Response): (AuthUser & { shopId: string }) | null {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  if (user.role !== 'admin' || !user.shopId) {
    res.status(403).json({ error: 'Shop administrator access is required.' });
    return null;
  }
  return user as AuthUser & { shopId: string };
}

function requireCustomer(req: Request, res: Response): AuthUser | null {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return null;
  }
  if (user.role !== 'customer') {
    res.status(403).json({ error: 'Customer account access is required.' });
    return null;
  }
  return user;
}

export function createApiApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Preserve body if a serverless adapter (e.g. Vercel) already parsed and ended the stream
  app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
    const tagged = req as Request & { _body?: boolean };
    if (req.body !== undefined && req.readableEnded && !tagged._body) {
      tagged._body = true;
    }
    next();
  });

  const authJson = express.json({ limit: '64kb' });
  const mcpJson = express.json({ limit: '256kb' });
  // Supports compressed image data URLs uploaded from the existing Admin Product/Shop editor
  const marketJson = express.json({ limit: '5mb' });

  // Strict optional CORS header for /api/mcp only when an explicit origin allowlist is set
  app.use('/api/mcp', (req: Request, res: Response, next: NextFunction) => {
    const allowedOrigin = process.env.MCP_ALLOWED_ORIGIN?.trim();
    const requestOrigin = req.headers.origin;
    if (allowedOrigin && requestOrigin && requestOrigin === allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Accept, Authorization, Mcp-Protocol-Version'
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // -------------------------------------------------------------------------
  // MCP Streamable HTTP endpoint (stateless — Vercel & Express compatible)
  // -------------------------------------------------------------------------
  app.post('/api/mcp', mcpJson, async (req: Request, res: Response) => {
    const auth = verifyMcpBearerAuth(req);
    if (!auth.ok) {
      res.status(auth.status).json({
        jsonrpc: '2.0',
        error: {
          code: auth.status === 401 ? -32001 : -32000,
          message: auth.error,
        },
        id: null,
      });
      return;
    }

    const mcpServer = createBakeryMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[MCP] Transport handling error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal MCP server error.',
          },
          id: null,
        });
      }
    }
  });

  app.get('/api/mcp', (req: Request, res: Response) => {
    const auth = verifyMcpBearerAuth(req);
    if (!auth.ok) {
      res.status(auth.status).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: auth.error },
        id: null,
      });
      return;
    }
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed. Use POST for stateless Streamable HTTP MCP requests.',
      },
      id: null,
    });
  });

  app.delete('/api/mcp', (req: Request, res: Response) => {
    const auth = verifyMcpBearerAuth(req);
    if (!auth.ok) {
      res.status(auth.status).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: auth.error },
        id: null,
      });
      return;
    }
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed in stateless Streamable HTTP mode.',
      },
      id: null,
    });
  });

  // -------------------------------------------------------------------------
  // Auth routes (server-side password verification + signed Bearer token)
  // -------------------------------------------------------------------------
  app.post('/api/auth/login', authJson, async (req: Request, res: Response) => {
    try {
      const role = req.body?.role === 'admin' ? 'admin' : 'customer';
      const email = typeof req.body?.email === 'string' ? req.body.email : '';
      const password =
        typeof req.body?.password === 'string' ? req.body.password : '';
      const result = await authenticateUser(role, email, password);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/auth/signup', authJson, async (req: Request, res: Response) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name : '';
      const email = typeof req.body?.email === 'string' ? req.body.email : '';
      const password =
        typeof req.body?.password === 'string' ? req.body.password : '';
      const result = await registerCustomerAccount(name, email, password);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // -------------------------------------------------------------------------
  // Shared Marketplace API routes (reused by React storefront & seller admin)
  // -------------------------------------------------------------------------
  app.get('/api/marketplace/revision', async (_req: Request, res: Response) => {
    try {
      const revision = await getCurrentRevision();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ revision });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/marketplace/state', async (req: Request, res: Response) => {
    try {
      const user = getAuthenticatedUser(req);
      const snapshot = await getScopedMarketplaceState(user);
      res.setHeader('Cache-Control', 'no-store');
      res.json(snapshot);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/marketplace/orders', async (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const limitRaw =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const orders = await fetchOrdersForShop(admin.shopId, {
        orderStatus:
          typeof req.query.order_status === 'string'
            ? req.query.order_status
            : undefined,
        startDate:
          typeof req.query.start_date === 'string'
            ? req.query.start_date
            : undefined,
        endDate:
          typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
        limit: limitRaw,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ orders });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/marketplace/orders', marketJson, async (req: Request, res: Response) => {
    const customer = requireCustomer(req, res);
    if (!customer) return;
    try {
      const result = await placeOrdersForCheckout(
        customer,
        req.body?.details,
        req.body?.items
      );
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/marketplace/products', marketJson, async (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const body = req.body ?? {};
      const result = await createProductForShop(admin.shopId, {
        name: body.name,
        category: body.category,
        productType: body.productType,
        price: Number(body.price),
        unitLabel: body.unitLabel,
        shortDescription: body.shortDescription,
        fullDescription: body.fullDescription,
        description: body.description,
        imageUrl: body.imageUrl,
        visualMotif: body.visualMotif,
        popular: body.popular,
        isAvailable: body.isAvailable,
        stockCount: body.stockCount !== undefined ? Number(body.stockCount) : undefined,
        lowStockThreshold:
          body.lowStockThreshold !== undefined
            ? Number(body.lowStockThreshold)
            : undefined,
        batchBakedAt: body.batchBakedAt,
        leadTimeHours:
          body.leadTimeHours !== undefined ? Number(body.leadTimeHours) : undefined,
        preparationTime: body.preparationTime,
        customizablePrompt: body.customizablePrompt,
        recipe: Array.isArray(body.recipe) ? body.recipe : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/marketplace/products/:id', marketJson, async (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const result = await updateProductForShop(
        admin.shopId,
        String(req.params.id),
        req.body ?? {}
      );
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/marketplace/products/:id', async (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const result = await deleteProductForShop(admin.shopId, String(req.params.id));
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(
    '/api/marketplace/products/:id/toggle-availability',
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const result = await toggleProductAvailabilityForShop(
          admin.shopId,
          String(req.params.id)
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.post(
    '/api/marketplace/products/:id/stock',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const delta = Number(req.body?.delta);
        const result = await adjustProductStockForShop(
          admin.shopId,
          String(req.params.id),
          delta
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.post(
    '/api/marketplace/raw-materials/:id/adjust',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const delta = Number(req.body?.delta);
        const result = await adjustRawMaterialForShop(
          admin.shopId,
          String(req.params.id),
          delta
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.post(
    '/api/marketplace/inventory/add',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const body = req.body ?? {};
        const result = await addInventoryForShop(admin.shopId, {
          itemName: body.item_name ?? body.itemName,
          itemType: body.item_type ?? body.itemType,
          category: body.category,
          unit: body.unit,
          quantity: Number(body.quantity),
          minimumStock:
            body.minimum_stock !== undefined
              ? Number(body.minimum_stock)
              : body.minimumStock !== undefined
                ? Number(body.minimumStock)
                : undefined,
        });
        res.status(result.action === 'created' ? 201 : 200).json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.patch(
    '/api/marketplace/orders/:id/status',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const status = typeof req.body?.status === 'string' ? req.body.status : '';
        const result = await updateOrderStatusForShop(
          admin.shopId,
          String(req.params.id),
          status
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.patch(
    '/api/marketplace/production-tasks/:id/status',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      try {
        const status = req.body?.status as ProductionStatus;
        const result = await updateProductionTaskStatusForShop(
          admin.shopId,
          String(req.params.id),
          status
        );
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.patch(
    '/api/marketplace/shops/:id',
    marketJson,
    async (req: Request, res: Response) => {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      if (String(req.params.id) !== admin.shopId) {
        res.status(403).json({ error: 'You can only update your own shop settings.' });
        return;
      }
      try {
        const result = await updateShopSettingsForShop(admin.shopId, req.body ?? {});
        res.json(result);
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  // Return JSON for malformed payloads and unknown /api routes
  app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
