import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, RefreshCw, X, Folder, Upload, ChevronLeft, ChevronRight, Layers, Tag } from 'lucide-react';
import { ModelItem, CollectionItem, TagItem } from './types';
import { Navbar } from './components/Navbar';
import { ModelCard } from './components/ModelCard';
import { CollectionsDrawer } from './components/CollectionsDrawer';
import { UploadModal } from './components/UploadModal';
import { BackupModal } from './components/BackupModal';
import { Dropdown } from './components/Dropdown';
import { MultiSelectDropdown } from './components/MultiSelectDropdown';
import { apiGetCollections, apiGetTags, apiGetModels, apiToggleFavorite, apiCreateCollection, apiRenameCollection, apiDeleteCollection, errorMessage } from './utils/api';
import { ModelViewerModal } from './components/ModelViewerModal';
import { TagsModal } from './components/TagsModal';

export default function App() {
  // Filter and pagination state
  const [activeTab, setActiveTab] = useState<'all' | 'favorites' | 'collections'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(12);

  // Data state
  const [models, setModels] = useState<ModelItem[]>([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 12, totalPages: 1 });
  const [tags, setTags] = useState<TagItem[]>([]);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Modals state
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [isTagsOpen, setIsTagsOpen] = useState(false);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const errorToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Monotonic counter so overlapping fetches can't commit out of order.
  const fetchGenerationRef = useRef(0);

  // Inline error toast: one timer, replaced on each new error.
  const showError = useCallback((message: string) => {
    if (errorToastTimerRef.current) clearTimeout(errorToastTimerRef.current);
    setErrorToast(message);
    errorToastTimerRef.current = setTimeout(() => setErrorToast(null), 4000);
  }, []);

  useEffect(() => () => {
    if (errorToastTimerRef.current) clearTimeout(errorToastTimerRef.current);
  }, []);

  // Fetch Collections list
  const fetchCollections = useCallback(async () => {
    try {
      const data = await apiGetCollections();
      setCollections(data || []);
    } catch (err) {
      console.error('Error fetching collections:', err);
    }
  }, []);

  // Fetch Tags list
  const fetchTags = useCallback(async () => {
    try {
      const data = await apiGetTags();
      setTags(data || []);
    } catch (err) {
      console.error('Error fetching tags:', err);
    }
  }, []);

  // Fetch Models with filters
  const fetchModels = useCallback(async () => {
    // Stale-response guard: only the newest fetch may commit its results.
    const generation = ++fetchGenerationRef.current;
    setLoadingModels(true);
    try {
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: itemsPerPage.toString(),
        filter: activeTab === 'collections' ? 'all' : activeTab,
      });

      const q = debouncedQueryRef.current.trim();
      if (q) params.set('search', q);
      if (selectedTags.length > 0) params.set('tag', selectedTags.join(','));
      if (selectedCollectionId) params.set('collection_id', selectedCollectionId);

      const data = await apiGetModels({
        page: currentPage,
        limit: itemsPerPage,
        search: debouncedQueryRef.current.trim() || undefined,
        tag: selectedTags.length > 0 ? selectedTags.join(',') : null,
        collectionId: selectedCollectionId,
        filter: activeTab === 'collections' ? 'all' : activeTab,
      });
      if (generation !== fetchGenerationRef.current) return; // superseded by a newer fetch
      setModels(data.models || []);
      setPagination({ total: data.total, page: data.page, limit: data.limit, totalPages: Math.ceil(data.total / data.limit) });
    } catch (err) {
      console.error('Error fetching models:', err);
    } finally {
      setLoadingModels(false);
    }
  }, [activeTab, selectedTags, selectedCollectionId, currentPage, itemsPerPage]);

  useEffect(() => {
    fetchCollections();
    fetchTags();
  }, [fetchCollections, fetchTags]);

  // Debounce the search query so typing doesn't fire an IPC call per keystroke.
  // fetchModels reads debouncedQueryRef.current; this effect is the only place
  // that triggers a model fetch on search changes, so there is no double-fetch.
  const debouncedQueryRef = useRef(searchQuery);
  useEffect(() => {
    const timer = setTimeout(() => {
      debouncedQueryRef.current = searchQuery;
      fetchModels();
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchModels]);

  // Tab change handler (all, favorites, collections)
  const handleTabChange = (tab: 'all' | 'favorites' | 'collections') => {
    setActiveTab(tab);
    setCurrentPage(1);
    if (tab !== 'collections') {
      setSelectedCollectionId(null);
    }
  };

  // Select a model from the grid (stable identity so memoized cards don't
  // re-render when the parent re-renders for unrelated reasons).
  const handleSelectModel = useCallback((id: string) => {
    setSelectedModelId(id);
  }, []);

  // Toggle favorite
  const handleToggleFavorite = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const data = await apiToggleFavorite(id);
      setModels((prev) =>
        prev.map((m) => (m.id === id ? { ...m, is_favorited: data.is_favorited } : m))
      );
    } catch (err) {
      console.error('Failed to toggle favorite:', err);
    }
  }, []);

  // Retry thumbnail render
  const handleRetryThumbnail = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    // In Tauri, thumbnails render client-side: flipping status to 'pending'
    // is the whole action (the ModelCard effect picks it up). The old
    // /regenerate-thumbnail route was a deliberate no-op.
    setModels((prev) =>
      prev.map((m) => (m.id === id ? { ...m, thumbnail_status: 'pending' } : m))
    );
  }, []);

  // Update a model's thumbnail in the grid after a client-side render (e.g.
  // the "Save as Thumbnail" capture in the viewer). The saved PNG lives at a
  // stable URL, so we stamp a cache-busting query param onto the path —
  // otherwise the browser keeps serving the old cached image until restart.
  const handleThumbnailUpdated = useCallback(
    (id: string, thumb: string) => {
      setModels((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, thumbnail_path: `${thumb}${thumb.includes('?') ? '&' : '?'}v=${Date.now()}`, thumbnail_status: 'completed' }
            : item
        )
      );
    },
    []
  );

  // Collection CRUD handlers
  const handleCreateCollection = async (name: string, description: string, parentId: string | null) => {
    try {
      await apiCreateCollection(name, description, parentId);
      fetchCollections();  // Only needs to refresh collections list
    } catch (err) {
      console.error('Create collection error:', err);
      showError(errorMessage(err) || 'Failed to create collection');
    }
  };

  const handleRenameCollection = async (id: string, name: string) => {
    try {
      await apiRenameCollection(id, name);
      fetchCollections();  // Only needs to refresh collections list
    } catch (err) {
      console.error('Rename collection error:', err);
      showError(errorMessage(err) || 'Failed to rename collection');
    }
  };

  const handleDeleteCollection = async (id: string) => {
    try {
      await apiDeleteCollection(id);
      if (selectedCollectionId === id) setSelectedCollectionId(null);
      fetchCollections();  // Only needs to refresh collections list
    } catch (err) {
      console.error('Delete collection error:', err);
    }
  };

  return (
    <div className="min-h-screen bg-[#121214] text-neutral-100 flex flex-col font-['DM_Sans',sans-serif] selection:bg-blue-600 selection:text-white">
      {/* Top Navigation Bar */}
      <Navbar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onOpenUpload={() => setIsUploadOpen(true)}
        onOpenBackup={() => setIsBackupOpen(true)}
        onOpenTags={() => setIsTagsOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 w-full px-4 lg:px-8 py-6 flex flex-col gap-6">
            {/* Top Filter and Search Bar */}
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 bg-[#191920] border border-[#292934] p-3 rounded-2xl">
              {/* Search input */}
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Search 3D models by title or description..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full bg-[#121214] border border-[#2e2e3c] rounded-xl pl-9 pr-8 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-blue-500 transition-colors"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-2.5 text-neutral-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Tag and Collection filter badges */}
              <div className="flex items-center gap-2 flex-wrap">
                {selectedCollectionId && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-950/60 border border-blue-800/60 text-blue-300 rounded-lg text-xs">
                    <Folder className="w-3.5 h-3.5 text-blue-400" />
                    <span>
                      Folder: {collections.find((c) => c.id === selectedCollectionId)?.name || 'Custom'}
                    </span>
                    <button
                      onClick={() => setSelectedCollectionId(null)}
                      className="ml-1 text-blue-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {selectedTags.map((t) => (
                  <div
                    key={t}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-950/60 border border-blue-800/60 text-blue-300 rounded-lg text-xs"
                  >
                    <Tag className="w-3.5 h-3.5 text-blue-400" />
                    <span>#{t}</span>
                    <button
                      onClick={() => setSelectedTags((prev) => prev.filter((x) => x !== t))}
                      className="ml-1 text-blue-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {/* Items per page selector */}
                <div className="flex items-center gap-1.5 text-xs text-neutral-400 pl-2">
                  <span className="hidden sm:inline">Per page:</span>
                  <Dropdown
                    value={String(itemsPerPage)}
                    onChange={(value) => {
                      setItemsPerPage(Number(value));
                      setCurrentPage(1);
                    }}
                    options={[6, 12, 24, 48].map((n) => ({ value: String(n), label: String(n) }))}
                    className="w-16 bg-[#121214] border border-[#2e2e3c] rounded-lg px-2 py-1 text-xs text-neutral-200 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Tag filter dropdown (multi-select) */}
            {tags.length > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-neutral-500 text-[11px] font-medium shrink-0 flex items-center gap-1">
                  <Tag className="w-3 h-3" /> Tags:
                </span>
                <MultiSelectDropdown
                  options={tags.map((t) => ({ value: t.name, label: `#${t.name} (${t.count})` }))}
                  selected={selectedTags}
                  onChange={(names) => {
                    setSelectedTags(names);
                    setCurrentPage(1);
                  }}
                />
                {selectedTags.length > 0 && (
                  <button
                    onClick={() => setSelectedTags([])}
                    className="px-2 py-1 rounded-lg text-[11px] text-neutral-400 hover:text-white hover:bg-[#1e1e26] transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {/* Dashboard 2-Column Split: Collections on Left (if collections tab or user wants), Grid on Right */}
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
              {/* Left Column: Collections Hierarchy */}
              <div className="lg:col-span-1">
                <CollectionsDrawer
                  collections={collections}
                  selectedCollectionId={selectedCollectionId}
                  onSelectCollection={(id) => {
                    setSelectedCollectionId(id);
                    setCurrentPage(1);
                  }}
                  onCreateCollection={handleCreateCollection}
                  onRenameCollection={handleRenameCollection}
                  onDeleteCollection={handleDeleteCollection}
                  onClose={() => {}}
                />
              </div>

              {/* Right Column: Model Card Grid */}
              <div className="lg:col-span-3 flex flex-col gap-4">
                {/* Header status count */}
                <div className="flex items-center justify-between text-xs text-neutral-400 px-1">
                  <span>
                    Showing <strong className="text-white font-mono">{models.length}</strong> of{' '}
                    <strong className="text-white font-mono">{pagination.total}</strong> assets
                  </span>
                  {loadingModels && (
                    <span className="flex items-center gap-1.5 text-blue-400">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Loading vault assets...
                    </span>
                  )}
                </div>

                {models.length === 0 && !loadingModels ? (
                  <div className="bg-[#18181e] border border-[#2b2b36] rounded-2xl p-12 text-center flex flex-col items-center justify-center">
                    <div className="w-14 h-14 rounded-2xl bg-[#23232c] flex items-center justify-center text-neutral-500 mb-3">
                      <Layers className="w-7 h-7" />
                    </div>
                    <h3 className="text-base font-bold text-white mb-1">No 3D Models Found</h3>
                    <p className="text-xs text-neutral-400 max-w-sm mb-4">
                      {searchQuery || selectedTags.length > 0 || selectedCollectionId
                        ? 'No assets matched your search filters. Try clearing your filters.'
                        : 'Your vault is currently empty. Upload your first .STL, .3MF, or .OBJ asset!'}
                    </p>
                    <button
                      onClick={() => setIsUploadOpen(true)}
                      className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-md transition-all"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload First Model
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
                    {models.map((m) => (
                      <ModelCard
                        key={m.id}
                        model={m}
                        onSelect={handleSelectModel}
                        onToggleFavorite={handleToggleFavorite}
                        onRetryThumbnail={handleRetryThumbnail}
                        onThumbnailUpdated={handleThumbnailUpdated}
                      />
                    ))}
                  </div>
                )}

                {/* Pagination Controls */}
                {pagination.totalPages > 1 && (
                  <div className="flex items-center justify-between pt-4 border-t border-[#252530] text-xs">
                    <button
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage <= 1}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#30303e] text-neutral-300 hover:text-white hover:bg-[#202028] disabled:opacity-40 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Previous
                    </button>

                    <div className="flex items-center gap-1">
                      {(() => {
                        // Window to ~5 buttons around the current page so a
                        // large vault doesn't render one button per page.
                        const total = pagination.totalPages;
                        const start = Math.max(1, Math.min(currentPage - 2, total - 4));
                        const end = Math.min(total, start + 4);
                        const pages = [];
                        for (let p = start; p <= end; p++) pages.push(p);
                        return pages.map((p) => (
                          <button
                            key={p}
                            onClick={() => setCurrentPage(p)}
                            className={`w-7 h-7 rounded-lg text-xs font-mono font-medium transition-colors ${
                              p === currentPage
                                ? 'bg-blue-600 text-white font-bold'
                                : 'text-neutral-400 hover:text-white hover:bg-[#202028]'
                            }`}
                          >
                            {p}
                          </button>
                        ));
                      })()}
                    </div>

                    <button
                      onClick={() => setCurrentPage((p) => Math.min(pagination.totalPages, p + 1))}
                      disabled={currentPage >= pagination.totalPages}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#30303e] text-neutral-300 hover:text-white hover:bg-[#202028] disabled:opacity-40 transition-colors"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
      </main>

      {/* Upload Modal */}
      {isUploadOpen && (
        <UploadModal
          collections={collections}
          onClose={() => setIsUploadOpen(false)}
          onUploadSuccess={() => {
            fetchModels();
            fetchTags();
            fetchCollections();
          }}
        />
      )}



      {/* Backup & Restore Modal */}
      {isBackupOpen && (
        <BackupModal
          onClose={() => setIsBackupOpen(false)}
          onRestored={() => {
            setIsBackupOpen(false);
            setSelectedModelId(null);
            window.location.reload();
          }}
        />
      )}

      {/* Tags Management Modal */}
      {isTagsOpen && (
        <TagsModal
          onClose={() => setIsTagsOpen(false)}
          onTagsChanged={fetchTags}
        />
      )}

      {/* 3D Model Viewer Modal */}
      {selectedModelId && (
        <ModelViewerModal
            modelId={selectedModelId}
            collections={collections}
            onClose={() => setSelectedModelId(null)}
            onModelUpdated={(newThumbnailPath) => {
              // Manual "Save as Thumbnail" overwrites the PNG in place at a stable URL.
              // For immediate dashboard update: apply cache-busting optimistically FIRST.
              // Then fetch fresh data from server. After fetch completes, re-apply
              // cache-busting to the updated model to prevent fetchModels() from
              // overwriting with the server's bare URL.
              const modelId = selectedModelId;
              if (newThumbnailPath && modelId) {
                handleThumbnailUpdated(modelId, newThumbnailPath);
              }
              fetchModels().then(() => {
                // Re-apply cache-busting after server sync to keep the fresh thumbnail
                if (newThumbnailPath && modelId) {
                  handleThumbnailUpdated(modelId, newThumbnailPath);
                }
              });
              fetchCollections();
            }}
          />
      )}

      {/* Error toast */}
      {errorToast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 bg-red-950/90 border border-red-700/60 text-red-200 rounded-xl text-xs font-semibold shadow-xl flex items-center gap-2 z-50">
          <span>{errorToast}</span>
        </div>
      )}
    </div>
  );
}
