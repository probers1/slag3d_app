import React, { useState } from 'react';
import { Archive, Upload, Tag, Menu, X } from 'lucide-react';

interface NavbarProps {
  activeTab: 'all' | 'favorites' | 'collections';
  onTabChange: (tab: 'all' | 'favorites' | 'collections') => void;
  onOpenUpload: () => void;
  onOpenBackup: () => void;
  onOpenTags: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onTabChange,
  onOpenUpload,
  onOpenBackup,
  onOpenTags,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  const tabClass = (tab: 'all' | 'favorites') =>
    activeTab === tab
      ? 'bg-blue-600 text-white shadow-sm font-semibold'
      : 'text-neutral-400 hover:text-white hover:bg-white/5';

  const handleTabChange = (tab: 'all' | 'favorites' | 'collections') => {
    onTabChange(tab);
    setMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#16161a]/95 backdrop-blur-md border-b border-[#262630] px-4 lg:px-8 py-3.5">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-6">
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => handleTabChange('all')}
            className="flex items-center gap-2.5 text-left group focus:outline-none"
          >
            <div className="w-9 h-9 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 group-hover:bg-blue-600/30 group-hover:border-blue-400 transition-all overflow-hidden">
              <img src="/favicon.png" alt="SLAG3D" className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xl font-bold tracking-tight text-white font-['Plus_Jakarta_Sans',sans-serif]">
                SLAG<span className="text-blue-500">3D</span>
              </span>
              <span className="hidden sm:inline-block ml-2 text-[10px] tracking-wider uppercase text-neutral-400 font-mono">
                Asset Vault
              </span>
            </div>
          </button>
        </div>

        {/* Desktop tab nav */}
        <nav className="hidden md:flex items-center gap-1.5 p-1 bg-[#1c1c23] border border-[#2d2d38] rounded-xl text-sm font-medium">
          <button
            onClick={() => handleTabChange('all')}
            className={`px-3.5 py-1.5 rounded-lg transition-all whitespace-nowrap shrink-0 ${tabClass('all')}`}
          >
            All Models
          </button>
          <button
            onClick={() => handleTabChange('favorites')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all whitespace-nowrap shrink-0 ${tabClass('favorites')}`}
          >
            Favorites
          </button>
        </nav>

        {/* Desktop actions */}
        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          <button
            onClick={onOpenBackup}
            title="Backup & restore"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-300 bg-[#22222c] border border-[#343444] rounded-lg hover:bg-[#2b2b37] hover:text-white transition-all whitespace-nowrap shrink-0"
          >
            <Archive className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Backup</span>
          </button>
          <button
            onClick={onOpenUpload}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 shadow-md shadow-blue-600/20 active:scale-98 transition-all whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Model
          </button>
          <button
            onClick={onOpenTags}
            title="Manage tags"
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-300 bg-[#22222c] border border-[#343444] rounded-lg hover:bg-[#2b2b37] hover:text-white transition-all whitespace-nowrap shrink-0"
          >
            <Tag className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Tags</span>
          </button>
        </div>

        {/* Hamburger toggle (narrow windows) */}
        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          className="md:hidden flex items-center justify-center w-9 h-9 rounded-lg bg-[#22222c] border border-[#343444] text-neutral-300 hover:bg-[#2b2b37] hover:text-white transition-all shrink-0"
        >
          {menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </div>

      {/* Mobile menu panel */}
      {menuOpen && (
        <div className="md:hidden max-w-7xl mx-auto mt-3 flex flex-col gap-2 p-2 bg-[#1c1c23] border border-[#2d2d38] rounded-xl">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => handleTabChange('all')}
              className={`flex-1 px-3.5 py-1.5 rounded-lg transition-all text-sm font-medium ${tabClass('all')}`}
            >
              All Models
            </button>
            <button
              onClick={() => handleTabChange('favorites')}
              className={`flex-1 px-3.5 py-1.5 rounded-lg transition-all text-sm font-medium ${tabClass('favorites')}`}
            >
              Favorites
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              onClick={() => { onOpenBackup(); setMenuOpen(false); }}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-neutral-300 bg-[#22222c] border border-[#343444] rounded-lg hover:bg-[#2b2b37] hover:text-white transition-all"
            >
              <Archive className="w-3.5 h-3.5" />
              Backup & Restore
            </button>
            <button
              onClick={() => { onOpenUpload(); setMenuOpen(false); }}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 shadow-md shadow-blue-600/20 active:scale-98 transition-all"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Model
            </button>
            <button
              onClick={() => { onOpenTags(); setMenuOpen(false); }}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-neutral-300 bg-[#22222c] border border-[#343444] rounded-lg hover:bg-[#2b2b37] hover:text-white transition-all"
            >
              <Tag className="w-3.5 h-3.5" />
              Manage Tags
            </button>
          </div>
        </div>
      )}
    </header>
  );
};