import { For, Show, createMemo, createSignal } from 'solid-js';
import {
  createTag,
  createTagCategory,
  loadStarterTagPresets,
  renameTag,
  renameTagCategory,
  reorderTagCategories,
  softDeleteTag,
  softDeleteTagCategory,
} from '../db/repository';
import type { Tag, TagCategory } from '../domain/types';
import {
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconEdit,
  IconPlus,
  IconTag,
  IconTrash,
  IconX,
} from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface TagsPageProps {
  categories: TagCategory[];
  tags: Tag[];
}

export function TagsPage(props: TagsPageProps) {
  const toast = useToast();
  const [newCategoryName, setNewCategoryName] = createSignal('');
  const [newTagDrafts, setNewTagDrafts] = createSignal<Record<string, string>>({});
  const [editingCategoryId, setEditingCategoryId] = createSignal<string | null>(null);
  const [editingCategoryName, setEditingCategoryName] = createSignal('');
  const [editingTagId, setEditingTagId] = createSignal<string | null>(null);
  const [editingTagLabel, setEditingTagLabel] = createSignal('');
  const [loadingPresets, setLoadingPresets] = createSignal(false);

  const activeCategories = createMemo(() =>
    props.categories
      .filter((c) => c.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt),
  );

  const tagsByCategory = createMemo(() => {
    const map = new Map<string, Tag[]>();
    for (const t of props.tags) {
      if (t.deletedAt !== null) continue;
      const list = map.get(t.categoryId) ?? [];
      list.push(t);
      map.set(t.categoryId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.label.localeCompare(b.label));
    }
    return map;
  });

  const handleCreateCategory = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName().trim();
    if (!trimmed) return;

    const normalized = trimmed.toLowerCase();
    const duplicate = activeCategories().some(
      (c) => c.name.trim().toLowerCase() === normalized,
    );
    if (duplicate) {
      toast.push({ message: `Category "${trimmed}" already exists` });
      return;
    }

    await createTagCategory(trimmed);
    setNewCategoryName('');
    toast.push({ message: `Created category "${trimmed}"` });
  };

  const handleMoveCategory = async (index: number, delta: -1 | 1) => {
    const list = activeCategories();
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const ids = list.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    await reorderTagCategories(ids);
  };

  const handleSaveCategoryRename = async (id: string) => {
    const trimmed = editingCategoryName().trim();
    if (!trimmed) return;
    await renameTagCategory(id, trimmed);
    setEditingCategoryId(null);
    toast.push({ message: `Renamed category to "${trimmed}"` });
  };

  const handleDeleteCategory = async (cat: TagCategory) => {
    await softDeleteTagCategory(cat.id);
    toast.push({
      message: `Archived category "${cat.name}"`,
      detail: 'Past entries keep their historical tags in timeline and charts.',
    });
  };

  const handleCreateTag = async (e: SubmitEvent, categoryId: string) => {
    e.preventDefault();
    const raw = (newTagDrafts()[categoryId] ?? '').trim();
    if (!raw) return;

    const existing = tagsByCategory().get(categoryId) ?? [];
    if (existing.some((t) => t.label.trim().toLowerCase() === raw.toLowerCase())) {
      toast.push({ message: `Tag "${raw}" already exists in this category` });
      return;
    }

    await createTag(categoryId, raw);
    setNewTagDrafts((prev) => ({ ...prev, [categoryId]: '' }));
  };

  const handleSaveTagRename = async (id: string) => {
    const trimmed = editingTagLabel().trim();
    if (!trimmed) return;
    await renameTag(id, trimmed);
    setEditingTagId(null);
  };

  const handleDeleteTag = async (tag: Tag) => {
    await softDeleteTag(tag.id);
    toast.push({
      message: `Removed "${tag.label}" from pickers`,
      detail: 'Historical entries keep this tag muted.',
    });
  };

  const handleLoadPresets = async () => {
    if (loadingPresets()) return;
    setLoadingPresets(true);
    try {
      const res = await loadStarterTagPresets();
      if (res.categoriesAdded === 0 && res.tagsAdded === 0) {
        toast.push({ message: 'All starter recovery tags are already present' });
      } else {
        toast.push({
          message: 'Loaded starter recovery tags',
          detail: `Added ${res.categoriesAdded} ${res.categoriesAdded === 1 ? 'category' : 'categories'} and ${res.tagsAdded} ${res.tagsAdded === 1 ? 'tag' : 'tags'}.`,
        });
      }
    } finally {
      setLoadingPresets(false);
    }
  };

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Tags &amp; Categories</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Organize multi-select trigger dimensions (e.g., Mood, Trigger, Location, Device).
            Local-only mode starts clean so you define your own vocabulary or load starter tags.
          </p>
        </div>

        <button
          type="button"
          id="load-presets-header-btn"
          disabled={loadingPresets()}
          onClick={handleLoadPresets}
          class="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-border-strong disabled:opacity-50"
        >
          <IconPlus size={14} />
          {loadingPresets() ? 'Loading...' : 'Load starter recovery tags'}
        </button>
      </div>

      <form onSubmit={handleCreateCategory} class="cadence-card flex gap-2.5 rounded-2xl p-4">
        <input
          id="new-category-input"
          type="text"
          placeholder="New category name (e.g., Mood, Trigger, Location, Device)..."
          value={newCategoryName()}
          onInput={(e) => setNewCategoryName(e.currentTarget.value)}
          class="flex-1 rounded-xl border border-border bg-surface-subtle px-3.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={!newCategoryName().trim()}
          class="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-40"
        >
          <IconPlus size={16} />
          Add category
        </button>
      </form>

      <Show
        when={activeCategories().length > 0}
        fallback={
          <div class="cadence-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-raised text-ink-muted">
              <IconTag size={22} />
            </div>
            <h2 class="mt-4 text-base font-semibold text-ink">No tag categories yet</h2>
            <p class="mt-1.5 max-w-md text-sm text-ink-muted">
              Create structured categories above (such as Mood, Trigger, Location, or Device) or
              load curated porn-recovery starter tags in one click.
            </p>
            <button
              type="button"
              id="load-presets-empty-btn"
              disabled={loadingPresets()}
              onClick={handleLoadPresets}
              class="mt-6 inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
            >
              <IconPlus size={16} />
              {loadingPresets() ? 'Loading...' : 'Load starter recovery tags'}
            </button>
          </div>
        }
      >
        <div class="space-y-4">
          <For each={activeCategories()}>
            {(cat, idx) => {
              const catTags = () => tagsByCategory().get(cat.id) ?? [];
              const isEditingCat = () => editingCategoryId() === cat.id;

              return (
                <article class="cadence-card rounded-2xl p-5">
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <Show
                      when={isEditingCat()}
                      fallback={
                        <div class="flex items-center gap-2">
                          <h2 class="text-base font-semibold text-ink">{cat.name}</h2>
                          <span class="rounded-md bg-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ink-faint tabular-nums">
                            {catTags().length}
                          </span>
                        </div>
                      }
                    >
                      <div class="flex flex-1 items-center gap-2">
                        <input
                          type="text"
                          value={editingCategoryName()}
                          onInput={(e) => setEditingCategoryName(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveCategoryRename(cat.id);
                            if (e.key === 'Escape') setEditingCategoryId(null);
                          }}
                          class="max-w-xs flex-1 rounded-lg border border-accent bg-surface-subtle px-3 py-1 text-sm text-ink focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveCategoryRename(cat.id)}
                          class="rounded-lg bg-accent-soft p-1.5 text-accent"
                          aria-label="Save category name"
                        >
                          <IconCheck size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCategoryId(null)}
                          class="rounded-lg p-1.5 text-ink-faint hover:text-ink"
                          aria-label="Cancel rename"
                        >
                          <IconX size={15} />
                        </button>
                      </div>
                    </Show>

                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        title="Move up"
                        aria-label={`Move ${cat.name} up`}
                        disabled={idx() === 0}
                        onClick={() => handleMoveCategory(idx(), -1)}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink disabled:opacity-25"
                      >
                        <IconChevronUp size={15} />
                      </button>
                      <button
                        type="button"
                        title="Move down"
                        aria-label={`Move ${cat.name} down`}
                        disabled={idx() === activeCategories().length - 1}
                        onClick={() => handleMoveCategory(idx(), 1)}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink disabled:opacity-25"
                      >
                        <IconChevronDown size={15} />
                      </button>
                      <button
                        type="button"
                        title="Rename category"
                        aria-label={`Rename ${cat.name}`}
                        onClick={() => {
                          setEditingCategoryId(cat.id);
                          setEditingCategoryName(cat.name);
                        }}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink"
                      >
                        <IconEdit size={15} />
                      </button>
                      <button
                        type="button"
                        title="Delete category"
                        aria-label={`Delete ${cat.name}`}
                        onClick={() => handleDeleteCategory(cat)}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-relapse-soft hover:text-relapse"
                      >
                        <IconTrash size={15} />
                      </button>
                    </div>
                  </div>

                  <div class="mt-4 flex flex-wrap gap-2">
                    <For each={catTags()}>
                      {(tag) => (
                        <Show
                          when={editingTagId() === tag.id}
                          fallback={
                            <span class="group inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-subtle py-1 pr-1.5 pl-3 text-xs font-medium text-ink">
                              <span>{tag.label}</span>
                              <button
                                type="button"
                                aria-label={`Rename tag ${tag.label}`}
                                onClick={() => {
                                  setEditingTagId(tag.id);
                                  setEditingTagLabel(tag.label);
                                }}
                                class="rounded p-0.5 text-ink-faint transition hover:text-ink"
                              >
                                <IconEdit size={12} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete tag ${tag.label}`}
                                onClick={() => handleDeleteTag(tag)}
                                class="rounded p-0.5 text-ink-faint transition hover:text-relapse"
                              >
                                <IconX size={12} />
                              </button>
                            </span>
                          }
                        >
                          <span class="inline-flex items-center gap-1 rounded-xl border border-accent bg-surface-subtle px-2 py-0.5">
                            <input
                              type="text"
                              value={editingTagLabel()}
                              onInput={(e) => setEditingTagLabel(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveTagRename(tag.id);
                                if (e.key === 'Escape') setEditingTagId(null);
                              }}
                              class="w-28 bg-transparent text-xs text-ink focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveTagRename(tag.id)}
                              class="text-accent"
                              aria-label="Save tag"
                            >
                              <IconCheck size={13} />
                            </button>
                          </span>
                        </Show>
                      )}
                    </For>
                  </div>

                  <form
                    onSubmit={(e) => handleCreateTag(e, cat.id)}
                    class="mt-4 flex gap-2 border-t border-border/70 pt-3.5"
                  >
                    <input
                      type="text"
                      placeholder={`Add tag to ${cat.name}...`}
                      value={newTagDrafts()[cat.id] ?? ''}
                      onInput={(e) => {
                        const val = e.currentTarget.value;
                        setNewTagDrafts((prev) => ({ ...prev, [cat.id]: val }));
                      }}
                      class="flex-1 rounded-xl border border-border bg-surface-subtle px-3 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!(newTagDrafts()[cat.id] ?? '').trim()}
                      class="rounded-xl border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-ink transition hover:border-border-strong disabled:opacity-40"
                    >
                      Add tag
                    </button>
                  </form>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
    </section>
  );
}
