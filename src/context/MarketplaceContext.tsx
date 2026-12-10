import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  INITIAL_ORDERS,
  INITIAL_PRODUCTION_TASKS,
  INITIAL_PRODUCTS,
  INITIAL_RAW_MATERIALS,
  INITIAL_SHOPS,
} from '../data/seedData';
import {
  AuthUser,
  CartItem,
  MarketplaceCategory,
  Order,
  OrderStatus,
  Product,
  ProductionStatus,
  ProductionTask,
  ProductType,
  RawMaterial,
  RecipeIngredient,
  Shop,
  UserRole,
  VisualMotif,
} from '../types/marketplace';

const STORAGE_KEYS = {
  shops: 'geteasily_v1_shops',
  products: 'geteasily_v1_products',
  rawMaterials: 'geteasily_v1_raw_materials',
  orders: 'geteasily_v1_orders',
  productionTasks: 'geteasily_v1_production_tasks',
} as const;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export interface CheckoutDraft {
  customerPhone: string;
  pickupDate: string;
  pickupSlot: string;
  notes: string;
}

interface NewOrderCheckoutDetails {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  pickupDate: string;
  pickupSlot: string;
  notes?: string;
}

export interface NewProductPayload {
  name: string;
  category?: Exclude<MarketplaceCategory, 'All'>;
  productType: ProductType;
  price: number;
  unitLabel: string;
  shortDescription: string;
  fullDescription: string;
  imageUrl?: string;
  visualMotif?: VisualMotif;
  popular?: boolean;
  isAvailable?: boolean;
  stockCount?: number;
  lowStockThreshold?: number;
  batchBakedAt?: string;
  leadTimeHours?: number;
  customizablePrompt?: string;
  recipe?: RecipeIngredient[];
}

interface AuthResult {
  ok: boolean;
  error?: string;
}

interface StoredCustomerAccount {
  password: string;
  user: AuthUser;
}

const INITIAL_CUSTOMERS: StoredCustomerAccount[] = [
  {
    password: 'demo123',
    user: {
      id: 'user-cust-1',
      name: 'Clara Vance',
      email: 'customer@geteasily.demo',
      role: 'customer',
    },
  },
];

const DEMO_ADMINS: { password: string; shopName: string; user: AuthUser }[] = [
  {
    password: 'demo123',
    shopName: 'The Daily Crumb Bakery',
    user: {
      id: 'user-admin-dc',
      name: 'Hannah Reid',
      email: 'admin@dailycrumb.demo',
      role: 'admin',
      shopId: 'daily-crumb',
    },
  },
  {
    password: 'demo123',
    shopName: 'Bean Theory Coffee',
    user: {
      id: 'user-admin-bt',
      name: 'Liam Patel',
      email: 'admin@beantheory.demo',
      role: 'admin',
      shopId: 'bean-theory',
    },
  },
];

export const PRIMARY_SELLER_SHOP_ID = 'daily-crumb';

export interface ProducibleCapacity {
  hasRecipe: boolean;
  maxUnits: number;
  limitingMaterial: RawMaterial | null;
}

export function calculateProducibleCapacity(
  product: Pick<Product, 'recipe'>,
  rawMaterials: RawMaterial[]
): ProducibleCapacity {
  const recipe = product.recipe;
  if (!recipe || recipe.length === 0) {
    return { hasRecipe: false, maxUnits: Infinity, limitingMaterial: null };
  }

  let minUnits = Infinity;
  let limitingMaterial: RawMaterial | null = null;

  for (const ing of recipe) {
    if (ing.quantityPerUnit <= 0) continue;
    const mat = rawMaterials.find((m) => m.id === ing.materialId);
    const available = mat ? mat.quantity : 0;
    const possible = Math.floor((available + 1e-9) / ing.quantityPerUnit);
    if (possible < minUnits) {
      minUnits = possible;
      limitingMaterial = mat || null;
    }
  }

  return {
    hasRecipe: true,
    maxUnits: minUnits === Infinity ? 0 : minUnits,
    limitingMaterial,
  };
}

function isAdminPath(path: string) {
  return path === '/admin' || path.startsWith('/admin/');
}

function isPublicMarketplacePath(path: string) {
  return (
    path === '/marketplace' ||
    path === '/shops' ||
    path.startsWith('/shops/') ||
    path.startsWith('/product/') ||
    path === '/cart' ||
    path === '/checkout'
  );
}

function isProtectedCustomerPath(path: string) {
  return path === '/my-orders';
}

function enforceRouteGuard(path: string, user: AuthUser | null): string {
  const clean = path === '/' || !path ? '/marketplace' : path;

  if (!user) {
    if (clean === '/login' || isPublicMarketplacePath(clean)) {
      return clean;
    }
    if (isProtectedCustomerPath(clean) || isAdminPath(clean)) {
      return '/login';
    }
    return '/marketplace';
  }

  if (user.role === 'customer') {
    if (
      clean === '/login' ||
      isAdminPath(clean) ||
      (!isPublicMarketplacePath(clean) && !isProtectedCustomerPath(clean))
    ) {
      return '/marketplace';
    }
    return clean;
  }

  if (user.role === 'admin') {
    if (clean === '/login' || !isAdminPath(clean)) {
      return '/admin';
    }
    return clean;
  }

  return '/marketplace';
}

interface MarketplaceContextValue {
  // Authentication
  currentUser: AuthUser | null;
  login: (
    role: UserRole,
    email: string,
    password: string,
    options?: { stayOnCurrentPage?: boolean }
  ) => AuthResult;
  signupCustomer: (
    name: string,
    email: string,
    password: string,
    options?: { stayOnCurrentPage?: boolean }
  ) => AuthResult;
  logout: () => void;
  postLoginRedirect: string | null;
  requestLoginForCheckout: (draft?: CheckoutDraft) => void;
  checkoutDraft: CheckoutDraft;
  setCheckoutDraft: React.Dispatch<React.SetStateAction<CheckoutDraft>>;

  // Routing
  currentPath: string;
  navigate: (path: string) => void;

  // Marketplace Search & Filter
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  selectedCategory: MarketplaceCategory;
  setSelectedCategory: (cat: MarketplaceCategory) => void;

  // Shared Domain Data
  shops: Shop[];
  products: Product[];
  rawMaterials: RawMaterial[];
  orders: Order[];
  productionTasks: ProductionTask[];

  // Cart & Direct Checkout
  cart: CartItem[];
  cartCount: number;
  cartSubtotal: number;
  directCheckoutItem: CartItem | null;
  startDirectCheckout: (
    productId: string,
    quantity?: number,
    customNote?: string
  ) => void;
  clearDirectCheckout: () => void;
  addToCart: (productId: string, quantity?: number, customNote?: string) => void;
  updateCartQuantity: (cartItemId: string, delta: number) => void;
  removeFromCart: (cartItemId: string) => void;
  placeCartOrder: (
    details: NewOrderCheckoutDetails,
    overrideItems?: CartItem[]
  ) => Order[];

  // Toast feedback
  toastMessage: string | null;
  showToast: (msg: string) => void;

  // Seller Admin Actions
  primaryShopId: string;
  updateOrderStatus: (orderId: string, status: OrderStatus) => void;
  adjustProductStock: (productId: string, delta: number) => void;
  toggleProductAvailability: (productId: string) => void;
  addBakeryProduct: (payload: NewProductPayload) => void;
  updateProduct: (productId: string, patch: Partial<Product>) => void;
  deleteProduct: (productId: string) => void;
  updateProductRecipe: (productId: string, recipe: RecipeIngredient[]) => void;
  adjustRawMaterial: (materialId: string, delta: number) => void;
  updateProductionTaskStatus: (taskId: string, status: ProductionStatus) => void;
  updateShopSettings: (shopId: string, patch: Partial<Shop>) => void;
}

const MarketplaceContext = createContext<MarketplaceContextValue | undefined>(
  undefined
);

export function MarketplaceProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [registeredCustomers, setRegisteredCustomers] =
    useState<StoredCustomerAccount[]>(INITIAL_CUSTOMERS);
  const [currentPath, setCurrentPath] = useState<string>(() => {
    const initial = window.location.pathname;
    return enforceRouteGuard(initial, null);
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] =
    useState<MarketplaceCategory>('All');

  const [shops, setShops] = useState<Shop[]>(() =>
    readStorage(STORAGE_KEYS.shops, INITIAL_SHOPS)
  );
  const [products, setProducts] = useState<Product[]>(() =>
    readStorage(STORAGE_KEYS.products, INITIAL_PRODUCTS)
  );
  const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>(() =>
    readStorage(STORAGE_KEYS.rawMaterials, INITIAL_RAW_MATERIALS)
  );
  const [orders, setOrders] = useState<Order[]>(() =>
    readStorage(STORAGE_KEYS.orders, INITIAL_ORDERS)
  );
  const [productionTasks, setProductionTasks] = useState<ProductionTask[]>(() =>
    readStorage(STORAGE_KEYS.productionTasks, INITIAL_PRODUCTION_TASKS)
  );

  useEffect(() => {
    writeStorage(STORAGE_KEYS.shops, shops);
  }, [shops]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.products, products);
  }, [products]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.rawMaterials, rawMaterials);
  }, [rawMaterials]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.orders, orders);
  }, [orders]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.productionTasks, productionTasks);
  }, [productionTasks]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === STORAGE_KEYS.shops) {
          setShops(JSON.parse(e.newValue) as Shop[]);
        } else if (e.key === STORAGE_KEYS.products) {
          setProducts(JSON.parse(e.newValue) as Product[]);
        } else if (e.key === STORAGE_KEYS.rawMaterials) {
          setRawMaterials(JSON.parse(e.newValue) as RawMaterial[]);
        } else if (e.key === STORAGE_KEYS.orders) {
          setOrders(JSON.parse(e.newValue) as Order[]);
        } else if (e.key === STORAGE_KEYS.productionTasks) {
          setProductionTasks(JSON.parse(e.newValue) as ProductionTask[]);
        }
      } catch {
        // Ignore malformed external storage payloads
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const [cart, setCart] = useState<CartItem[]>([
    {
      id: 'cart-seed-1',
      productId: 'prod-bt-yirgacheffe',
      shopId: 'bean-theory',
      quantity: 1,
    },
  ]);
  const [directCheckoutItem, setDirectCheckoutItem] = useState<CartItem | null>(
    null
  );
  const [postLoginRedirect, setPostLoginRedirect] = useState<string | null>(
    null
  );
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft>({
    customerPhone: '',
    pickupDate: 'Dec 10, 2026',
    pickupSlot: '10:00 – 11:00',
    notes: '',
  });

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const navigate = useCallback(
    (path: string) => {
      if (path !== '/login' && path !== '/checkout') {
        setPostLoginRedirect(null);
      }

      const guarded = enforceRouteGuard(path, currentUser);
      if (!currentUser && isProtectedCustomerPath(path)) {
        showToast('Please log in or sign up to continue.');
      } else if (!currentUser && isAdminPath(path)) {
        showToast('Please sign in with your Shop Admin account.');
      } else if (currentUser?.role === 'customer' && isAdminPath(path)) {
        showToast('Seller administration pages require a Shop Admin account.');
      } else if (
        currentUser?.role === 'admin' &&
        (isPublicMarketplacePath(path) || isProtectedCustomerPath(path))
      ) {
        showToast('Shop Admin accounts only access seller workspace pages.');
      }

      if (window.location.pathname !== guarded) {
        window.history.pushState({}, '', guarded);
      }
      setCurrentPath(guarded);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [currentUser, showToast]
  );

  const requestLoginForCheckout = useCallback(
    (draft?: CheckoutDraft) => {
      if (draft) {
        setCheckoutDraft(draft);
      }
      setPostLoginRedirect('/checkout');
      showToast('Please sign in or create an account to place your order.');
      if (window.location.pathname !== '/login') {
        window.history.pushState({}, '', '/login');
      }
      setCurrentPath('/login');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [showToast]
  );

  // Sync URL on mount and browser back/forward
  useEffect(() => {
    const guarded = enforceRouteGuard(window.location.pathname, currentUser);
    if (window.location.pathname !== guarded) {
      window.history.replaceState({}, '', guarded);
    }
    setCurrentPath(guarded);

    const onPopState = () => {
      const next = enforceRouteGuard(window.location.pathname, currentUser);
      if (window.location.pathname !== next) {
        window.history.replaceState({}, '', next);
      }
      setCurrentPath(next);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [currentUser]);

  const login = (
    role: UserRole,
    email: string,
    password: string,
    options?: { stayOnCurrentPage?: boolean }
  ): AuthResult => {
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      return {
        ok: false,
        error: 'Please enter both your email address and password.',
      };
    }

    if (role === 'admin') {
      const isCustomerEmail =
        cleanEmail === 'customer@marketlane.demo' ||
        registeredCustomers.some(
          (c) => c.user.email.toLowerCase() === cleanEmail
        );

      if (isCustomerEmail) {
        return {
          ok: false,
          error:
            'This email belongs to a customer account. Use the customer login form instead.',
        };
      }

      const matchedAdmin = DEMO_ADMINS.find(
        (a) => a.user.email.toLowerCase() === cleanEmail
      );

      if (!matchedAdmin) {
        return {
          ok: false,
          error: `No shop owner account found for "${email.trim()}".`,
        };
      }

      if (password !== matchedAdmin.password) {
        return {
          ok: false,
          error: 'Incorrect password. Please check your credentials and try again.',
        };
      }

      setPostLoginRedirect(null);
      setCurrentUser(matchedAdmin.user);
      window.history.pushState({}, '', '/admin');
      setCurrentPath('/admin');
      showToast(`Signed in as ${matchedAdmin.user.name} (${matchedAdmin.shopName})`);
      return { ok: true };
    }

    // Customer login
    if (DEMO_ADMINS.some((a) => a.user.email.toLowerCase() === cleanEmail)) {
      return {
        ok: false,
        error:
          'This email belongs to a shop owner account. Click "Sign in as Shop Owner" below.',
      };
    }

    const matchedAccount =
      cleanEmail === 'customer@marketlane.demo'
        ? registeredCustomers[0]
        : registeredCustomers.find(
            (c) => c.user.email.toLowerCase() === cleanEmail
          );

    if (!matchedAccount) {
      return {
        ok: false,
        error: `No account found for "${email.trim()}". Please check your email or sign up for a new account.`,
      };
    }

    if (password !== matchedAccount.password) {
      return {
        ok: false,
        error: 'Incorrect password. Please check your credentials and try again.',
      };
    }

    setPostLoginRedirect(null);
    setCurrentUser(matchedAccount.user);
    if (!options?.stayOnCurrentPage) {
      const destination = postLoginRedirect || '/marketplace';
      window.history.pushState({}, '', destination);
      setCurrentPath(destination);
    }
    showToast(`Signed in as ${matchedAccount.user.name}`);
    return { ok: true };
  };

  const signupCustomer = (
    name: string,
    email: string,
    password: string,
    options?: { stayOnCurrentPage?: boolean }
  ): AuthResult => {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName || !cleanEmail || !password) {
      return {
        ok: false,
        error: 'Please fill in your full name, email address, and password.',
      };
    }

    if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      return {
        ok: false,
        error: 'Please enter a valid email address.',
      };
    }

    if (password.length < 4) {
      return {
        ok: false,
        error: 'Password must be at least 4 characters long.',
      };
    }

    if (DEMO_ADMINS.some((a) => a.user.email.toLowerCase() === cleanEmail)) {
      return {
        ok: false,
        error: 'That email is reserved for a shop owner account.',
      };
    }

    const exists = registeredCustomers.some(
      (c) => c.user.email.toLowerCase() === cleanEmail
    );
    if (exists) {
      return {
        ok: false,
        error: 'An account with this email already exists. Please sign in instead.',
      };
    }

    const newUser: AuthUser = {
      id: `user-cust-${Date.now()}`,
      name: cleanName,
      email: email.trim(),
      role: 'customer',
    };

    setPostLoginRedirect(null);
    setRegisteredCustomers((prev) => [...prev, { password, user: newUser }]);
    setCurrentUser(newUser);
    if (!options?.stayOnCurrentPage) {
      const destination = postLoginRedirect || '/marketplace';
      window.history.pushState({}, '', destination);
      setCurrentPath(destination);
    }
    showToast(`Welcome to Geteasily, ${newUser.name}`);
    return { ok: true };
  };

  const logout = () => {
    setPostLoginRedirect(null);
    setCurrentUser(null);
    window.history.pushState({}, '', '/marketplace');
    setCurrentPath('/marketplace');
    showToast('Signed out of Geteasily');
  };

  const cartCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const cartSubtotal = useMemo(
    () =>
      cart.reduce((sum, item) => {
        const prod = products.find((p) => p.id === item.productId);
        return sum + (prod ? prod.price * item.quantity : 0);
      }, 0),
    [cart, products]
  );

  const addToCart = (
    productId: string,
    quantity = 1,
    customNote?: string
  ) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod || !prod.isAvailable) return;

    setCart((prev) => {
      const existing = prev.find(
        (c) =>
          c.productId === productId &&
          (c.customNote || '') === (customNote || '')
      );
      if (existing) {
        return prev.map((c) =>
          c.id === existing.id ? { ...c, quantity: c.quantity + quantity } : c
        );
      }
      return [
        ...prev,
        {
          id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId,
          shopId: prod.shopId,
          quantity,
          customNote: customNote?.trim() || undefined,
        },
      ];
    });

    showToast(`Added ${prod.name} to cart`);
  };

  const updateCartQuantity = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.id === cartItemId
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const removeFromCart = (cartItemId: string) => {
    setCart((prev) => prev.filter((item) => item.id !== cartItemId));
  };

  const startDirectCheckout = (
    productId: string,
    quantity = 1,
    customNote?: string
  ) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod || !prod.isAvailable) return;

    setDirectCheckoutItem({
      id: `direct-${Date.now()}`,
      productId,
      shopId: prod.shopId,
      quantity,
      customNote: customNote?.trim() || undefined,
    });
    navigate('/checkout');
  };

  const clearDirectCheckout = () => {
    setDirectCheckoutItem(null);
  };

  const placeCartOrder = (
    details: NewOrderCheckoutDetails,
    overrideItems?: CartItem[]
  ): Order[] => {
    const isDirect = Boolean(overrideItems && overrideItems.length > 0);
    const itemsToCheckout = isDirect ? overrideItems! : cart;
    if (itemsToCheckout.length === 0) return [];

    const byShop = new Map<string, CartItem[]>();
    itemsToCheckout.forEach((item) => {
      const list = byShop.get(item.shopId) || [];
      list.push(item);
      byShop.set(item.shopId, list);
    });

    const createdOrders: Order[] = [];
    const newTasks: ProductionTask[] = [];
    const stockDeductions = new Map<string, number>();

    let nextOrderSeq = 1049 + orders.length;

    byShop.forEach((items, shopId) => {
      const shop = shops.find((s) => s.id === shopId);
      if (!shop) return;

      const orderItems = items.map((ci) => {
        const prod = products.find((p) => p.id === ci.productId)!;
        if (prod.productType === 'Ready-Made') {
          stockDeductions.set(
            prod.id,
            (stockDeductions.get(prod.id) || 0) + ci.quantity
          );
        } else {
          const codePrefix = shopId === 'daily-crumb' ? 'BAKE' : 'PREP';
          newTasks.push({
            id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            taskCode: `${codePrefix}-${206 + productionTasks.length + newTasks.length}`,
            shopId,
            productId: prod.id,
            productName: prod.name,
            productType: 'Made-to-Order',
            quantity: ci.quantity,
            orderNumber: `ML-${nextOrderSeq}`,
            scheduledWindow: `${details.pickupDate} · ${details.pickupSlot}`,
            status: 'Queued',
            bakerNotes: ci.customNote || 'Standard recipe preparation.',
            recipeBreakdown: prod.recipe || [],
          });
        }

        return {
          productId: prod.id,
          productName: prod.name,
          productType: prod.productType,
          quantity: ci.quantity,
          unitPrice: prod.price,
          customNote: ci.customNote,
        };
      });

      const totalAmount = orderItems.reduce(
        (sum, oi) => sum + oi.unitPrice * oi.quantity,
        0
      );

      const newOrder: Order = {
        id: `ord-${Date.now()}-${shopId}`,
        orderNumber: `ML-${nextOrderSeq}`,
        shopId,
        shopName: shop.name,
        customerName: details.customerName,
        customerEmail: details.customerEmail,
        customerPhone: details.customerPhone,
        items: orderItems,
        totalAmount,
        status: 'Pending',
        pickupDate: details.pickupDate,
        pickupSlot: details.pickupSlot,
        createdAt: 'Just now',
        notes: details.notes,
      };

      createdOrders.push(newOrder);
      nextOrderSeq += 1;
    });

    if (stockDeductions.size > 0) {
      setProducts((prev) =>
        prev.map((prod) => {
          const dec = stockDeductions.get(prod.id);
          if (!dec || prod.stockCount === undefined) return prod;
          return {
            ...prod,
            stockCount: Math.max(0, prod.stockCount - dec),
          };
        })
      );
    }

    if (newTasks.length > 0) {
      setProductionTasks((prev) => [...newTasks, ...prev]);
    }

    setOrders((prev) => [...createdOrders, ...prev]);
    if (isDirect) {
      setDirectCheckoutItem(null);
    } else {
      setCart([]);
    }
    showToast(
      `Confirmed ${createdOrders.length} pickup ${
        createdOrders.length === 1 ? 'order' : 'orders'
      }`
    );

    return createdOrders;
  };

  const updateOrderStatus = (orderId: string, status: OrderStatus) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status } : o))
    );
    showToast(`Order updated to ${status}`);
  };

  const adjustProductStock = (productId: string, delta: number) => {
    const target = products.find((p) => p.id === productId);
    if (!target || target.stockCount === undefined) return;

    if (delta > 0 && target.recipe && target.recipe.length > 0) {
      const cap = calculateProducibleCapacity(target, rawMaterials);
      if (delta > cap.maxUnits) {
        const matName = cap.limitingMaterial?.name || 'raw materials';
        showToast(
          `Cannot produce ${delta}× ${target.name} — insufficient ${matName} (max ${cap.maxUnits})`
        );
        return;
      }

      const deductions = new Map<string, number>();
      target.recipe.forEach((ing) => {
        deductions.set(
          ing.materialId,
          (deductions.get(ing.materialId) || 0) + ing.quantityPerUnit * delta
        );
      });

      setRawMaterials((prev) =>
        prev.map((m) => {
          const used = deductions.get(m.id);
          if (!used) return m;
          return {
            ...m,
            quantity: Math.max(0, Number((m.quantity - used).toFixed(2))),
          };
        })
      );

      setProducts((prev) =>
        prev.map((p) =>
          p.id === productId && p.stockCount !== undefined
            ? {
                ...p,
                stockCount: p.stockCount + delta,
                batchBakedAt: 'Today · Fresh Batch',
              }
            : p
        )
      );
      showToast(`Produced +${delta} ${target.name} · Raw materials deducted`);
      return;
    }

    setProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId || p.stockCount === undefined) return p;
        return { ...p, stockCount: Math.max(0, p.stockCount + delta) };
      })
    );
  };

  const toggleProductAvailability = (productId: string) => {
    setProducts((prev) =>
      prev.map((p) =>
        p.id === productId ? { ...p, isAvailable: !p.isAvailable } : p
      )
    );
  };

  const activeAdminShopId =
    currentUser?.role === 'admin' && currentUser.shopId
      ? currentUser.shopId
      : PRIMARY_SELLER_SHOP_ID;

  const addBakeryProduct = (payload: NewProductPayload) => {
    const activeShop = shops.find((s) => s.id === activeAdminShopId);
    const defaultMat = rawMaterials.find((m) => m.shopId === activeAdminShopId);
    const resolvedRecipe =
      payload.recipe && payload.recipe.length > 0
        ? payload.recipe
        : defaultMat
        ? [
            {
              materialId: defaultMat.id,
              materialName: defaultMat.name,
              quantityPerUnit: 0.5,
              unit: defaultMat.unit,
            },
          ]
        : [];

    let initialStock = payload.stockCount ?? 10;
    if (
      payload.productType === 'Ready-Made' &&
      initialStock > 0 &&
      resolvedRecipe.length > 0
    ) {
      const tempProduct = {
        recipe: resolvedRecipe,
      } as Product;
      const cap = calculateProducibleCapacity(tempProduct, rawMaterials);
      const actualStock = Math.min(initialStock, cap.maxUnits);

      if (actualStock > 0) {
        const deductions = new Map<string, number>();
        resolvedRecipe.forEach((ing) => {
          deductions.set(
            ing.materialId,
            (deductions.get(ing.materialId) || 0) +
              ing.quantityPerUnit * actualStock
          );
        });
        setRawMaterials((prev) =>
          prev.map((m) => {
            const used = deductions.get(m.id);
            if (!used) return m;
            return {
              ...m,
              quantity: Math.max(0, Number((m.quantity - used).toFixed(2))),
            };
          })
        );
      }
      initialStock = actualStock;
    }

    const newProd: Product = {
      id: `prod-${activeAdminShopId}-${Date.now()}`,
      shopId: activeAdminShopId,
      name: payload.name,
      category:
        payload.category ||
        activeShop?.category ||
        (payload.productType === 'Made-to-Order' ? 'Desserts' : 'Bakery'),
      productType: payload.productType,
      price: payload.price,
      unitLabel: payload.unitLabel,
      shortDescription: payload.shortDescription,
      fullDescription: payload.fullDescription,
      imageUrl: payload.imageUrl?.trim() || undefined,
      visualMotif:
        payload.visualMotif ||
        (activeAdminShopId === 'bean-theory'
          ? 'pourover'
          : payload.productType === 'Ready-Made'
          ? 'sourdough'
          : 'cake'),
      popular: payload.popular ?? true,
      isAvailable: payload.isAvailable ?? true,
      recipe: resolvedRecipe,
      ...(payload.productType === 'Ready-Made'
        ? {
            stockCount: initialStock,
            lowStockThreshold: payload.lowStockThreshold ?? 4,
            batchBakedAt: payload.batchBakedAt?.trim() || 'Today · Fresh Batch',
          }
        : {
            leadTimeHours: payload.leadTimeHours ?? 24,
            customizablePrompt:
              payload.customizablePrompt || 'Custom preparation notes',
          }),
    };

    setProducts((prev) => [newProd, ...prev]);
    if (
      payload.productType === 'Ready-Made' &&
      payload.stockCount !== undefined &&
      initialStock < payload.stockCount
    ) {
      showToast(
        `Added ${payload.name} with ${initialStock} units (capped by raw materials)`
      );
    } else {
      showToast(
        `Added ${payload.name} to ${activeShop?.name || 'your shop'} & synced to storefront`
      );
    }
  };

  const updateProduct = (productId: string, patch: Partial<Product>) => {
    setProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        return {
          ...p,
          ...patch,
          imageUrl:
            patch.imageUrl !== undefined
              ? patch.imageUrl.trim() || undefined
              : p.imageUrl,
        };
      })
    );
    showToast('Product updated & synced to storefront');
  };

  const deleteProduct = (productId: string) => {
    const target = products.find((p) => p.id === productId);
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    setCart((prev) => prev.filter((c) => c.productId !== productId));
    if (target) {
      showToast(`Removed ${target.name} from storefront`);
    }
  };

  const updateProductRecipe = (
    productId: string,
    recipe: RecipeIngredient[]
  ) => {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, recipe } : p))
    );
    showToast('Recipe ingredients updated');
  };

  const adjustRawMaterial = (materialId: string, delta: number) => {
    setRawMaterials((prev) =>
      prev.map((m) =>
        m.id === materialId
          ? {
              ...m,
              quantity: Math.max(0, Number((m.quantity + delta).toFixed(2))),
              lastRestocked: delta > 0 ? 'Today' : m.lastRestocked,
            }
          : m
      )
    );
  };

  const updateProductionTaskStatus = (
    taskId: string,
    status: ProductionStatus
  ) => {
    const task = productionTasks.find((t) => t.id === taskId);
    if (!task) return;

    const transitioningToDone =
      status === 'Completed' && task.status !== 'Completed';

    if (transitioningToDone && task.recipeBreakdown.length > 0) {
      const deductions = new Map<string, number>();
      task.recipeBreakdown.forEach((ing) => {
        deductions.set(
          ing.materialId,
          (deductions.get(ing.materialId) || 0) +
            ing.quantityPerUnit * task.quantity
        );
      });

      setRawMaterials((prev) =>
        prev.map((m) => {
          const used = deductions.get(m.id);
          if (!used) return m;
          return {
            ...m,
            quantity: Math.max(0, Number((m.quantity - used).toFixed(2))),
          };
        })
      );

      if (task.productType === 'Ready-Made') {
        setProducts((prev) =>
          prev.map((p) =>
            p.id === task.productId && p.stockCount !== undefined
              ? {
                  ...p,
                  stockCount: p.stockCount + task.quantity,
                  batchBakedAt: 'Today · Completed Batch',
                }
              : p
          )
        );
      }
    }

    setProductionTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status } : t))
    );

    if (transitioningToDone && task.productType === 'Ready-Made') {
      showToast(
        `Batch completed · +${task.quantity} counter stock & raw materials deducted`
      );
    } else if (transitioningToDone) {
      showToast('Task completed · Raw materials deducted');
    } else {
      showToast(`Production task marked ${status}`);
    }
  };

  const updateShopSettings = (shopId: string, patch: Partial<Shop>) => {
    setShops((prev) =>
      prev.map((s) => (s.id === shopId ? { ...s, ...patch } : s))
    );
    showToast('Shop settings saved');
  };

  const value: MarketplaceContextValue = {
    currentUser,
    login,
    signupCustomer,
    logout,
    postLoginRedirect,
    requestLoginForCheckout,
    checkoutDraft,
    setCheckoutDraft,
    currentPath,
    navigate,
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
    shops,
    products,
    rawMaterials,
    orders,
    productionTasks,
    cart,
    cartCount,
    cartSubtotal,
    directCheckoutItem,
    startDirectCheckout,
    clearDirectCheckout,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    placeCartOrder,
    toastMessage,
    showToast,
    primaryShopId: activeAdminShopId,
    updateOrderStatus,
    adjustProductStock,
    toggleProductAvailability,
    addBakeryProduct,
    updateProduct,
    deleteProduct,
    updateProductRecipe,
    adjustRawMaterial,
    updateProductionTaskStatus,
    updateShopSettings,
  };

  return (
    <MarketplaceContext.Provider value={value}>
      {children}
    </MarketplaceContext.Provider>
  );
}

export function useMarketplace() {
  const ctx = useContext(MarketplaceContext);
  if (!ctx) {
    throw new Error('useMarketplace must be used inside MarketplaceProvider');
  }
  return ctx;
}
