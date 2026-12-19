import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { HeroBanner } from '../../types';
import { isValidImageSource, validateImageFile } from '../../utils/images';

interface HeroBannersSectionProps {
  banners: HeroBanner[];
  onAddBanner: (
    banner: Omit<HeroBanner, 'id' | 'order' | 'updatedAt'>
  ) => { ok: boolean; error?: string };
  onUpdateBanner: (
    id: string,
    updates: Partial<Omit<HeroBanner, 'id' | 'updatedAt'>>
  ) => { ok: boolean; error?: string };
  onDeleteBanner: (id: string) => void;
  onReorderBanners: (fromIndex: number, toIndex: number) => void;
  onResetBanners: () => void;
}

interface BannerDraft {
  imageUrl: string;
  eyebrow: string;
  heading: string;
  description: string;
  primaryButtonText: string;
  primaryButtonLink: string;
  secondaryButtonText: string;
  secondaryButtonLink: string;
}

const EMPTY_DRAFT: BannerDraft = {
  imageUrl: '',
  eyebrow: '',
  heading: '',
  description: '',
  primaryButtonText: 'Shop Now',
  primaryButtonLink: '/products',
  secondaryButtonText: 'Explore Products',
  secondaryButtonLink: '/products',
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read file.'));
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function HeroBannersSection({
  banners,
  onAddBanner,
  onUpdateBanner,
  onDeleteBanner,
  onReorderBanners,
  onResetBanners,
}: HeroBannersSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BannerDraft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const openAdd = () => {
    setEditingBannerId(null);
    setDraft(EMPTY_DRAFT);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (banner: HeroBanner) => {
    setEditingBannerId(banner.id);
    setDraft({
      imageUrl: banner.imageUrl,
      eyebrow: banner.eyebrow ?? '',
      heading: banner.heading,
      description: banner.description,
      primaryButtonText: banner.primaryButtonText,
      primaryButtonLink: banner.primaryButtonLink,
      secondaryButtonText: banner.secondaryButtonText ?? '',
      secondaryButtonLink: banner.secondaryButtonLink ?? '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const check = validateImageFile(file);
    if (!check.valid) {
      setFormError(check.error ?? 'Invalid image file.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setDraft((prev) => ({ ...prev, imageUrl: dataUrl }));
      setFormError(null);
    } catch {
      setFormError('Could not read the selected image file.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const imageUrl = draft.imageUrl.trim();
    const heading = draft.heading.trim();
    const description = draft.description.trim();
    const primaryButtonText = draft.primaryButtonText.trim() || 'Shop Now';
    const primaryButtonLink = draft.primaryButtonLink.trim() || '/products';

    if (!imageUrl || !isValidImageSource(imageUrl)) {
      setFormError('Please upload a banner image or provide a valid image URL.');
      return;
    }
    if (heading.length < 3) {
      setFormError('Banner heading must be at least 3 characters.');
      return;
    }
    if (description.length < 6) {
      setFormError('Banner description must be at least 6 characters.');
      return;
    }

    const payload = {
      imageUrl,
      eyebrow: draft.eyebrow.trim() || undefined,
      heading,
      description,
      primaryButtonText,
      primaryButtonLink,
      secondaryButtonText: draft.secondaryButtonText.trim() || undefined,
      secondaryButtonLink: draft.secondaryButtonLink.trim() || undefined,
    };

    const result = editingBannerId
      ? onUpdateBanner(editingBannerId, payload)
      : onAddBanner(payload);

    if (!result.ok) {
      setFormError(result.error ?? 'Failed to save hero banner.');
      return;
    }

    setFormOpen(false);
    setEditingBannerId(null);
    setDraft(EMPTY_DRAFT);
    setFormError(null);
  };

  return (
    <section className="space-y-5 bt-admin-fade">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-slate-600">
            Manage homepage hero slider banners, display order, call-to-action text, and target links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmResetOpen ? (
            <div className="inline-flex items-center gap-2 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg text-xs">
              <span className="text-amber-900 font-medium">Restore default banners?</span>
              <button
                type="button"
                onClick={() => {
                  onResetBanners();
                  setConfirmResetOpen(false);
                }}
                className="px-2 py-1 bg-amber-700 text-white font-semibold rounded cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="px-2 py-1 bg-white border border-slate-300 text-slate-700 rounded cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Restore Defaults</span>
            </button>
          )}

          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Hero Banner</span>
          </button>
        </div>
      </div>

      {/* Banner Add/Edit Inline Panel */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5 shadow-sm bt-modal-enter"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-base font-display font-bold text-[#0B1528]">
              {editingBannerId ? 'Edit Hero Banner' : 'Add New Hero Banner'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              aria-label="Close banner form"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 space-y-2.5">
              <div className="aspect-[16/10] rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center">
                {draft.imageUrl ? (
                  <img
                    src={draft.imageUrl}
                    alt="Hero banner preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-center text-slate-400 p-4 space-y-1">
                    <ImagePlus className="w-7 h-7 mx-auto" aria-hidden="true" />
                    <div className="text-xs">Banner preview</div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B1528] bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload Banner Image</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => void handleUploadImage(e)}
                    className="sr-only"
                  />
                </label>
                <span className="text-[11px] text-slate-500">JPG, PNG, WebP or GIF (max 1.2 MB)</span>
              </div>

              <input
                type="text"
                value={draft.imageUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, imageUrl: e.target.value }))}
                placeholder="Or paste image URL / path..."
                aria-label="Hero banner image URL"
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Eyebrow Label <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={draft.eyebrow}
                  onChange={(e) => setDraft((prev) => ({ ...prev, eyebrow: e.target.value }))}
                  placeholder="e.g. Mulund West, Mumbai"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Heading <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={draft.heading}
                  onChange={(e) => setDraft((prev) => ({ ...prev, heading: e.target.value }))}
                  placeholder="e.g. Quality Computing Solutions for Every Need."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={2}
                  value={draft.description}
                  onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Short supporting message for this hero slide..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Primary Button Text
                </label>
                <input
                  type="text"
                  value={draft.primaryButtonText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, primaryButtonText: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Primary Button Link
                </label>
                <input
                  type="text"
                  value={draft.primaryButtonLink}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, primaryButtonLink: e.target.value }))
                  }
                  placeholder="/products"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Secondary Button Text
                </label>
                <input
                  type="text"
                  value={draft.secondaryButtonText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, secondaryButtonText: e.target.value }))
                  }
                  placeholder="Explore Products"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Secondary Button Link
                </label>
                <input
                  type="text"
                  value={draft.secondaryButtonLink}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, secondaryButtonLink: e.target.value }))
                  }
                  placeholder="/products?category=Laptops"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg cursor-pointer"
            >
              {editingBannerId ? 'Save Banner Changes' : 'Add Banner'}
            </button>
          </div>
        </form>
      )}

      {/* Banners List */}
      <div className="space-y-3">
        {banners.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm text-slate-600">No hero banners configured.</p>
            <button
              type="button"
              onClick={onResetBanners}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              Restore default hero banners
            </button>
          </div>
        ) : (
          banners.map((banner, idx) => (
            <div
              key={banner.id}
              className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row gap-4 items-start md:items-center"
            >
              <div className="w-full md:w-44 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0 relative">
                <img
                  src={banner.imageUrl}
                  alt={banner.heading}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#0B1528]/85 text-white rounded">
                  Slide #{idx + 1}
                </span>
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                {banner.eyebrow && (
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#2563EB]">
                    {banner.eyebrow}
                  </div>
                )}
                <h3 className="text-base font-display font-bold text-[#0B1528] leading-snug">
                  {banner.heading}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 line-clamp-2">
                  {banner.description}
                </p>
                <div className="flex flex-wrap gap-3 pt-1 text-[11px] font-mono text-slate-500">
                  <span>
                    CTA 1: <strong className="text-slate-700">{banner.primaryButtonText}</strong> →{' '}
                    {banner.primaryButtonLink}
                  </span>
                  {banner.secondaryButtonText && (
                    <span>
                      CTA 2: <strong className="text-slate-700">{banner.secondaryButtonText}</strong>{' '}
                      → {banner.secondaryButtonLink || '/products'}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 self-end md:self-center">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => onReorderBanners(idx, idx - 1)}
                  aria-label={`Move banner ${idx + 1} up`}
                  className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={idx === banners.length - 1}
                  onClick={() => onReorderBanners(idx, idx + 1)}
                  aria-label={`Move banner ${idx + 1} down`}
                  className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(banner)}
                  aria-label={`Edit banner ${idx + 1}`}
                  className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-[#2563EB] hover:bg-slate-100 cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>

                {confirmDeleteId === banner.id ? (
                  <div className="inline-flex items-center gap-1 ml-1">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteBanner(banner.id);
                        setConfirmDeleteId(null);
                      }}
                      className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1 text-xs text-slate-600 bg-slate-100 rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={banners.length <= 1}
                    onClick={() => setConfirmDeleteId(banner.id)}
                    aria-label={`Delete banner ${idx + 1}`}
                    title={banners.length <= 1 ? 'At least one hero banner must remain' : 'Delete banner'}
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
