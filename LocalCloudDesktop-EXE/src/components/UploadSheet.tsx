import { useRef, useState } from 'react';
import { Camera, FilePlus2, FolderPlus, Upload, X } from 'lucide-react';
import type { VaultFolder } from '../types/vault';

export interface UploadTask {
  id: string;
  name: string;
  progress: number;
  status: 'uploading' | 'done' | 'error';
}

interface UploadSheetProps {
  open: boolean;
  folders: VaultFolder[];
  defaultFolderId: string | null;
  tasks: UploadTask[];
  contained?: boolean;
  onClose: () => void;
  onUploadFiles: (files: FileList, folderId: string | null) => Promise<void>;
  onCreateNote: (name: string, content: string, folderId: string | null) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
}

export function UploadSheet({
  open,
  folders,
  defaultFolderId,
  tasks,
  contained = false,
  onClose,
  onUploadFiles,
  onCreateNote,
  onCreateFolder,
}: UploadSheetProps) {
  const [mode, setMode] = useState<'actions' | 'note' | 'folder'>('actions');
  const [targetFolderId, setTargetFolderId] = useState<string>(defaultFolderId || '');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [folderName, setFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const selectedFolder = targetFolderId || null;

  const handleFilesSelected = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    await onUploadFiles(list, selectedFolder);
  };

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    setSubmitting(true);
    try {
      await onCreateNote(noteTitle.trim(), noteBody, selectedFolder);
      setNoteTitle('');
      setNoteBody('');
      setMode('actions');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;
    setSubmitting(true);
    try {
      await onCreateFolder(folderName.trim());
      setFolderName('');
      setMode('actions');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`${contained ? 'absolute' : 'fixed'} inset-0 z-50 flex items-end ${contained ? '' : 'lg:items-center'} justify-center bg-slate-950/60 backdrop-blur-sm p-0 ${contained ? '' : 'lg:p-6'}`}
      role="dialog"
      aria-modal="true"
      aria-label="Add to LocalCloudMobile"
      onClick={onClose}
    >
      <div
        className={`w-full ${contained ? '' : 'lg:max-w-lg lg:rounded-2xl'} rounded-t-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`${contained ? '' : 'lg:hidden'} w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 mb-1`} />

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {mode === 'actions'
              ? 'Add to Vault'
              : mode === 'note'
                ? 'New Markdown Note'
                : 'New Folder'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto pb-safe">
          {mode !== 'folder' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Destination Folder
              </label>
              <select
                value={targetFolderId}
                onChange={(e) => setTargetFolderId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 min-h-[44px]"
              >
                <option value="">Root Vault</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'actions' && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-col items-start gap-2 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-blue-500 text-left transition-colors min-h-[92px]"
                >
                  <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Upload Files
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Photos, PDFs, docs
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex flex-col items-start gap-2 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-blue-500 text-left transition-colors min-h-[92px]"
                >
                  <Camera className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Camera Photo
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Snap straight to vault
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('note')}
                  className="flex flex-col items-start gap-2 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-blue-500 text-left transition-colors min-h-[92px]"
                >
                  <FilePlus2 className="w-5 h-5 text-slate-700 dark:text-slate-300" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Quick Note
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Markdown or text
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('folder')}
                  className="flex flex-col items-start gap-2 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-blue-500 text-left transition-colors min-h-[92px]"
                >
                  <FolderPlus className="w-5 h-5 text-slate-700 dark:text-slate-300" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                      New Folder
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Organize collection
                    </span>
                  </div>
                </button>
              </div>
            </>
          )}

          {mode === 'note' && (
            <form onSubmit={handleNoteSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Note Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="Meeting Summary.md"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 min-h-[44px]"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Content
                </label>
                <textarea
                  rows={6}
                  placeholder="# Heading&#10;&#10;Write notes or paste snippets..."
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 font-mono text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMode('actions')}
                  className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium min-h-[44px]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium min-h-[44px]"
                >
                  {submitting ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          )}

          {mode === 'folder' && (
            <form onSubmit={handleFolderSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Folder Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Travel Receipts"
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 min-h-[44px]"
                  autoFocus
                />
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMode('actions')}
                  className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium min-h-[44px]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium min-h-[44px]"
                >
                  {submitting ? 'Creating...' : 'Create Folder'}
                </button>
              </div>
            </form>
          )}

          {tasks.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Recent Transfers</p>
              {tasks.map((task) => (
                <div key={task.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200 max-w-[240px]">
                      {task.name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {task.status === 'error' ? 'Failed' : `${task.progress}%`}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        task.status === 'error'
                          ? 'bg-rose-500'
                          : task.status === 'done'
                            ? 'bg-emerald-500'
                            : 'bg-blue-600'
                      }`}
                      style={{ width: `${task.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

