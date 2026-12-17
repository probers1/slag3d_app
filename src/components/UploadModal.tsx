import React, { useState } from 'react';
import { X, Upload, FileCode, CheckCircle, AlertCircle, FolderOpen } from 'lucide-react';
import { ErrorBoundary } from './ErrorBoundary';
import { CollectionItem } from '../types';
import { apiImportModels, apiImportFolder, pickFiles, pickFolder, MODEL_FILE_FILTERS } from '../utils/api';
import { FolderImportResult } from '../types';
import { Dropdown } from './Dropdown';

interface UploadModalProps {
  collections: CollectionItem[];
  onClose: () => void;
  onUploadSuccess: () => void;
}

type UploadErrorDetail = {
  message: string;
  type?: 'file' | 'network' | 'invalid';
  details?: string;
};

export const UploadModal: React.FC<UploadModalProps> = ({
  collections,
  onClose,
  onUploadSuccess,
}) => {
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<UploadErrorDetail | null>(null);
  const [folderPath, setFolderPath] = useState('');
  const [folderResult, setFolderResult] = useState<FolderImportResult | null>(null);

  const handlePickFiles = async () => {
    try {
      const paths = await pickFiles(true, MODEL_FILE_FILTERS);
      if (!paths.length) return;
      setSelectedPaths((prev) => [...prev, ...paths]);
      const titleSource = paths.find((p) => !p.toLowerCase().endsWith('.pdf')) || paths[0];
      if (!title && titleSource) {
        const filename = titleSource.split(/[/\\]/).pop() || '';
        const nameWithoutExt = filename.replace(/\.[^.]+$/, '');
        setTitle(nameWithoutExt);
      }
    } catch (err: any) {
      setUploadError({ message: err?.message || 'Could not open the file picker', type: 'file' });
    }
  };

  const handlePickFolder = async () => {
    try {
      const path = await pickFolder();
      if (!path) return;
      setFolderPath(path);
      setFolderResult(null);
      const name = path.split(/[/\\]/).pop() || '';
      if (!title) setTitle(name);
    } catch (err: any) {
      setUploadError({ message: err?.message || 'Could not open the folder picker', type: 'file' });
    }
  };

  const handleFolderSubmit = async () => {
    if (!folderPath) {
      setUploadError({ message: 'Please select a folder to import', type: 'file' });
      return;
    }
    setIsUploading(true);
    setUploadError(null);
    try {
      const result = await apiImportFolder(folderPath, tags, collectionId || undefined);
      setFolderResult(result);
      if (result.imported > 0) {
        onUploadSuccess();
      }
    } catch (err: any) {
      setUploadError({ message: err?.message || 'Folder import failed', type: 'network' });
    } finally {
      setIsUploading(false);
    }
  };

  const removeFile = (index: number) => {
    setSelectedPaths((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPaths.length === 0) {
      setUploadError({ message: 'Please select at least one 3D file or archive (PDFs can be attached)', type: 'file' });
      return;
    }
    setIsUploading(true);
    setUploadError(null);
    try {
      await apiImportModels(selectedPaths, title, description, tags, collectionId || undefined);
      onUploadSuccess();
      onClose();
    } catch (err: any) {
      setUploadError({ message: err?.message || 'Upload failed', type: 'network' });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
        <div className="bg-[#18181e] border border-[#2d2d38] rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto flex flex-col shadow-2xl">
          <div className="flex items-center justify-between px-6 py-4 border-b border-[#262632]">
            <div className="flex items-center gap-2">
              <Upload className="w-5 h-5 text-blue-400" />
              <h2 className="text-base font-bold text-white">Upload 3D Asset, PDF, or Archive</h2>
            </div>
            <button onClick={onClose} className="p-1.5 text-neutral-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4">
            {uploadError && (
              <div className="flex items-start gap-3 p-4 bg-red-950/30 border border-red-800/50 rounded-xl text-xs text-red-200">
                <AlertCircle className="w-5 h-5 shrink-0 text-red-400 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold mb-1">{uploadError.message}</p>
                  {uploadError.details && <p className="text-red-300/80 pl-4">{uploadError.details}</p>}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div
                onClick={handlePickFiles}
                className="border-2 border-dashed border-[#343444] hover:border-blue-500/60 bg-[#131317]/60 hover:bg-[#15151c] rounded-xl p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-colors"
              >
                <div className="w-10 h-10 rounded-full bg-blue-600/10 border border-blue-500/20 flex items-center justify-center text-blue-400 mb-2">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-neutral-200">Select files</p>
                <p className="text-xs text-neutral-500 mt-1">
                  .STL, .3MF, .OBJ, .PDF, .ZIP, .7Z — combined into one model
                </p>
              </div>
              <div
                onClick={handlePickFolder}
                className="border-2 border-dashed border-[#343444] hover:border-emerald-500/60 bg-[#131317]/60 hover:bg-[#15151c] rounded-xl p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-colors"
              >
                <div className="w-10 h-10 rounded-full bg-emerald-600/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 mb-2">
                  <FolderOpen className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-neutral-200">Import a folder</p>
                <p className="text-xs text-neutral-500 mt-1">
                  Root files become individual models; each subfolder becomes one combined model
                </p>
              </div>
            </div>

            {folderPath && (
              <div className="flex items-center justify-between p-2 bg-[#202028] border border-emerald-800/40 rounded-lg text-xs">
                <div className="flex items-center gap-2 truncate">
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate text-neutral-200">{folderPath}</span>
                </div>
                <button type="button" onClick={() => setFolderPath('')} className="p-1 text-neutral-500 hover:text-red-400">
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {folderResult && (
              <div className="flex flex-col gap-1.5 p-3 bg-[#202028] border border-[#2c2c38] rounded-lg text-xs">
                <p className="text-emerald-300 font-semibold">
                  Imported {folderResult.imported} model{folderResult.imported === 1 ? '' : 's'}
                </p>
                {folderResult.skipped.length > 0 && (
                  <div className="flex flex-col gap-0.5 max-h-28 overflow-y-auto">
                    {folderResult.skipped.map((s, i) => (
                      <p key={i} className="text-neutral-500 truncate">
                        Skipped <span className="text-neutral-300">{s.name}</span>: {s.reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedPaths.length > 0 && (
              <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto pr-1">
                {selectedPaths.map((p, i) => (
                  <div key={i} className="flex items-center justify-between p-2 bg-[#202028] border border-[#2c2c38] rounded-lg text-xs">
                    <div className="flex items-center gap-2 truncate">
                      <FileCode className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span className="truncate text-neutral-200">{p.split(/[/\\]/).pop()}</span>
                    </div>
                    <button type="button" onClick={() => removeFile(i)} className="p-1 text-neutral-500 hover:text-red-400">
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1">Model Title</label>
                <input
                  type="text"
                  placeholder="e.g. Voron Stealthburner Toolhead"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required={!folderPath}
                  className="w-full bg-[#131317] border border-[#343444] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1">Tags (comma-separated)</label>
                <input
                  type="text"
                  placeholder="e.g. toolhead, voron, extruder, 3dprinter"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  className="w-full bg-[#131317] border border-[#343444] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1">Assign to Collection</label>
                <Dropdown
                  value={collectionId}
                  onChange={setCollectionId}
                  options={[
                    { value: '', label: 'No Collection (Vault Root)' },
                    ...collections.map((c) => ({
                      value: c.id,
                      label: c.parent_folder_id ? `└── ${c.name}` : c.name,
                    })),
                  ]}
                  className="w-full bg-[#131317] border border-[#343444] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1">Description (Optional)</label>
                <textarea
                  rows={3}
                  placeholder="Print notes, slicing settings, filament recommendations..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-[#131317] border border-[#343444] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#262632]">
              <button type="button" onClick={onClose} disabled={isUploading} className="px-4 py-2 text-xs font-medium text-neutral-400 hover:text-white rounded-lg transition-colors">
                Cancel
              </button>
              {folderPath ? (
                <button
                  type="button"
                  onClick={handleFolderSubmit}
                  disabled={isUploading}
                  className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg shadow-md shadow-emerald-600/20 transition-all"
                >
                  {isUploading ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Importing folder...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      Import Folder
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isUploading}
                  className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg shadow-md shadow-blue-600/20 transition-all"
                >
                  {isUploading ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Processing & Extracting...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      Upload & Queue Render
                    </>
                  )}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </ErrorBoundary>
  );
};
