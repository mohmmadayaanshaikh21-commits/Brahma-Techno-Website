import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { BUSINESS_CONFIG, BUSINESS_OWNERS } from '../config/businessConfig';
import { SEED_ENQUIRIES, SEED_HERO_BANNERS, SEED_PRODUCTS } from '../data/seedData';
import type {
  AdminSessionMeta,
  AdminUser,
  CartItem,
  CategoryItem,
  ContactSubmission,
  EditableBusinessInfo,
  Enquiry,
  EnquiryStatus,
  HeroBanner,
  Product,
} from '../types';
import {
  countProductsInCategory,
  DEFAULT_ADMIN_CATEGORIES,
  normalizeCategoryForDisplay,
} from '../utils/catalog';
import {
  evaluateAddToCart,
  evaluateUpdateCartQuantity,
  revalidateCartAgainstProducts,
} from '../utils/cart';
import {
  getProductImages,
  moveItemInArray,
  syncProductImageFields,
} from '../utils/images';
import { generateId } from '../utils/formatters';

const STORAGE_KEYS = {
  PRODUCTS: 'brahma_techno_products_v1',
  CART: 'brahma_techno_cart_v1',
  ENQUIRIES: 'brahma_techno_enquiries_v1',
  CONTACTS: 'brahma_techno_contacts_v1',
  CATEGORIES: 'brahma_techno_categories_v1',
  BUSINESS_INFO: 'brahma_techno_business_info_v1',
  HERO_BANNERS: 'brahma_techno_hero_banners_v1',
} as const;

export const DEFAULT_EDITABLE_BUSINESS_INFO: EditableBusinessInfo = {
  businessName: BUSINESS_CONFIG.businessName,
  businessType: BUSINESS_CONFIG.businessType,
  tagline: BUSINESS_CONFIG.tagline,
  email: BUSINESS_CONFIG.email,
  address: BUSINESS_CONFIG.address,
  shortLocation: BUSINESS_CONFIG.shortLocation,
  owners: BUSINESS_OWNERS.map((o) => ({ ...o })),
};

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage<T>(key: string, value: T): { ok: boolean; error?: string } {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Unable to save to browser storage. Storage quota may be exceeded.';
    return { ok: false, error: message };
  }
}

async function adminApiFetch<T>(
  url: string,
  options?: { method?: string; body?: unknown }
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const res = await fetch(url, {
      method: options?.method ?? 'GET',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error || `Request failed (${res.status})`,
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach authentication server. Please try again.',
    };
  }
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'info' | 'error';
}

export type AdminAuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface CartActionResult {
  ok: boolean;
  addedQty?: number;
  nextQty?: number;
  clamped?: boolean;
  removed?: boolean;
  reason?: 'ok' | 'clamped' | 'max_reached' | 'out_of_stock' | 'not_found';
  message?: string;
}

interface StoreContextValue {
  products: Product[];
  categories: CategoryItem[];
  heroBanners: HeroBanner[];
  cart: CartItem[];
  enquiries: Enquiry[];
  contactSubmissions: ContactSubmission[];
  businessInfo: EditableBusinessInfo;
  adminAuthStatus: AdminAuthStatus;
  adminSetupRequired: boolean;
  adminAuthMode: 'env' | 'account';
  adminDefaultEmailHint?: string;
  adminUser: AdminUser | null;
  adminSession: AdminSessionMeta | null;
  storageError: string | null;
  toast: ToastMessage | null;
  cartCount: number;
  clearToast: () => void;
  showToast: (text: string, tone?: 'success' | 'info' | 'error') => void;
  addToCart: (productId: string, quantity?: number) => CartActionResult;
  updateCartQuantity: (productId: string, quantity: number) => CartActionResult;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  createEnquiry: (input: {
    customerName: string;
    mobileNumber: string;
    customerEmail?: string;
    notes?: string;
    assignedOwner?: string;
    items: Enquiry['items'];
    estimatedTotal: number;
  }) => Enquiry;
  updateEnquiryStatus: (enquiryId: string, status: EnquiryStatus) => void;
  updateEnquiryDetails: (
    enquiryId: string,
    updates: {
      status?: EnquiryStatus;
      internalNotes?: string;
      assignedOwner?: string;
      customerEmail?: string;
    }
  ) => void;
  deleteEnquiry: (enquiryId: string) => void;
  deleteContactSubmission: (contactId: string) => void;
  addProduct: (
    product: Omit<Product, 'id' | 'updatedAt'>
  ) => { ok: boolean; product?: Product; error?: string };
  updateProduct: (
    id: string,
    updates: Omit<Product, 'id' | 'updatedAt'>
  ) => { ok: boolean; error?: string };
  deleteProduct: (id: string) => void;
  resetDemoCatalog: () => void;
  addCategory: (input: {
    name: string;
    description: string;
  }) => { ok: boolean; category?: CategoryItem; error?: string };
  updateCategory: (
    id: string,
    input: { name: string; description: string }
  ) => { ok: boolean; error?: string };
  deleteCategory: (id: string) => { ok: boolean; error?: string };
  updateBusinessInfo: (next: EditableBusinessInfo) => { ok: boolean; error?: string };
  resetBusinessInfoToDefaults: () => void;
  addHeroBanner: (
    banner: Omit<HeroBanner, 'id' | 'order' | 'updatedAt'>
  ) => { ok: boolean; banner?: HeroBanner; error?: string };
  updateHeroBanner: (
    id: string,
    updates: Partial<Omit<HeroBanner, 'id' | 'updatedAt'>>
  ) => { ok: boolean; error?: string };
  deleteHeroBanner: (id: string) => void;
  reorderHeroBanners: (fromIndex: number, toIndex: number) => void;
  resetHeroBanners: () => void;
  submitContactForm: (data: Omit<ContactSubmission, 'id' | 'createdAt'>) => ContactSubmission;
  refreshAdminSession: () => Promise<void>;
  setupInitialAdmin: (input: {
    name: string;
    email: string;
    password: string;
    rememberMe: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  loginAdmin: (input: {
    email: string;
    password: string;
    rememberMe: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  logoutAdmin: () => Promise<void>;
  changeAdminPassword: (input: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateAdminProfile: (input: {
    name: string;
    email: string;
    sessionHours: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  revokeAllAdminSessions: () => Promise<{ ok: boolean; error?: string }>;
}

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

interface SessionResponse {
  authenticated: boolean;
  setupRequired: boolean;
  authMode?: 'env' | 'account';
  defaultEmailHint?: string;
  user: AdminUser | null;
  session: AdminSessionMeta | null;
}

function normalizeStoredProduct(product: Product): Product {
  const synced = syncProductImageFields(getProductImages(product));
  return {
    ...product,
    image: synced.image || product.image,
    additionalImages: synced.additionalImages,
    images: synced.images.length > 0 ? synced.images : product.image ? [product.image] : [],
  };
}

function normalizeStoredBanners(raw: unknown): HeroBanner[] {
  if (!Array.isArray(raw) || raw.length === 0) return SEED_HERO_BANNERS;
  const cleaned = raw
    .filter(
      (b): b is HeroBanner =>
        Boolean(b && typeof b === 'object' && typeof (b as HeroBanner).id === 'string' && typeof (b as HeroBanner).imageUrl === 'string')
    )
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((b, idx) => ({ ...b, order: idx }));
  return cleaned.length > 0 ? cleaned : SEED_HERO_BANNERS;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [products, setProducts] = useState<Product[]>(() => {
    const loaded = safeReadStorage<Product[]>(STORAGE_KEYS.PRODUCTS, SEED_PRODUCTS);
    return Array.isArray(loaded) && loaded.length > 0
      ? loaded.map(normalizeStoredProduct)
      : SEED_PRODUCTS.map(normalizeStoredProduct);
  });
  const [categories, setCategories] = useState<CategoryItem[]>(() =>
    safeReadStorage<CategoryItem[]>(STORAGE_KEYS.CATEGORIES, DEFAULT_ADMIN_CATEGORIES)
  );
  const [heroBanners, setHeroBanners] = useState<HeroBanner[]>(() => {
    const loaded = safeReadStorage<unknown>(STORAGE_KEYS.HERO_BANNERS, SEED_HERO_BANNERS);
    return normalizeStoredBanners(loaded);
  });
  const [cart, setCart] = useState<CartItem[]>(() =>
    safeReadStorage<CartItem[]>(STORAGE_KEYS.CART, [])
  );
  const [enquiries, setEnquiries] = useState<Enquiry[]>(() =>
    safeReadStorage<Enquiry[]>(STORAGE_KEYS.ENQUIRIES, SEED_ENQUIRIES)
  );
  const [contactSubmissions, setContactSubmissions] = useState<ContactSubmission[]>(() =>
    safeReadStorage<ContactSubmission[]>(STORAGE_KEYS.CONTACTS, [])
  );
  const [businessInfo, setBusinessInfo] = useState<EditableBusinessInfo>(() =>
    safeReadStorage<EditableBusinessInfo>(
      STORAGE_KEYS.BUSINESS_INFO,
      DEFAULT_EDITABLE_BUSINESS_INFO
    )
  );

  const [adminAuthStatus, setAdminAuthStatus] = useState<AdminAuthStatus>('loading');
  const [adminSetupRequired, setAdminSetupRequired] = useState(false);
  const [adminAuthMode, setAdminAuthMode] = useState<'env' | 'account'>('account');
  const [adminDefaultEmailHint, setAdminDefaultEmailHint] = useState<string | undefined>(undefined);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [adminSession, setAdminSession] = useState<AdminSessionMeta | null>(null);

  const [storageError, setStorageError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((text: string, tone: 'success' | 'info' | 'error' = 'success') => {
    setToast({ id: generateId('TST'), text, tone });
  }, []);

  const clearToast = useCallback(() => {
    setToast(null);
  }, []);

  const refreshAdminSession = useCallback(async () => {
    const res = await adminApiFetch<SessionResponse>('/api/admin/auth/session');
    if (res.ok && res.data) {
      setAdminSetupRequired(Boolean(res.data.setupRequired));
      setAdminAuthMode(res.data.authMode ?? 'account');
      setAdminDefaultEmailHint(res.data.defaultEmailHint);
      if (res.data.authenticated && res.data.user) {
        setAdminUser(res.data.user);
        setAdminSession(res.data.session);
        setAdminAuthStatus('authenticated');
      } else {
        setAdminUser(null);
        setAdminSession(null);
        setAdminAuthStatus('unauthenticated');
      }
      return;
    }
    setAdminUser(null);
    setAdminSession(null);
    setAdminAuthStatus('unauthenticated');
  }, []);

  useEffect(() => {
    void refreshAdminSession();
  }, [refreshAdminSession]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const res = safeWriteStorage(STORAGE_KEYS.PRODUCTS, products);
    if (!res.ok && res.error) setStorageError(res.error);
  }, [products]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.CATEGORIES, categories);
  }, [categories]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.CART, cart);
  }, [cart]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.ENQUIRIES, enquiries);
  }, [enquiries]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.CONTACTS, contactSubmissions);
  }, [contactSubmissions]);

  useEffect(() => {
    const res = safeWriteStorage(STORAGE_KEYS.HERO_BANNERS, heroBanners);
    if (!res.ok && res.error) setStorageError(res.error);
  }, [heroBanners]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.BUSINESS_INFO, businessInfo);
  }, [businessInfo]);

  useEffect(() => {
    setCart((prev) => {
      const check = revalidateCartAgainstProducts(prev, products);
      return check.changed ? check.nextCart : prev;
    });
    // Only revalidate on product catalog updates
  }, [products]);

  const addToCart = useCallback(
    (productId: string, quantity = 1): CartActionResult => {
      const targetProduct = products.find((p) => p.id === productId);
      if (!targetProduct) {
        return { ok: false, reason: 'not_found', message: 'Product not found.' };
      }

      const existingQty = cart.find((item) => item.productId === productId)?.quantity ?? 0;
      const evaluation = evaluateAddToCart(targetProduct, existingQty, quantity);

      if (!evaluation.allowed) {
        showToast(evaluation.message, evaluation.reason === 'out_of_stock' ? 'error' : 'info');
        return {
          ok: false,
          addedQty: 0,
          nextQty: evaluation.nextQty,
          clamped: false,
          reason: evaluation.reason,
          message: evaluation.message,
        };
      }

      setCart((prev) => {
        const currentQty = prev.find((item) => item.productId === productId)?.quantity ?? 0;
        const freshEval = evaluateAddToCart(targetProduct, currentQty, quantity);
        if (!freshEval.allowed) return prev;
        const exists = prev.some((item) => item.productId === productId);
        if (exists) {
          return prev.map((item) =>
            item.productId === productId ? { ...item, quantity: freshEval.nextQty } : item
          );
        }
        return [...prev, { productId, quantity: freshEval.nextQty }];
      });

      showToast(evaluation.message, evaluation.clamped ? 'info' : 'success');
      return {
        ok: true,
        addedQty: evaluation.addedQty,
        nextQty: evaluation.nextQty,
        clamped: evaluation.clamped,
        reason: evaluation.reason,
        message: evaluation.message,
      };
    },
    [cart, products, showToast]
  );

  const updateCartQuantity = useCallback(
    (productId: string, quantity: number): CartActionResult => {
      const targetProduct = products.find((p) => p.id === productId);
      if (!targetProduct) {
        setCart((prev) => prev.filter((item) => item.productId !== productId));
        return { ok: false, removed: true, reason: 'not_found', message: 'Product not found.' };
      }

      const evaluation = evaluateUpdateCartQuantity(targetProduct, quantity);
      if (evaluation.removed) {
        setCart((prev) => prev.filter((item) => item.productId !== productId));
        if (evaluation.message) showToast(evaluation.message, 'info');
        return {
          ok: !evaluation.clamped,
          nextQty: 0,
          removed: true,
          clamped: evaluation.clamped,
          message: evaluation.message,
        };
      }

      setCart((prev) =>
        prev.map((item) =>
          item.productId === productId ? { ...item, quantity: evaluation.nextQty } : item
        )
      );

      if (evaluation.clamped && evaluation.message) {
        showToast(evaluation.message, 'info');
      }

      return {
        ok: true,
        nextQty: evaluation.nextQty,
        removed: false,
        clamped: evaluation.clamped,
        message: evaluation.message,
      };
    },
    [products, showToast]
  );

  const removeFromCart = useCallback(
    (productId: string) => {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      showToast('Removed item from enquiry cart.', 'info');
    },
    [showToast]
  );

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const createEnquiry = useCallback(
    (input: {
      customerName: string;
      mobileNumber: string;
      customerEmail?: string;
      notes?: string;
      assignedOwner?: string;
      items: Enquiry['items'];
      estimatedTotal: number;
    }): Enquiry => {
      const nowIso = new Date().toISOString();
      const newEnquiry: Enquiry = {
        id: generateId('ENQ'),
        customerName: input.customerName.trim(),
        mobileNumber: input.mobileNumber.trim(),
        customerEmail: input.customerEmail?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        assignedOwner: input.assignedOwner?.trim() || undefined,
        items: input.items,
        estimatedTotal: input.estimatedTotal,
        status: 'New',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setEnquiries((prev) => [newEnquiry, ...prev]);
      return newEnquiry;
    },
    []
  );

  const updateEnquiryStatus = useCallback(
    (enquiryId: string, status: EnquiryStatus) => {
      setEnquiries((prev) =>
        prev.map((enq) =>
          enq.id === enquiryId ? { ...enq, status, updatedAt: new Date().toISOString() } : enq
        )
      );
      showToast(`Enquiry ${enquiryId} marked as ${status}.`, 'success');
    },
    [showToast]
  );

  const updateEnquiryDetails = useCallback(
    (
      enquiryId: string,
      updates: {
        status?: EnquiryStatus;
        internalNotes?: string;
        assignedOwner?: string;
        customerEmail?: string;
      }
    ) => {
      setEnquiries((prev) =>
        prev.map((enq) =>
          enq.id === enquiryId
            ? {
                ...enq,
                ...updates,
                updatedAt: new Date().toISOString(),
              }
            : enq
        )
      );
      showToast(`Updated enquiry ${enquiryId}.`, 'success');
    },
    [showToast]
  );

  const deleteEnquiry = useCallback(
    (enquiryId: string) => {
      setEnquiries((prev) => prev.filter((enq) => enq.id !== enquiryId));
      showToast(`Deleted enquiry ${enquiryId}.`, 'info');
    },
    [showToast]
  );

  const deleteContactSubmission = useCallback(
    (contactId: string) => {
      setContactSubmissions((prev) => prev.filter((msg) => msg.id !== contactId));
      showToast('Removed contact submission.', 'info');
    },
    [showToast]
  );

  const addProduct = useCallback(
    (productData: Omit<Product, 'id' | 'updatedAt'>) => {
      const syncedImages = syncProductImageFields(getProductImages(productData));
      const newProduct: Product = {
        ...productData,
        image: syncedImages.image,
        additionalImages: syncedImages.additionalImages,
        images: syncedImages.images,
        isDemo: productData.isDemo ?? false,
        id: generateId('PROD').toLowerCase(),
        updatedAt: new Date().toISOString(),
      };
      const nextProducts = [newProduct, ...products];
      const storageCheck = safeWriteStorage(STORAGE_KEYS.PRODUCTS, nextProducts);
      if (!storageCheck.ok) {
        return {
          ok: false,
          error:
            storageCheck.error ||
            'Image or payload too large for LocalStorage. Try smaller images.',
        };
      }
      setProducts(nextProducts);
      showToast(`Added "${newProduct.name}" to catalog.`, 'success');
      return { ok: true, product: newProduct };
    },
    [products, showToast]
  );

  const updateProduct = useCallback(
    (id: string, updates: Omit<Product, 'id' | 'updatedAt'>) => {
      const syncedImages = syncProductImageFields(getProductImages(updates));
      const normalizedUpdate: Product = {
        ...updates,
        image: syncedImages.image,
        additionalImages: syncedImages.additionalImages,
        images: syncedImages.images,
        isDemo: updates.isDemo ?? false,
        id,
        updatedAt: new Date().toISOString(),
      };
      const nextProducts = products.map((p) => (p.id === id ? normalizedUpdate : p));
      const storageCheck = safeWriteStorage(STORAGE_KEYS.PRODUCTS, nextProducts);
      if (!storageCheck.ok) {
        return {
          ok: false,
          error:
            storageCheck.error ||
            'Unable to persist product update in LocalStorage.',
        };
      }
      setProducts(nextProducts);
      const reval = revalidateCartAgainstProducts(cart, nextProducts);
      if (reval.changed) {
        setCart(reval.nextCart);
      }
      showToast(
        reval.adjustments.length > 0
          ? `Updated "${updates.name}". ${reval.adjustments[0]}`
          : `Updated "${updates.name}".`,
        'success'
      );
      return { ok: true };
    },
    [cart, products, showToast]
  );

  const deleteProduct = useCallback(
    (id: string) => {
      const target = products.find((p) => p.id === id);
      setProducts((prev) => prev.filter((p) => p.id !== id));
      setCart((prev) => prev.filter((item) => item.productId !== id));
      if (target) {
        showToast(`Deleted "${target.name}".`, 'info');
      }
    },
    [products, showToast]
  );

  const resetDemoCatalog = useCallback(() => {
    setProducts(SEED_PRODUCTS.map(normalizeStoredProduct));
    showToast('Restored default sample catalog.', 'info');
  }, [showToast]);

  const addCategory = useCallback(
    (input: { name: string; description: string }) => {
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        return { ok: false, error: 'Category name must be at least 2 characters.' };
      }
      const duplicate = categories.some(
        (c) => c.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (duplicate) {
        return { ok: false, error: `Category "${trimmedName}" already exists.` };
      }
      const created: CategoryItem = {
        id: generateId('CAT').toLowerCase(),
        name: trimmedName,
        description: input.description.trim(),
        updatedAt: new Date().toISOString(),
      };
      setCategories((prev) => [...prev, created]);
      showToast(`Added category "${created.name}".`, 'success');
      return { ok: true, category: created };
    },
    [categories, showToast]
  );

  const updateCategory = useCallback(
    (id: string, input: { name: string; description: string }) => {
      const existing = categories.find((c) => c.id === id);
      if (!existing) {
        return { ok: false, error: 'Category not found.' };
      }
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        return { ok: false, error: 'Category name must be at least 2 characters.' };
      }
      const duplicate = categories.some(
        (c) => c.id !== id && c.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (duplicate) {
        return { ok: false, error: `Another category named "${trimmedName}" already exists.` };
      }

      const oldNormalized = normalizeCategoryForDisplay(existing.name).toLowerCase();
      setCategories((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                name: trimmedName,
                description: input.description.trim(),
                updatedAt: new Date().toISOString(),
              }
            : c
        )
      );

      if (existing.name !== trimmedName) {
        setProducts((prev) =>
          prev.map((p) =>
            normalizeCategoryForDisplay(p.category).toLowerCase() === oldNormalized
              ? { ...p, category: trimmedName, updatedAt: new Date().toISOString() }
              : p
          )
        );
      }

      showToast(`Updated category "${trimmedName}".`, 'success');
      return { ok: true };
    },
    [categories, showToast]
  );

  const deleteCategory = useCallback(
    (id: string) => {
      const target = categories.find((c) => c.id === id);
      if (!target) {
        return { ok: false, error: 'Category not found.' };
      }
      const usageCount = countProductsInCategory(products, target.name);
      if (usageCount > 0) {
        return {
          ok: false,
          error: `Cannot delete "${target.name}" because ${usageCount} product(s) are currently assigned to it. Reassign or remove those products first.`,
        };
      }
      setCategories((prev) => prev.filter((c) => c.id !== id));
      showToast(`Deleted category "${target.name}".`, 'info');
      return { ok: true };
    },
    [categories, products, showToast]
  );

  const updateBusinessInfo = useCallback(
    (next: EditableBusinessInfo) => {
      const updated: EditableBusinessInfo = {
        ...next,
        updatedAt: new Date().toISOString(),
      };
      const check = safeWriteStorage(STORAGE_KEYS.BUSINESS_INFO, updated);
      if (!check.ok) {
        return { ok: false, error: check.error || 'Failed to save business information.' };
      }
      setBusinessInfo(updated);
      showToast('Business information updated.', 'success');
      return { ok: true };
    },
    [showToast]
  );

  const resetBusinessInfoToDefaults = useCallback(() => {
    setBusinessInfo(DEFAULT_EDITABLE_BUSINESS_INFO);
    showToast('Restored official BRAHMA TECHNO business details.', 'info');
  }, [showToast]);

  const addHeroBanner = useCallback(
    (bannerData: Omit<HeroBanner, 'id' | 'order' | 'updatedAt'>) => {
      const created: HeroBanner = {
        ...bannerData,
        id: generateId('BNR').toLowerCase(),
        order: heroBanners.length,
        updatedAt: new Date().toISOString(),
      };
      const next = [...heroBanners, created];
      const check = safeWriteStorage(STORAGE_KEYS.HERO_BANNERS, next);
      if (!check.ok) {
        return {
          ok: false,
          error: check.error || 'Banner image too large for browser storage.',
        };
      }
      setHeroBanners(next);
      showToast(`Added hero banner "${created.heading}".`, 'success');
      return { ok: true, banner: created };
    },
    [heroBanners, showToast]
  );

  const updateHeroBanner = useCallback(
    (id: string, updates: Partial<Omit<HeroBanner, 'id' | 'updatedAt'>>) => {
      const next = heroBanners
        .map((b) => (b.id === id ? { ...b, ...updates, updatedAt: new Date().toISOString() } : b))
        .sort((a, b) => a.order - b.order)
        .map((b, idx) => ({ ...b, order: idx }));
      const check = safeWriteStorage(STORAGE_KEYS.HERO_BANNERS, next);
      if (!check.ok) {
        return {
          ok: false,
          error: check.error || 'Unable to save hero banner changes.',
        };
      }
      setHeroBanners(next);
      showToast('Hero banner updated.', 'success');
      return { ok: true };
    },
    [heroBanners, showToast]
  );

  const deleteHeroBanner = useCallback(
    (id: string) => {
      const next = heroBanners
        .filter((b) => b.id !== id)
        .map((b, idx) => ({ ...b, order: idx }));
      setHeroBanners(next);
      showToast('Removed hero banner.', 'info');
    },
    [heroBanners, showToast]
  );

  const reorderHeroBanners = useCallback(
    (fromIndex: number, toIndex: number) => {
      setHeroBanners((prev) =>
        moveItemInArray(prev, fromIndex, toIndex).map((b, idx) => ({ ...b, order: idx }))
      );
    },
    []
  );

  const resetHeroBanners = useCallback(() => {
    setHeroBanners(SEED_HERO_BANNERS);
    showToast('Restored default homepage hero banners.', 'info');
  }, [showToast]);

  const submitContactForm = useCallback(
    (data: Omit<ContactSubmission, 'id' | 'createdAt'>): ContactSubmission => {
      const entry: ContactSubmission = {
        ...data,
        id: generateId('MSG'),
        createdAt: new Date().toISOString(),
      };
      setContactSubmissions((prev) => [entry, ...prev]);
      return entry;
    },
    []
  );

  const setupInitialAdmin = useCallback(
    async (input: { name: string; email: string; password: string; rememberMe: boolean }) => {
      const res = await adminApiFetch<{
        ok: boolean;
        user: AdminUser;
        authMode: 'env' | 'account';
        session: AdminSessionMeta;
      }>('/api/admin/auth/setup', {
        method: 'POST',
        body: input,
      });

      if (!res.ok || !res.data?.user) {
        return { ok: false, error: res.error ?? 'Failed to initialize admin account.' };
      }

      setAdminSetupRequired(false);
      setAdminAuthMode(res.data.authMode ?? 'account');
      setAdminUser(res.data.user);
      setAdminSession(res.data.session);
      setAdminAuthStatus('authenticated');
      showToast('Admin account created and signed in.', 'success');
      return { ok: true };
    },
    [showToast]
  );

  const loginAdmin = useCallback(
    async (input: { email: string; password: string; rememberMe: boolean }) => {
      const res = await adminApiFetch<{
        ok: boolean;
        user: AdminUser;
        authMode: 'env' | 'account';
        session: AdminSessionMeta;
      }>('/api/admin/auth/login', {
        method: 'POST',
        body: input,
      });

      if (!res.ok || !res.data?.user) {
        return { ok: false, error: res.error ?? 'Invalid email or password.' };
      }

      setAdminSetupRequired(false);
      setAdminAuthMode(res.data.authMode ?? 'account');
      setAdminUser(res.data.user);
      setAdminSession(res.data.session);
      setAdminAuthStatus('authenticated');
      return { ok: true };
    },
    []
  );

  const logoutAdmin = useCallback(async () => {
    await adminApiFetch('/api/admin/auth/logout', { method: 'POST' });
    setAdminUser(null);
    setAdminSession(null);
    setAdminAuthStatus('unauthenticated');
    showToast('Signed out of Admin Panel.', 'info');
  }, [showToast]);

  const changeAdminPassword = useCallback(
    async (input: { currentPassword: string; newPassword: string }) => {
      const res = await adminApiFetch<{ ok: boolean; session: AdminSessionMeta }>(
        '/api/admin/auth/change-password',
        {
          method: 'POST',
          body: input,
        }
      );
      if (!res.ok) {
        if (res.status === 401) {
          setAdminUser(null);
          setAdminSession(null);
          setAdminAuthStatus('unauthenticated');
        }
        return { ok: false, error: res.error ?? 'Unable to update password.' };
      }
      if (res.data?.session) {
        setAdminSession(res.data.session);
      }
      showToast('Admin password updated securely.', 'success');
      return { ok: true };
    },
    [showToast]
  );

  const updateAdminProfile = useCallback(
    async (input: { name: string; email: string; sessionHours: number }) => {
      const res = await adminApiFetch<{
        ok: boolean;
        user: AdminUser;
        session: AdminSessionMeta;
      }>('/api/admin/auth/profile', {
        method: 'PATCH',
        body: input,
      });
      if (!res.ok || !res.data) {
        if (res.status === 401) {
          setAdminUser(null);
          setAdminSession(null);
          setAdminAuthStatus('unauthenticated');
        }
        return { ok: false, error: res.error ?? 'Unable to update profile.' };
      }
      setAdminUser(res.data.user);
      setAdminSession(res.data.session);
      showToast('Admin profile and session settings saved.', 'success');
      return { ok: true };
    },
    [showToast]
  );

  const revokeAllAdminSessions = useCallback(async () => {
    const res = await adminApiFetch('/api/admin/auth/revoke-sessions', { method: 'POST' });
    if (!res.ok) {
      if (res.status === 401) {
        setAdminUser(null);
        setAdminSession(null);
        setAdminAuthStatus('unauthenticated');
      }
      return { ok: false, error: res.error ?? 'Unable to revoke sessions.' };
    }
    setAdminUser(null);
    setAdminSession(null);
    setAdminAuthStatus('unauthenticated');
    showToast('All active sessions revoked. Please sign in again.', 'info');
    return { ok: true };
  }, [showToast]);

  const cartCount = useMemo(() => {
    const validIds = new Set(products.map((p) => p.id));
    return cart.reduce((sum, item) => (validIds.has(item.productId) ? sum + item.quantity : sum), 0);
  }, [cart, products]);

  const value: StoreContextValue = {
    products,
    categories,
    heroBanners,
    cart,
    enquiries,
    contactSubmissions,
    businessInfo,
    adminAuthStatus,
    adminSetupRequired,
    adminAuthMode,
    adminDefaultEmailHint,
    adminUser,
    adminSession,
    storageError,
    toast,
    cartCount,
    clearToast,
    showToast,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    clearCart,
    createEnquiry,
    updateEnquiryStatus,
    updateEnquiryDetails,
    deleteEnquiry,
    deleteContactSubmission,
    addProduct,
    updateProduct,
    deleteProduct,
    resetDemoCatalog,
    addCategory,
    updateCategory,
    deleteCategory,
    updateBusinessInfo,
    resetBusinessInfoToDefaults,
    addHeroBanner,
    updateHeroBanner,
    deleteHeroBanner,
    reorderHeroBanners,
    resetHeroBanners,
    submitContactForm,
    refreshAdminSession,
    setupInitialAdmin,
    loginAdmin,
    logoutAdmin,
    changeAdminPassword,
    updateAdminProfile,
    revokeAllAdminSessions,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used inside a StoreProvider');
  }
  return ctx;
}
