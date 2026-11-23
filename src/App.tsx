import { createClient, type RealtimeChannel } from "@supabase/supabase-js";
import { FormEvent, ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  describeDifference, type ItemStockExport, kg, parseActualKg, sameStockReport, stockDifference,
} from "./itemStockExport";
import { createItemStockReport, escapeHtml, itemStockPdfMarkup } from "./itemStockReport";
import {
  parseRecordedTimestamp, shiftCalendarDate, storeDate, storeDateRange, STORE_TIME_ZONE,
} from "./storeTime";

// Supabase connection (same project as the original POS Admin index.html).
// Can be overridden at build time with VITE_SUPABASE_URL / VITE_SUPABASE_KEY.
const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  "https://glihmshrkjiryagcmkvh.supabase.co";
const SUPABASE_KEY =
  (import.meta.env.VITE_SUPABASE_KEY as string | undefined) ||
  "sb_publishable_gHczZCphHXC067Uu-9A5Xg_VT5IBA7P";

const db = createClient(SUPABASE_URL, SUPABASE_KEY);

const LOW_STOCK_THRESHOLD = 20;
const PAGE_SIZE = 10;

type Section = "products" | "sales" | "adjustments" | "reports";
type Modal = "add" | "adjust" | "delete" | "export" | null;
type Toast = { message: string; ok: boolean } | null;

type Product = {
  id: number;
  name: string;
  price: number;
  /** Computed stock from `get_stock`; `null` = not initialized. */
  stock: number | null;
  stockError: boolean;
};

// public.owner_history
type SaleRow = {
  sale_time: string | null;
  transaction_id: string | null;
  item_count: number | null;
  total_amount_php: number | null;
  seller_name: string | null;
  payment_method: string | null;
};

// public.inventory_adjustments
type AdjustmentRow = {
  timestamp: string | null;
  product_name: string | null;
  quantity: number | null;
  adjustment_type: string | null;
  notes: string | null;
};

// public.owner_daily_summary
type DailyRow = {
  sale_date: string | null;
  transaction_count: number | null;
  total_revenue_php: number | null;
  total_kg_sold: number | null;
};

// public.owner_top_products_by_volume
type VolumeRow = {
  product_name: string | null;
  total_kg_sold: number | null;
  transactions: number | null;
  revenue_php: number | null;
};

// public.owner_top_products_by_transactions
type FrequencyRow = {
  product_name: string | null;
  transactions: number | null;
  line_items: number | null;
  total_kg_sold: number | null;
  revenue_php: number | null;
};

type ReportData = { daily: DailyRow[]; volume: VolumeRow[]; frequency: FrequencyRow[] };

const SALES_COLUMNS =
  "sale_time, transaction_id, item_count, total_amount_php, seller_name, payment_method";
const ADJUSTMENT_COLUMNS = "timestamp, product_name, quantity, adjustment_type, notes";

const sections: { id: Section; label: string; description: string; icon: IconName }[] = [
  {
    id: "products",
    label: "Products",
    description: "Manage your product catalog, pricing, and stock.",
    icon: "grid",
  },
  {
    id: "sales",
    label: "Sales History",
    description: "Review completed transactions and sales records.",
    icon: "clock",
  },
  {
    id: "adjustments",
    label: "Adjustments",
    description: "Monitor stock additions, deductions, and adjustment reasons.",
    icon: "sliders",
  },
  {
    id: "reports",
    label: "Reports",
    description: "Analyze revenue, sales volume, and product performance.",
    icon: "chart",
  },
];

type IconName =
  | "grid"
  | "clock"
  | "sliders"
  | "chart"
  | "logout"
  | "plus"
  | "save"
  | "adjust"
  | "trash"
  | "download"
  | "trend"
  | "box"
  | "cloud"
  | "chevron";

const iconPaths: Record<IconName, ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <circle cx="9" cy="6" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="11" cy="18" r="2" />
    </>
  ),
  chart: (
    <>
      <path d="M4 19V5M4 19h16" />
      <path d="m7 15 3-4 3 2 5-6" />
    </>
  ),
  logout: (
    <>
      <path d="M10 5H5v14h5M14 8l4 4-4 4M18 12H9" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  save: (
    <>
      <path d="M5 4h12l2 2v14H5z" />
      <path d="M8 4v5h8V4M8 20v-6h8v6" />
    </>
  ),
  adjust: (
    <>
      <path d="M12 3v18M5 8h14M5 16h14" />
      <circle cx="8" cy="8" r="2" />
      <circle cx="16" cy="16" r="2" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
      <path d="M5 19h14" />
    </>
  ),
  trend: (
    <>
      <path d="m4 16 5-5 4 3 7-7" />
      <path d="M15 7h5v5" />
    </>
  ),
  box: (
    <>
      <path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18h10a4 4 0 0 0 .8-7.9A6 6 0 0 0 6.5 8.4 4.8 4.8 0 0 0 7 18Z" />
      <path d="m9.5 13 1.8 1.8 3.5-4" />
    </>
  ),
  chevron: <path d="m9 18 6-6-6-6" />,
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {iconPaths[name]}
    </svg>
  );
}

function BrandMark() {
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 48 48"
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      <path
        d="M24 41V7h7.5a8.5 8.5 0 0 1 0 17H24"
        fill="none"
        stroke="#00A7E1"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="6"
      />
      <path
        d="M24 7h-7.5a8.5 8.5 0 0 0 0 17H24h7.5a8.5 8.5 0 0 1 0 17h-22"
        fill="none"
        stroke="#00A7E1"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="6"
      />
    </svg>
  );
}

function num(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function peso(value: unknown) {
  const amount = Number(value);
  if (value === null || value === undefined || !Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);
}

function formatDate(value: string | null | undefined) {
  return value ? parseRecordedTimestamp(value).toLocaleString(undefined, { timeZone: STORE_TIME_ZONE }) : "";
}

function parseDay(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDay(value: string | null | undefined, withYear = true) {
  const date = parseDay(value);
  if (!date) return value || "Unknown date";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

function stockState(product: Product) {
  if (product.stockError) return { className: "error", value: "Error", label: "Unavailable" };
  if (product.stock === null) return { className: "low", value: "—", label: "Not initialized" };
  const low = product.stock < LOW_STOCK_THRESHOLD;
  return {
    className: low ? "low" : "healthy",
    value: `${product.stock.toFixed(3)} kg`,
    label: low ? "Low stock" : "Healthy",
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type Paged<T> = {
  rows: T[];
  total: number;
  page: number;
  pageCount: number;
  start: number;
  setPage: (page: number) => void;
};

function usePaged<T>(rows: T[], pageSize = PAGE_SIZE): Paged<T> {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [rows]);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * pageSize;
  return {
    rows: rows.slice(start, start + pageSize),
    total: rows.length,
    page: current,
    pageCount,
    start,
    setPage: (next) => setPage(Math.max(1, Math.min(next, pageCount))),
  };
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [section, setSection] = useState<Section>("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [salesRows, setSalesRows] = useState<SaleRow[]>([]);
  const [adjustmentRows, setAdjustmentRows] = useState<AdjustmentRow[]>([]);
  const [reports, setReports] = useState<ReportData>({ daily: [], volume: [], frequency: [] });
  const [loaded, setLoaded] = useState({
    products: false,
    sales: false,
    adjustments: false,
    reports: false,
  });
  const [modal, setModal] = useState<Modal>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [busy, setBusy] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const channelRef = useRef<RealtimeChannel | null>(null);

  const current = sections.find((item) => item.id === section)!;
  const totalStock = useMemo(
    () => products.reduce((sum, item) => sum + (item.stock ?? 0), 0),
    [products],
  );

  const notify = useCallback((message: string, ok = true) => {
    window.clearTimeout(toastTimer.current);
    setToast(message ? { message, ok } : null);
    if (message) {
      toastTimer.current = window.setTimeout(() => setToast(null), ok ? 2800 : 6000);
    }
  }, []);

  // ---------- Data loaders ----------

  const loadProducts = useCallback(async () => {
    const { data, error } = await db
      .from("products")
      .select("id, name, price")
      .eq("deleted", false)
      .order("name");
    if (error) {
      notify(error.message, false);
      return;
    }
    const rows = (data ?? []) as { id: number; name: string; price: number }[];
    const stocks = await Promise.all(
      rows.map(async (product) => {
        const { data: stock, error: stockError } = await db.rpc("get_stock", {
          p_name: product.name,
        });
        return stockError ? ("error" as const) : (stock as unknown);
      }),
    );
    setProducts(
      rows.map((product, index) => {
        const stock = stocks[index];
        const uninitialized = stock === null || stock === undefined;
        const invalid =
          stock === "error" || (!uninitialized && (stock === "" || !Number.isFinite(Number(stock))));
        return {
          id: product.id,
          name: product.name ?? "",
          price: num(product.price),
          stock: uninitialized || invalid ? null : Number(stock),
          stockError: invalid,
        };
      }),
    );
    setLoaded((state) => ({ ...state, products: true }));
  }, [notify]);

  const loadSalesHistory = useCallback(async () => {
    const { data, error } = await db.from("owner_history").select(SALES_COLUMNS).limit(365);
    if (error) {
      notify(`Sales history: ${error.message}`, false);
      return;
    }
    setSalesRows((data ?? []) as SaleRow[]);
    setLoaded((state) => ({ ...state, sales: true }));
  }, [notify]);

  const loadAdjustments = useCallback(async () => {
    const { data, error } = await db
      .from("inventory_adjustments")
      .select(ADJUSTMENT_COLUMNS)
      .order("timestamp", { ascending: false })
      .limit(365);
    if (error) {
      notify(`Adjustments: ${error.message}`, false);
      return;
    }
    setAdjustmentRows((data ?? []) as AdjustmentRow[]);
    setLoaded((state) => ({ ...state, adjustments: true }));
  }, [notify]);

  const loadReports = useCallback(async () => {
    const [daily, volume, frequency] = await Promise.all([
      db
        .from("owner_daily_summary")
        .select("sale_date, transaction_count, total_revenue_php, total_kg_sold")
        .limit(365),
      db
        .from("owner_top_products_by_volume")
        .select("product_name, total_kg_sold, transactions, revenue_php")
        .limit(50),
      db
        .from("owner_top_products_by_transactions")
        .select("product_name, transactions, line_items, total_kg_sold, revenue_php")
        .limit(50),
    ]);
    const failed = [daily, volume, frequency].find((result) => result.error);
    if (failed?.error) {
      notify(`Reports: ${failed.error.message}`, false);
      return;
    }
    setReports({
      daily: (daily.data ?? []) as DailyRow[],
      volume: (volume.data ?? []) as VolumeRow[],
      frequency: (frequency.data ?? []) as FrequencyRow[],
    });
    setLoaded((state) => ({ ...state, reports: true }));
  }, [notify]);

  // ---------- Realtime ----------

  const subscribeToInventoryChanges = useCallback(() => {
    if (channelRef.current) return;
    channelRef.current = db
      .channel("pos-admin-inventory")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "inventory_adjustments" },
        () => {
          loadProducts();
          loadAdjustments();
          loadReports();
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "smartpos_sync_events" },
        (payload) => {
          const row = payload.new as { entity_type?: string } | undefined;
          if (row?.entity_type === "sales_transaction") {
            loadSalesHistory();
            loadReports();
          }
        },
      )
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "products" }, () =>
        loadProducts(),
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") {
          notify("Live stock updates are not connected. Refresh the page.", false);
        }
      });
  }, [loadAdjustments, loadProducts, loadReports, loadSalesHistory, notify]);

  const unsubscribe = useCallback(async () => {
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) await db.removeChannel(channel);
  }, []);

  const refreshRealtimeSubscriptions = useCallback(async () => {
    await unsubscribe();
    subscribeToInventoryChanges();
  }, [subscribeToInventoryChanges, unsubscribe]);

  // ---------- Auth / session ----------

  useEffect(() => {
    let active = true;
    db.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        notify("The login session could not be restored. Please sign in again.", false);
      } else if (data.session) {
        setAuthenticated(true);
      }
      setAuthChecked(true);
    });
    const { data: listener } = db.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setAuthenticated(false);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [notify]);

  useEffect(() => {
    if (!authenticated) return;
    loadProducts();
    loadSalesHistory();
    loadAdjustments();
    loadReports();
    subscribeToInventoryChanges();
    return () => {
      void unsubscribe();
    };
  }, [
    authenticated,
    loadAdjustments,
    loadProducts,
    loadReports,
    loadSalesHistory,
    subscribeToInventoryChanges,
    unsubscribe,
  ]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const { error } = await db.auth.signInWithPassword({
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      });
      if (error) {
        notify("Incorrect email or password.", false);
        return;
      }
      notify("");
      setSection("products");
      setAuthenticated(true);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    const { error } = await db.auth.signOut();
    if (error) {
      notify(error.message, false);
      return;
    }
    await unsubscribe();
    setAuthenticated(false);
    setModal(null);
    setProducts([]);
    setSalesRows([]);
    setAdjustmentRows([]);
    setReports({ daily: [], volume: [], frequency: [] });
    setLoaded({ products: false, sales: false, adjustments: false, reports: false });
    notify("");
  }

  function selectSection(id: Section) {
    setSection(id);
    if (id === "sales") loadSalesHistory();
    if (id === "adjustments") loadAdjustments();
    if (id === "reports") loadReports();
  }

  // ---------- Product actions ----------

  function updateProduct(id: number, key: "name" | "price", value: string) {
    setProducts((items) =>
      items.map((item) =>
        item.id === id ? { ...item, [key]: key === "price" ? Number(value) : value } : item,
      ),
    );
  }

  function openProductModal(type: "adjust" | "delete", product: Product) {
    setSelectedProduct(product);
    setModal(type);
  }

  async function saveProduct(product: Product) {
    const name = product.name.trim();
    const price = Number(product.price);
    if (!name) {
      notify("A product name is required.", false);
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      notify("Invalid price.", false);
      return;
    }
    setSavingId(product.id);
    try {
      const { data, error } = await db
        .from("products")
        .update({ name, price })
        .eq("id", product.id)
        .select("id");
      if (error) {
        notify(error.message, false);
        return;
      }
      if (!data || data.length === 0) {
        notify("Nothing was updated. Check your login or access policy.", false);
        return;
      }
      notify(`${name} was saved successfully.`);
      await loadProducts();
    } finally {
      setSavingId(null);
    }
  }

  async function addProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const price = Number(form.get("price"));
    const startingStock = Number(form.get("stock"));

    if (!name) {
      notify("Enter a product name.", false);
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      notify("Enter a valid price.", false);
      return;
    }
    if (!Number.isFinite(startingStock) || startingStock < 0) {
      notify("Enter a valid starting stock quantity.", false);
      return;
    }

    setBusy(true);
    try {
      const { data: existing, error: lookupError } = await db
        .from("products")
        .select("id, name, deleted")
        .limit(1000);
      if (lookupError) {
        notify(`Product lookup: ${lookupError.message}`, false);
        return;
      }
      const duplicate = ((existing ?? []) as { name: string | null; deleted: boolean }[]).some(
        (item) =>
          String(item.name ?? "")
            .trim()
            .toLowerCase() === name.toLowerCase() && item.deleted === false,
      );
      if (duplicate) {
        notify("An active product with this name already exists.", false);
        return;
      }

      const { data: result, error } = await db.rpc("upsert_product_with_baseline", {
        p_product_name: name,
        p_price: price,
        p_starting_quantity: startingStock,
      });
      if (error) {
        notify(`Product could not be added: ${error.message}`, false);
        return;
      }
      const created = (Array.isArray(result) ? result[0] : result) as
        | { name?: string; deleted?: boolean }
        | null
        | undefined;
      if (!created || created.deleted !== false || created.name !== name) {
        notify("The product and its stock baseline could not be confirmed.", false);
        return;
      }

      setModal(null);
      notify(`${created.name} was added with initialized stock.`);
      await loadProducts();
    } finally {
      setBusy(false);
    }
  }

  async function adjustStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProduct) return;
    const form = new FormData(event.currentTarget);
    const productName = selectedProduct.name.trim();
    const adjustmentType = String(form.get("type") ?? "");
    const quantity = Number(form.get("quantity"));
    const notes = String(form.get("notes") ?? "").trim();

    if (!productName || !Number.isFinite(quantity) || quantity <= 0 || !notes) {
      notify("Enter a valid quantity and reason.", false);
      return;
    }

    setBusy(true);
    try {
      const signedQuantity = adjustmentType === "Restock" ? quantity : -quantity;
      const { error } = await db.from("inventory_adjustments").insert({
        product_name: productName,
        quantity: signedQuantity,
        adjustment_type: adjustmentType,
        notes,
        timestamp: new Date().toISOString(),
        client_id: crypto.randomUUID(),
      });
      if (error) {
        notify(error.message, false);
        return;
      }
      setModal(null);
      notify(`${adjustmentType} for ${productName} was saved.`);
      loadProducts();
      loadAdjustments();
    } finally {
      setBusy(false);
    }
  }

  async function deleteProduct() {
    if (!selectedProduct) {
      notify("No product was selected.", false);
      return;
    }
    const { id, name } = selectedProduct;
    setBusy(true);
    try {
      const { data, error } = await db
        .from("products")
        .update({ deleted: true })
        .eq("id", id)
        .eq("deleted", false)
        .select("id, deleted")
        .single();
      if (error) {
        notify(`Product could not be deleted: ${error.message}`, false);
        return;
      }
      if (!data || (data as { deleted?: boolean }).deleted !== true) {
        notify("The product deletion could not be confirmed.", false);
        return;
      }
      setModal(null);
      setSelectedProduct(null);
      await refreshRealtimeSubscriptions();
      await loadProducts();
      notify(`${name} was deleted.`);
    } finally {
      setBusy(false);
    }
  }

  const toastNode = toast && (
    <div className={`toast${toast.ok ? "" : " error"}`} role={toast.ok ? "status" : "alert"}>
      {toast.message}
    </div>
  );

  if (!authChecked) {
    return <main className="login-page" aria-busy="true" />;
  }

  if (!authenticated) {
    return (
      <main className="login-page">
        {toastNode}
        <section className="login-card">
          <div className="login-brand">
            <BrandMark />
            <div>
              <strong>SmartPOS</strong>
              <span>by Monforge</span>
            </div>
          </div>
          <div className="login-copy">
            <span className="eyebrow">Administration workspace</span>
            <h1>Welcome back!</h1>
            <p>Sign in to manage inventory, review sales, and monitor store performance.</p>
          </div>
          <form className="login-form" onSubmit={login}>
            <label>
              <span>Email address</span>
              <input
                name="email"
                type="email"
                placeholder="smartpos@gmail.com"
                required
                autoComplete="username"
              />
            </label>
            <label>
              <span>Password</span>
              <input
                name="password"
                type="password"
                placeholder="Enter your password"
                required
                autoComplete="current-password"
              />
            </label>
            <button className="primary-button" type="submit" disabled={busy}>
              Login <Icon name="chevron" size={16} />
            </button>
          </form>
          <p className="secure-note">
            <Icon name="cloud" size={16} /> Secure access for inventory and sales operations
          </p>
        </section>
        <Footer />
      </main>
    );
  }

  return (
    <div className="app-shell">
      {toastNode}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandMark />
          <div>
            <strong>SmartPOS</strong>
            <span>Sales &amp; Inventory Dashboard</span>
          </div>
        </div>
        <nav className="sidebar-nav" aria-label="Admin sections">
          <span className="nav-label">Workspace</span>
          {sections.map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "active" : ""}
              onClick={() => selectSection(item.id)}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-status">
          <span className="status-icon" aria-hidden="true" />
          <div>
            <strong>Cloud connected</strong>
            <span>Data is synchronized</span>
          </div>
        </div>
        <button className="sidebar-logout" onClick={logout}>
          <Icon name="logout" />
          <span>Logout</span>
        </button>
      </aside>

      <main className="workspace">
        <header className="mobile-header">
          <div className="sidebar-brand">
            <BrandMark />
            <div>
              <strong>SmartPOS</strong>
              <span>Sales &amp; Inventory Dashboard</span>
            </div>
          </div>
          <button className="icon-button" aria-label="Logout" onClick={logout}>
            <Icon name="logout" />
          </button>
        </header>

        <nav className="mobile-nav" aria-label="Admin sections">
          {sections.map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "active" : ""}
              onClick={() => selectSection(item.id)}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="page-heading">
          <div>
            <span className="eyebrow">SmartPOS by Monforge</span>
            <h1>{current.label}</h1>
            <p>
              {section === "products" ? "Manage product names and prices." : current.description}
            </p>
          </div>
          {section === "products" && (
            <button className="primary-button add-button" onClick={() => setModal("add")}>
              <Icon name="plus" /> Add Product
            </button>
          )}
          {(section === "sales" || section === "adjustments") && (
            <button className="secondary-button" onClick={() => setModal("export")}>
              <Icon name="download" /> Export
            </button>
          )}
        </div>

        {section === "products" && (
          <Products
            products={products}
            loaded={loaded.products}
            totalStock={totalStock}
            savingId={savingId}
            updateProduct={updateProduct}
            openModal={openProductModal}
            onSave={saveProduct}
          />
        )}
        {section === "sales" && <Sales rows={salesRows} loaded={loaded.sales} />}
        {section === "adjustments" && (
          <Adjustments rows={adjustmentRows} loaded={loaded.adjustments} />
        )}
        {section === "reports" && <Reports data={reports} loaded={loaded.reports} />}
        <Footer />
      </main>

      {modal && (
        <ModalFrame label={modal === "export" ? "Export Activity" : undefined} onClose={() => setModal(null)}>
          {modal === "add" && (
            <AddProductForm onSubmit={addProduct} onClose={() => setModal(null)} busy={busy} />
          )}
          {modal === "adjust" && selectedProduct && (
            <AdjustmentForm
              product={selectedProduct}
              onSubmit={adjustStock}
              onClose={() => setModal(null)}
              busy={busy}
            />
          )}
          {modal === "delete" && selectedProduct && (
            <DeleteProductForm
              product={selectedProduct}
              onDelete={deleteProduct}
              onClose={() => setModal(null)}
              busy={busy}
            />
          )}
          {modal === "export" && (
            <ExportForm
              products={section === "sales" ? products : undefined}
              onClose={() => setModal(null)}
              notify={notify}
            />
          )}
        </ModalFrame>
      )}
    </div>
  );
}

function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr className="empty-row">
      <td className="empty-cell" colSpan={colSpan}>
        {children}
      </td>
    </tr>
  );
}

function Products({
  products,
  loaded,
  totalStock,
  savingId,
  updateProduct,
  openModal,
  onSave,
}: {
  products: Product[];
  loaded: boolean;
  totalStock: number;
  savingId: number | null;
  updateProduct: (id: number, key: "name" | "price", value: string) => void;
  openModal: (type: "adjust" | "delete", product: Product) => void;
  onSave: (product: Product) => void;
}) {
  const lowStockCount = products.filter(
    (item) => item.stock !== null && item.stock < LOW_STOCK_THRESHOLD,
  ).length;
  return (
    <>
      <section className="summary-grid" aria-label="Product summary">
        <article>
          <span className="summary-icon blue">
            <Icon name="box" />
          </span>
          <div>
            <span>Active products</span>
            <strong>{products.length}</strong>
          </div>
        </article>
        <article>
          <span className="summary-icon green">
            <Icon name="trend" />
          </span>
          <div>
            <span>Total stock</span>
            <strong>{totalStock.toFixed(2)} kg</strong>
          </div>
        </article>
        <article>
          <span className="summary-icon orange">
            <Icon name="sliders" />
          </span>
          <div>
            <span>Low stock items</span>
            <strong>{lowStockCount}</strong>
          </div>
        </article>
      </section>
      <section className="panel">
        <div className="panel-title">
          <div>
            <h2>Product catalog</h2>
            <p>Edit product details or manage current stock levels.</p>
          </div>
          <span>{products.length} products</span>
        </div>
        <div className="responsive-table product-table">
          <table>
            <thead>
              <tr>
                <th>Product name</th>
                <th>Price (₱)</th>
                <th>Stock</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {products.length === 0 && (
                <EmptyRow colSpan={4}>{loaded ? "No products found." : "Loading products…"}</EmptyRow>
              )}
              {products.map((product) => {
                const stock = stockState(product);
                return (
                  <tr key={product.id}>
                    <td data-label="Product name">
                      <input
                        value={product.name}
                        onChange={(e) => updateProduct(product.id, "name", e.target.value)}
                      />
                    </td>
                    <td data-label="Price">
                      <div className="price-field">
                        <span>₱</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={product.price}
                          onChange={(e) => updateProduct(product.id, "price", e.target.value)}
                        />
                      </div>
                    </td>
                    <td data-label="Stock">
                      <span className={`stock-pill ${stock.className}`}>
                        <i />
                        <span className="stock-copy">
                          <b>{stock.value}</b>
                          <small>{stock.label}</small>
                        </span>
                      </span>
                    </td>
                    <td data-label="Actions">
                      <div className="row-actions">
                        <button
                          className="table-action save"
                          title="Save changes"
                          disabled={savingId === product.id}
                          onClick={() => onSave(product)}
                        >
                          <Icon name="save" size={16} />
                          <span>Save</span>
                        </button>
                        <button
                          className="table-action adjust"
                          title="Adjust stock"
                          onClick={() => openModal("adjust", product)}
                        >
                          <Icon name="adjust" size={16} />
                          <span>Adjust</span>
                        </button>
                        <button
                          className="table-action delete"
                          title="Delete product"
                          onClick={() => openModal("delete", product)}
                        >
                          <Icon name="trash" size={16} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Sales({ rows, loaded }: { rows: SaleRow[]; loaded: boolean }) {
  const paged = usePaged(rows);
  return (
    <section className="panel data-panel sales-table-panel">
      <div className="panel-title">
        <div>
          <h2>Recent sales</h2>
          <p>Sales records synchronized with Supabase.</p>
        </div>
        <span>{rows.length} records</span>
      </div>
      <DataTable headings={["Time", "Transaction", "Items", "Total", "Seller", "Method"]}>
        {paged.rows.length === 0 && (
          <EmptyRow colSpan={6}>{loaded ? "No sales recorded yet." : "Loading sales…"}</EmptyRow>
        )}
        {paged.rows.map((row, index) => {
          const items = num(row.item_count);
          return (
            <tr key={`${row.transaction_id ?? "sale"}-${paged.start + index}`}>
              <td data-label="Time">
                <span className="date-cell">{formatDate(row.sale_time)}</span>
              </td>
              <td data-label="Transaction">
                <strong className="transaction-id">{row.transaction_id ?? ""}</strong>
              </td>
              <td data-label="Items">
                {items} {items === 1 ? "item" : "items"}
              </td>
              <td data-label="Total">
                <strong>{peso(row.total_amount_php)}</strong>
              </td>
              <td data-label="Seller">{row.seller_name || "Unknown"}</td>
              <td data-label="Method">
                <span className="method-pill">{row.payment_method || "Unknown"}</span>
              </td>
            </tr>
          );
        })}
      </DataTable>
      <Pagination paged={paged} />
    </section>
  );
}

function Adjustments({ rows, loaded }: { rows: AdjustmentRow[]; loaded: boolean }) {
  const paged = usePaged(rows);
  return (
    <section className="panel data-panel adjustments-table-panel">
      <div className="panel-title">
        <div>
          <h2>Stock activity</h2>
          <p>Stock additions and deductions with reasons and timestamps.</p>
        </div>
        <span>{rows.length} records</span>
      </div>
      <DataTable headings={["Time", "Product", "Quantity", "Type", "Reason"]}>
        {paged.rows.length === 0 && (
          <EmptyRow colSpan={5}>
            {loaded ? "No inventory adjustments yet." : "Loading adjustments…"}
          </EmptyRow>
        )}
        {paged.rows.map((row, index) => {
          const quantity = num(row.quantity);
          const positive = quantity >= 0;
          return (
            <tr key={paged.start + index}>
              <td data-label="Time">
                <span className="date-cell">{formatDate(row.timestamp)}</span>
              </td>
              <td data-label="Product">
                <strong>{row.product_name ?? ""}</strong>
              </td>
              <td data-label="Quantity">
                <strong className={positive ? "positive" : "negative"}>
                  {positive ? "+" : "−"}
                  {Math.abs(quantity).toFixed(3)} kg
                </strong>
              </td>
              <td data-label="Type">
                <span
                  className={`type-pill ${row.adjustment_type === "Restock" ? "restock" : "deduct"}`}
                >
                  {row.adjustment_type ?? ""}
                </span>
              </td>
              <td data-label="Reason">
                <span className="muted">{row.notes ?? ""}</span>
              </td>
            </tr>
          );
        })}
      </DataTable>
      <Pagination paged={paged} />
    </section>
  );
}

function Reports({ data, loaded }: { data: ReportData; loaded: boolean }) {
  const daily = usePaged(data.daily);
  const volume = usePaged(data.volume);
  const frequency = usePaged(data.frequency);
  const emptyText = (text: string) => (loaded ? text : "Loading reports…");
  return (
    <>
      <section className="report-grid">
        <article className="panel chart-card">
          <div className="panel-title">
            <div>
              <h2>
                <Icon name="trend" /> Revenue activity
              </h2>
              <p>Daily sales revenue</p>
            </div>
          </div>
          <BarChart
            emptyText={emptyText("No revenue data available.")}
            values={data.daily.slice(0, 5).map((row) => {
              const revenue = num(row.total_revenue_php);
              return {
                label: formatDay(row.sale_date, false),
                value: revenue,
                display: `₱${(revenue / 1000).toFixed(1)}K`,
                tooltip: peso(revenue),
              };
            })}
          />
        </article>
        <article className="panel chart-card">
          <div className="panel-title">
            <div>
              <h2>
                <Icon name="box" /> Volume leaders
              </h2>
              <p>Sales volume by product</p>
            </div>
          </div>
          <BarChart
            emptyText={emptyText("No product volume data available.")}
            values={data.volume.slice(0, 5).map((row) => {
              const kg = num(row.total_kg_sold);
              const name = row.product_name || "Unknown product";
              return {
                label: name.split(" ").slice(-1)[0],
                value: kg,
                display: `${kg.toFixed(1)}kg`,
                tooltip: `${kg.toFixed(3)} kg`,
              };
            })}
            orange
          />
        </article>
      </section>
      <ReportTable
        title="Daily Summary"
        headings={["Date", "Transactions", "Revenue", "Total kg"]}
        paged={daily}
      >
        {daily.rows.length === 0 && (
          <EmptyRow colSpan={4}>{emptyText("No daily summary data available.")}</EmptyRow>
        )}
        {daily.rows.map((row, index) => (
          <tr key={`${row.sale_date}-${daily.start + index}`}>
            <td data-label="Date">
              <strong>{formatDay(row.sale_date)}</strong>
            </td>
            <td data-label="Transactions">{num(row.transaction_count)}</td>
            <td data-label="Revenue">
              <strong>{peso(row.total_revenue_php)}</strong>
            </td>
            <td data-label="Total kg">{num(row.total_kg_sold).toFixed(3)}</td>
          </tr>
        ))}
      </ReportTable>
      <ReportTable
        title="Top Products by Volume"
        headings={["Product", "Total kg", "Transactions", "Revenue"]}
        paged={volume}
      >
        {volume.rows.length === 0 && (
          <EmptyRow colSpan={4}>{emptyText("No volume data available.")}</EmptyRow>
        )}
        {volume.rows.map((row, index) => (
          <tr key={`${row.product_name}-${volume.start + index}`}>
            <td data-label="Product">
              <strong>{row.product_name ?? ""}</strong>
            </td>
            <td data-label="Total kg">{num(row.total_kg_sold).toFixed(3)}</td>
            <td data-label="Transactions">{num(row.transactions)}</td>
            <td data-label="Revenue">
              <strong>{peso(row.revenue_php)}</strong>
            </td>
          </tr>
        ))}
      </ReportTable>
      <ReportTable
        title="Top Products by Frequency"
        headings={["Product", "Transactions", "Lines", "Total kg", "Revenue"]}
        paged={frequency}
      >
        {frequency.rows.length === 0 && (
          <EmptyRow colSpan={5}>{emptyText("No frequency data available.")}</EmptyRow>
        )}
        {frequency.rows.map((row, index) => (
          <tr key={`${row.product_name}-${frequency.start + index}`}>
            <td data-label="Product">
              <strong>{row.product_name ?? ""}</strong>
            </td>
            <td data-label="Transactions">{num(row.transactions)}</td>
            <td data-label="Lines">{num(row.line_items)}</td>
            <td data-label="Total kg">{num(row.total_kg_sold).toFixed(3)}</td>
            <td data-label="Revenue">
              <strong>{peso(row.revenue_php)}</strong>
            </td>
          </tr>
        ))}
      </ReportTable>
    </>
  );
}

function DataTable({ headings, children }: { headings: string[]; children: ReactNode }) {
  return (
    <div className="responsive-table">
      <table>
        <thead>
          <tr>
            {headings.map((item) => (
              <th key={item}>{item}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function ReportTable<T>({
  title,
  headings,
  paged,
  children,
}: {
  title: string;
  headings: string[];
  paged: Paged<T>;
  children: ReactNode;
}) {
  return (
    <section className="panel report-table">
      <div className="panel-title">
        <div>
          <h2>{title}</h2>
        </div>
      </div>
      <DataTable headings={headings}>{children}</DataTable>
      <Pagination paged={paged} />
    </section>
  );
}

function BarChart({
  values,
  orange = false,
  emptyText = "No data available.",
}: {
  values: { label: string; value: number; display: string; tooltip: string }[];
  orange?: boolean;
  emptyText?: string;
}) {
  if (values.length === 0) {
    return (
      <div className={`bar-chart ${orange ? "orange" : ""}`}>
        <p className="chart-empty">{emptyText}</p>
      </div>
    );
  }
  const max = Math.max(...values.map((item) => item.value), 0);
  return (
    <div className={`bar-chart ${orange ? "orange" : ""}`}>
      {values.map((item, index) => (
        <div
          className="bar-item"
          key={`${item.label}-${index}`}
          data-tooltip={`${item.label}: ${item.tooltip}`}
          aria-label={`${item.label}: ${item.tooltip}`}
        >
          <span>{item.display}</span>
          <div>
            <i style={{ height: `${Math.max(8, max > 0 ? (item.value / max) * 100 : 0)}%` }} />
          </div>
          <small>{item.label}</small>
        </div>
      ))}
    </div>
  );
}

function Pagination<T>({ paged }: { paged: Paged<T> }) {
  const { total, page, pageCount, start, setPage } = paged;
  const visible = new Set([1, pageCount, page - 1, page, page + 1]);
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1).filter((item) =>
    visible.has(item),
  );
  return (
    <div className="pagination">
      <span>
        {total
          ? `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, total)} of ${total}`
          : "Showing 0 of 0"}
      </span>
      <div>
        <button disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
          ‹
        </button>
        {pages.map((item, index) => (
          <span key={item} style={{ display: "contents" }}>
            {index > 0 && item - pages[index - 1] > 1 && <span aria-hidden="true">…</span>}
            <button
              className={item === page ? "active" : ""}
              aria-current={item === page ? "page" : undefined}
              aria-label={`Page ${item}`}
              onClick={() => setPage(item)}
            >
              {item}
            </button>
          </span>
        ))}
        <button
          disabled={page === pageCount}
          onClick={() => setPage(page + 1)}
          aria-label="Next page"
        >
          ›
        </button>
      </div>
    </div>
  );
}

function ModalFrame({ children, label, onClose }: { children: ReactNode; label?: string; onClose: () => void }) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function ModalHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="modal-heading">
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

function AddProductForm({
  onSubmit,
  onClose,
  busy,
}: {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  busy: boolean;
}) {
  return (
    <form onSubmit={onSubmit}>
      <ModalHeader
        title="Add Product"
        description="Add a product to the shared catalog and initialize its starting stock."
      />
      <label className="form-field">
        <span>Product Name</span>
        <input name="name" required maxLength={120} autoFocus placeholder="Enter product name" />
      </label>
      <div className="form-row">
        <label className="form-field">
          <span>Price (₱)</span>
          <input name="price" type="number" min="0" step=".01" required placeholder="0.00" />
        </label>
        <label className="form-field">
          <span>Starting Stock (kg)</span>
          <input name="stock" type="number" min="0" step=".001" defaultValue="0" required />
        </label>
      </div>
      <ModalActions onClose={onClose} submit="Add Product" icon="plus" busy={busy} />
    </form>
  );
}

function AdjustmentForm({
  product,
  onSubmit,
  onClose,
  busy,
}: {
  product: Product;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const stock =
    product.stock === null ? "NOT INITIALIZED" : `${product.stock.toFixed(3)} kg`;
  return (
    <form onSubmit={onSubmit}>
      <ModalHeader
        title="Adjust Stock"
        description={`${product.name} — current computed stock: ${stock}`}
      />
      <label className="form-field">
        <span>Adjustment Type</span>
        <select name="type" required defaultValue="Restock">
          <option value="Restock">Restock</option>
          <option value="Spoilage">Spoilage</option>
          <option value="Damage/Breakage">Damage/Breakage</option>
          <option value="Theft/Loss">Theft/Loss</option>
          <option value="Correction">Correction</option>
          <option value="Other">Other</option>
        </select>
      </label>
      <label className="form-field">
        <span>Quantity (kg)</span>
        <input
          name="quantity"
          type="number"
          min=".001"
          step=".001"
          required
          autoFocus
          placeholder="0.000"
        />
      </label>
      <label className="form-field">
        <span>Reason / Notes</span>
        <textarea
          name="notes"
          required
          maxLength={500}
          placeholder="Example: Damaged before sale"
        />
      </label>
      <ModalActions onClose={onClose} submit="Save Adjustment" icon="save" busy={busy} />
    </form>
  );
}

function DeleteProductForm({
  product,
  onDelete,
  onClose,
  busy,
}: {
  product: Product;
  onDelete: () => void;
  onClose: () => void;
  busy: boolean;
}) {
  return (
    <div>
      <ModalHeader
        title="Delete Product"
        description={`Remove ${product.name} from the active Products list? This is a soft delete; existing sales and adjustments will be preserved.`}
      />
      <div className="modal-actions">
        <button className="cancel-button" onClick={onClose}>
          Cancel
        </button>
        <button className="danger-button" onClick={onDelete} disabled={busy}>
          <Icon name="trash" size={16} /> Delete Product
        </button>
      </div>
    </div>
  );
}

async function getExportData(startDate: string, endDate: string) {
  const { start, endExclusive } = storeDateRange(startDate, endDate);
  // owner_history uses UTC clock values in a timestamp column without a timezone.
  const [salesResult, adjustmentsResult] = await Promise.all([
    db
      .from("owner_history")
      .select(SALES_COLUMNS)
      .gte("sale_time", start.slice(0, -1))
      .lt("sale_time", endExclusive.slice(0, -1)),
    db
      .from("inventory_adjustments")
      .select(ADJUSTMENT_COLUMNS)
      .gte("timestamp", start)
      .lt("timestamp", endExclusive)
      .order("timestamp", { ascending: false }),
  ]);
  const failed = [salesResult, adjustmentsResult].find((result) => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  return {
    sales: (salesResult.data ?? []) as SaleRow[],
    adjustments: (adjustmentsResult.data ?? []) as AdjustmentRow[],
  };
}

function exportReportMarkup(
  data: { sales: SaleRow[]; adjustments: AdjustmentRow[] },
  startDate: string,
  endDate: string,
  forExcel: boolean,
) {
  const salesRows = data.sales
    .map(
      (row) =>
        `<tr><td>${escapeHtml(formatDate(row.sale_time))}</td><td>${escapeHtml(row.transaction_id)}</td><td>${num(row.item_count)}</td><td>${escapeHtml(peso(row.total_amount_php))}</td><td>${escapeHtml(row.seller_name || "Unknown")}</td><td>${escapeHtml(row.payment_method || "Unknown")}</td></tr>`,
    )
    .join("");
  const adjustmentRows = data.adjustments
    .map(
      (row) =>
        `<tr><td>${escapeHtml(formatDate(row.timestamp))}</td><td>${escapeHtml(row.product_name)}</td><td>${num(row.quantity).toFixed(3)} kg</td><td>${escapeHtml(row.adjustment_type)}</td><td>${escapeHtml(row.notes)}</td></tr>`,
    )
    .join("");
  return exportDocument(
    "SmartPOS Activity Report",
    `<p>${escapeHtml(startDate)} to ${escapeHtml(endDate)}</p><h2>Sales History (${data.sales.length})</h2><table><thead><tr><th>Time</th><th>Transaction</th><th>Items</th><th>Total</th><th>Seller</th><th>Method</th></tr></thead><tbody>${salesRows || '<tr><td colspan="6">No sales recorded in this period.</td></tr>'}</tbody></table><h2>Inventory Adjustments (${data.adjustments.length})</h2><table><thead><tr><th>Time</th><th>Product</th><th>Quantity</th><th>Type</th><th>Reason</th></tr></thead><tbody>${adjustmentRows || '<tr><td colspan="5">No adjustments recorded in this period.</td></tr>'}</tbody></table>`,
    forExcel,
  );
}

function exportDocument(title: string, body: string, forExcel: boolean) {
  const styles = forExcel
    ? "body{font-family:Arial;color:#26394A}h1{color:#2C4054}h2{color:#2D85BB;margin-top:28px}table{width:100%;border-collapse:collapse;margin-bottom:20px}th{background:#2C4054;color:white;text-align:left}th,td{border:1px solid #DCE3E9;padding:8px}tr:nth-child(even){background:#F3F5F8}"
    : "body{font-family:Arial,sans-serif;color:#26394A;padding:32px}h1{color:#2C4054;margin-bottom:4px}p{color:#6D7D8B;margin-top:0}h2{color:#2D85BB;margin-top:28px}table{width:100%;border-collapse:collapse;margin-bottom:24px;font-size:11px}th{background:#2C4054;color:white;text-align:left}th,td{border:1px solid #DCE3E9;padding:7px}tr:nth-child(even){background:#F3F5F8}@media print{body{padding:0}}";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${styles}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

async function fetchItemStock(productId: string) {
  const { data, error } = await db.rpc("get_per_item_stock_export", { p_product_id: productId });
  if (error) {
    throw new Error(
      error.code === "PGRST202" ? "Per-item export needs the Supabase update." : error.message,
    );
  }
  return data as ItemStockExport;
}

type ItemExportDraft = {
  snapshot: ItemStockExport | null;
  actualInput: string;
  error: string;
};

const emptyItemDraft: ItemExportDraft = { snapshot: null, actualInput: "", error: "" };

function ItemExportEntry({
  product,
  draft,
  exporting,
  update,
}: {
  product: Product;
  draft: ItemExportDraft;
  exporting: boolean;
  update: (id: number, changes: Partial<ItemExportDraft>) => void;
}) {
  const [retry, setRetry] = useState(0);
  const { snapshot, actualInput, error } = draft;
  const productId = product.id;
  const recorded = snapshot?.recordedKg ?? null;
  const actual = parseActualKg(actualInput);
  const difference =
    recorded !== null && actual !== null ? stockDifference(recorded, actual) : null;

  useEffect(() => {
    let active = true;
    update(productId, { snapshot: null, error: "" });
    fetchItemStock(String(productId))
      .then((snapshot) => {
        if (active) update(productId, { snapshot });
      })
      .catch((error) => {
        if (active) update(productId, { error: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [productId, retry, update]);

  return (
    <section className="item-export-entry" aria-label={product.name}>
      <h3>{product.name}</h3>
      {error ? (
        <p className="item-export-note" role="alert">
          {error}{" "}
          <button
            className="item-export-retry"
            type="button"
            disabled={exporting}
            onClick={() => setRetry((attempt) => attempt + 1)}
          >
            Retry
          </button>
        </p>
      ) : snapshot ? (
        <div className="item-export-summary">
          <p>
            {snapshot.restockAt
              ? `Last restock ${formatDate(snapshot.restockAt)} · +${kg(snapshot.restockKg)}`
              : "No restock recorded."}
          </p>
          <dl>
            {snapshot.restockAt && (
              <>
                <div>
                  <dt>Before restock</dt>
                  <dd>{kg(snapshot.beforeRestockKg)}</dd>
                </div>
                <div>
                  <dt>After restock</dt>
                  <dd>{kg(snapshot.afterRestockKg)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Recorded stock now</dt>
              <dd>{kg(recorded)}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <p className="item-export-note" role="status">
          Loading item stock…
        </p>
      )}
      <label className="form-field">
        <span>Actual stock on hand (kg)</span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          max="999999999.9999"
          step="0.0001"
          value={actualInput}
          disabled={exporting || recorded === null}
          placeholder="e.g. 10"
          onChange={(event) => update(productId, { actualInput: event.target.value })}
        />
      </label>
      {snapshot && recorded === null && (
        <p className="item-export-note">Recorded stock is unavailable for this item.</p>
      )}
      {actualInput && actual === null && (
        <p className="item-export-note" role="alert">
          Enter 0 or more, with up to 4 decimal places.
        </p>
      )}
      {difference !== null && (
        <p className={`item-export-difference${difference > 0 ? " shortage" : ""}`} role="status">
          {describeDifference(difference)}
        </p>
      )}
    </section>
  );
}

function ExportForm({
  products,
  onClose,
  notify,
}: {
  products?: Product[];
  onClose: () => void;
  notify: (message: string, ok?: boolean) => void;
}) {
  const [endDate, setEndDate] = useState(() => storeDate(new Date()));
  const [startDate, setStartDate] = useState(() => shiftCalendarDate(endDate, -30));
  const [exporting, setExporting] = useState(false);
  const [perItem, setPerItem] = useState(false);
  const [selection, setSelection] = useState<number[] | null>(null);
  const [drafts, setDrafts] = useState<Record<number, ItemExportDraft>>({});
  const defaultSelection = products?.[0] ? [products[0].id] : [];
  const selectedIds = selection ?? defaultSelection;
  const selected = (products ?? []).filter((product) => selectedIds.includes(product.id));
  const ready = selected.flatMap(({ id, name }) => {
    const draft = drafts[id];
    const actual = parseActualKg(draft?.actualInput ?? "");
    if (!draft?.snapshot || draft.snapshot.recordedKg === null || draft.error || actual === null)
      return [];
    return [{ id, name, actual, snapshot: draft.snapshot }];
  });
  const canExportItems = selected.length > 0 && ready.length === selected.length;

  const updateDraft = useCallback((id: number, changes: Partial<ItemExportDraft>) => {
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] ?? emptyItemDraft), ...changes },
    }));
  }, []);

  function selectItem(id: number, checked: boolean) {
    setSelection(checked ? [...selectedIds, id] : selectedIds.filter((item) => item !== id));
    if (!checked) updateDraft(id, emptyItemDraft);
  }

  async function exportFile(format: "Excel" | "PDF") {
    if (perItem) {
      if (!canExportItems) return;
    } else if (!startDate || !endDate || startDate > endDate) {
      notify("Select a valid date range.", false);
      return;
    }

    // Open the print window synchronously so pop-up blockers allow it.
    const reportWindow = format === "PDF" ? window.open("", "_blank") : null;
    if (format === "PDF" && !reportWindow) {
      notify("The PDF print window could not be opened. Please allow pop-ups.", false);
      return;
    }

    setExporting(true);
    try {
      let filename = `smartpos-activity-${startDate}-to-${endDate}`;
      let markup = "";
      let workbook: Blob | undefined;
      if (perItem) {
        const fresh = await Promise.all(
          ready.map(async (item) => {
            try {
              return { ...item, latest: await fetchItemStock(String(item.id)) };
            } catch (error) {
              throw new Error(`Couldn’t check ${item.name}. ${errorMessage(error)}`);
            }
          }),
        );
        const changed = fresh.filter(({ snapshot, latest }) => !sameStockReport(snapshot, latest));
        if (changed.length) {
          for (const item of changed) updateDraft(item.id, { snapshot: item.latest });
          reportWindow?.close();
          notify("Stock changed. Check the updated numbers before exporting.", false);
          return;
        }
        const reports = fresh.map(({ latest, actual }) => createItemStockReport(latest, actual));
        if (format === "Excel") {
          const { itemStockWorkbook } = await import("./itemStockWorkbook");
          workbook = await itemStockWorkbook(reports);
        } else {
          markup = itemStockPdfMarkup(reports);
        }
        const first = reports[0].snapshot;
        const name = first.productName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        filename = `smartpos-stock-${reports.length === 1 ? name || "item" : "items"}-${storeDate(first.checkedAt)}`;
      } else {
        const data = await getExportData(startDate, endDate);
        markup = exportReportMarkup(data, startDate, endDate, format === "Excel");
      }
      if (format === "Excel") {
        const url = URL.createObjectURL(
          workbook ?? new Blob([markup], { type: "application/vnd.ms-excel;charset=utf-8" }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${filename}.${workbook ? "xlsx" : "xls"}`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        onClose();
        notify(perItem ? "Stock report was exported to Excel." : "Activity was exported to Excel.");
        return;
      }
      if (reportWindow) {
        reportWindow.document.write(markup);
        reportWindow.document.close();
        reportWindow.focus();
        window.setTimeout(() => reportWindow.print(), 250);
      }
      onClose();
      notify(
        perItem
          ? "Stock report is ready to print or save as PDF."
          : `PDF export prepared for ${startDate} to ${endDate}.`,
      );
    } catch (error) {
      reportWindow?.close();
      notify(`Export failed. ${errorMessage(error)}`, false);
    } finally {
      setExporting(false);
    }
  }

  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <ModalHeader
        title="Export Activity"
        description={
          perItem
            ? "Select items and enter the kilos you have on hand for each."
            : "Choose a date range. The export includes sales history and inventory adjustments."
        }
      />
      {products && (
        <label className="per-item-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={perItem}
            disabled={exporting}
            onChange={(event) => setPerItem(event.target.checked)}
          />
          <span>Per item</span>
        </label>
      )}
      {perItem ? (
        <>
          <fieldset className="item-export-picker">
            <legend>Items to export</legend>
            <div className="item-export-options">
              {(products ?? []).map((product) => (
                <label key={product.id}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(product.id)}
                    disabled={exporting}
                    onChange={(event) => selectItem(product.id, event.target.checked)}
                  />
                  <span>{product.name}</span>
                </label>
              ))}
            </div>
            {!products?.length && <p className="item-export-note">Add an item first.</p>}
          </fieldset>
          <div className="item-export-entries">
            {selected.map((product) => (
              <ItemExportEntry
                key={product.id}
                product={product}
                draft={drafts[product.id] ?? emptyItemDraft}
                exporting={exporting}
                update={updateDraft}
              />
            ))}
          </div>
          {selected.length > 0 && (
            <p className="item-export-note">Export once sales and stock changes are synced.</p>
          )}
        </>
      ) : (
        <div className="form-row">
          <label className="form-field">
            <span>From</span>
            <input
              type="date"
              required
              value={startDate}
              max={endDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
          <label className="form-field">
            <span>To</span>
            <input
              type="date"
              required
              value={endDate}
              min={startDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </label>
        </div>
      )}
      <div className="modal-actions export-actions">
        <button className="cancel-button" onClick={onClose} type="button">
          Cancel
        </button>
        <button
          className="primary-button"
          onClick={() => exportFile("Excel")}
          type="button"
          disabled={exporting || (perItem && !canExportItems)}
        >
          Excel
        </button>
        <button
          className="primary-button"
          onClick={() => exportFile("PDF")}
          type="button"
          disabled={exporting || (perItem && !canExportItems)}
        >
          PDF
        </button>
      </div>
    </form>
  );
}

function ModalActions({
  onClose,
  submit,
  icon,
  busy = false,
}: {
  onClose: () => void;
  submit: string;
  icon: IconName;
  busy?: boolean;
}) {
  return (
    <div className="modal-actions">
      <button type="button" className="cancel-button" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className="primary-button" disabled={busy}>
        <Icon name={icon} size={16} />
        {submit}
      </button>
    </div>
  );
}

function Footer() {
  return <footer>© 2026 SmartPOS by Monforge</footer>;
}



