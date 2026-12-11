import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  addInventoryForShop,
  createProductForShop,
  fetchOrdersForShop,
  resolveDailyCrumbShop,
  ServiceError,
} from './marketplaceService.ts';

function jsonResult(payload: unknown, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function handleToolError(err: unknown) {
  if (err instanceof ServiceError) {
    return jsonResult(
      {
        ok: false,
        error: err.message,
        code: err.code,
      },
      true
    );
  }
  console.error('[MCP] Tool execution error:', err);
  return jsonResult(
    {
      ok: false,
      error: 'An unexpected internal error occurred while executing the tool.',
      code: 'INTERNAL_ERROR',
    },
    true
  );
}

const IngredientInputSchema = z
  .object({
    material_id: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Existing raw material ID from The Daily Crumb Bakery inventory (e.g. "mat-flour"). Optional if name is supplied.'
      ),
    name: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Name of an existing raw material in The Daily Crumb Bakery inventory (e.g. "Stone-Ground Heritage Bread Flour" or "flour").'
      ),
    quantity: z
      .number()
      .positive()
      .describe('Quantity of this ingredient required per single unit of the product.'),
    unit: z
      .string()
      .min(1)
      .optional()
      .describe('Unit of measure (must match or convert cleanly to the inventory record unit, e.g. kg, g, doz, pods).'),
  })
  .strict();

const CreateProductSchema = z
  .object({
    name: z.string().min(1).max(160).describe('Product display name.'),
    description: z.string().min(1).max(1500).describe('Product description shown on the storefront and catalogue.'),
    category: z
      .string()
      .min(1)
      .describe('Product category (e.g. "Bakery" or "Desserts").'),
    price: z.number().positive().describe('Unit selling price in USD.'),
    product_type: z
      .enum(['READY_MADE', 'MADE_TO_ORDER'])
      .describe('Either READY_MADE (shelf stock) or MADE_TO_ORDER (prepared per customer order).'),
    preparation_time: z
      .union([z.number().nonnegative(), z.string().min(1)])
      .describe('Preparation lead time in hours (e.g. 24) or readable text (e.g. "24 hours", "2 days").'),
    ingredients: z
      .array(IngredientInputSchema)
      .optional()
      .describe(
        'Optional recipe ingredients referencing existing inventory records for The Daily Crumb Bakery.'
      ),
  })
  .strict();

const AddInventorySchema = z
  .object({
    item_name: z
      .string()
      .min(1)
      .max(160)
      .describe('Name of the raw material or ready-made finished good.'),
    item_type: z
      .enum(['RAW_MATERIAL', 'FINISHED_GOOD'])
      .describe(
        'Existing Marketlane inventory type: RAW_MATERIAL (ingredients) or FINISHED_GOOD (Ready-Made counter stock).'
      ),
    category: z
      .string()
      .min(1)
      .max(100)
      .describe('Inventory category (e.g. "Grains & Flours", "Dairy & Fats", "Spices & Aromatics", "Bakery").'),
    unit: z
      .string()
      .min(1)
      .max(40)
      .describe('Unit of measure (e.g. "kg", "g", "doz", "pods", "L", "units").'),
    quantity: z
      .number()
      .positive()
      .describe('Positive quantity to add to stock. Negative values are rejected.'),
    minimum_stock: z
      .number()
      .nonnegative()
      .optional()
      .describe('Optional minimum stock / par level threshold (used when creating a new inventory record).'),
  })
  .strict();

const FetchOrdersSchema = z
  .object({
    order_status: z
      .string()
      .min(1)
      .optional()
      .describe('Optional filter by status: Pending, In Production, Ready for Pickup, or Picked Up.'),
    start_date: z
      .string()
      .min(1)
      .optional()
      .describe('Optional inclusive start date filter (YYYY-MM-DD).'),
    end_date: z
      .string()
      .min(1)
      .optional()
      .describe('Optional inclusive end date filter (YYYY-MM-DD).'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('Maximum number of orders to return (1–100, default 50).'),
  })
  .strict();

export function createBakeryMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: 'marketlane-daily-crumb-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Tool 1: create_product
  server.registerTool(
    'create_product',
    {
      title: 'Create Bakery Product',
      description:
        'Create a new READY_MADE or MADE_TO_ORDER product in The Daily Crumb Bakery catalogue. Checks for duplicates and validates any linked ingredients against existing bakery raw-material inventory.',
      inputSchema: CreateProductSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const shop = await resolveDailyCrumbShop();
        const result = await createProductForShop(shop.id, {
          name: args.name,
          description: args.description,
          category: args.category,
          price: args.price,
          productType: args.product_type,
          preparationTime: args.preparation_time,
          ingredients: args.ingredients?.map((ing) => ({
            materialId: ing.material_id,
            name: ing.name,
            quantityPerUnit: ing.quantity,
            unit: ing.unit,
          })),
        });

        return jsonResult({
          ok: true,
          shop: { id: shop.id, name: shop.name },
          message: `Created "${result.product.name}" in ${shop.name}'s catalogue.`,
          product: result.product,
          ...(result.stockCappedFrom !== undefined
            ? {
                note: `Initial stock capped from ${result.stockCappedFrom} to ${result.product.stockCount} due to raw material availability.`,
              }
            : {}),
        });
      } catch (err) {
        return handleToolError(err);
      }
    }
  );

  // Tool 2: add_inventory
  server.registerTool(
    'add_inventory',
    {
      title: 'Add Bakery Inventory',
      description:
        'Increase stock for an existing RAW_MATERIAL or FINISHED_GOOD in The Daily Crumb Bakery when name, type, and unit match, or create a new raw material record when no match exists. Rejects negative quantities and avoids duplicate records.',
      inputSchema: AddInventorySchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const shop = await resolveDailyCrumbShop();
        const result = await addInventoryForShop(shop.id, {
          itemName: args.item_name,
          itemType: args.item_type,
          category: args.category,
          unit: args.unit,
          quantity: args.quantity,
          minimumStock: args.minimum_stock,
        });

        return jsonResult({
          ok: true,
          shop: { id: shop.id, name: shop.name },
          action: result.action,
          item_type: result.itemType,
          previous_quantity: result.previousQuantity,
          added_quantity: result.addedQuantity,
          new_quantity: result.newQuantity,
          unit: result.unit,
          ...(result.deductedRawMaterials !== undefined
            ? { deducted_raw_materials: result.deductedRawMaterials }
            : {}),
          item: result.record,
        });
      } catch (err) {
        return handleToolError(err);
      }
    }
  );

  // Tool 3: fetch_orders (READ-ONLY)
  server.registerTool(
    'fetch_orders',
    {
      title: 'Fetch Bakery Orders',
      description:
        'Read-only lookup of existing orders belonging to The Daily Crumb Bakery with optional filters for order_status, start_date, end_date, and limit.',
      inputSchema: FetchOrdersSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const shop = await resolveDailyCrumbShop();
        const orders = await fetchOrdersForShop(shop.id, {
          orderStatus: args.order_status,
          startDate: args.start_date,
          endDate: args.end_date,
          limit: args.limit,
        });

        return jsonResult({
          ok: true,
          shop: { id: shop.id, name: shop.name },
          count: orders.length,
          filters: {
            order_status: args.order_status ?? null,
            start_date: args.start_date ?? null,
            end_date: args.end_date ?? null,
            limit: args.limit ?? 50,
          },
          orders,
        });
      } catch (err) {
        return handleToolError(err);
      }
    }
  );

  return server;
}
