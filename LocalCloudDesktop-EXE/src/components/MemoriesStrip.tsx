import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import type { VaultFile } from '../types/vault';
import { formatDateGroupHeader } from '../lib/format';

export interface MemoryCollection {
  id: string;
  title: string;
  subtitle: string;
  files: VaultFile[];
}

interface MemoriesStripProps {
  memories: MemoryCollection[];
  onOpenMemory: (memory: MemoryCollection) => void;
}

export function MemoriesStrip({ memories, onOpenMemory }: MemoriesStripProps) {
  if (memories.length === 0) return null;

  return (
    <section aria-label="Воспоминания" className="space-y-2.5">
      <div className="flex items-center gap-3 overflow-x-auto pb-2 snap-x">
        {memories.map((mem) => {
          const cover = mem.files[0];
          if (!cover) return null;
          return (
            <motion.button
              key={mem.id}
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={() => onOpenMemory(mem)}
              className="group relative w-36 sm:w-44 aspect-[3/4] rounded-2xl overflow-hidden shrink-0 snap-start bg-slate-200 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-800 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <img
                src={`/api/files/${cover.id}/content`}
                alt={mem.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-3">
                <p className="text-sm font-semibold text-white leading-snug line-clamp-2 font-display">
                  {mem.title}
                </p>
                <p className="text-[11px] text-white/80 mt-0.5 truncate">{mem.subtitle}</p>
              </div>
            </motion.button>
          );
        })}
      </div>
    </section>
  );
}

interface MemoryViewerModalProps {
  memory: MemoryCollection | null;
  contained?: boolean;
  onClose: () => void;
  onInspectPhoto: (file: VaultFile) => void;
}

export function MemoryViewerModal({
  memory,
  contained = false,
  onClose,
  onInspectPhoto,
}: MemoryViewerModalProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    setIndex(0);
    setPaused(false);
  }, [memory?.id]);

  useEffect(() => {
    if (!memory || paused) return;
    const timer = setTimeout(() => {
      if (index < memory.files.length - 1) {
        setIndex((prev) => prev + 1);
      } else {
        onClose();
      }
    }, 4500);
    return () => clearTimeout(timer);
  }, [memory, index, paused, onClose]);

  useEffect(() => {
    if (!memory) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(memory.files.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [memory, onClose]);

  if (!memory) return null;
  const activeFile = memory.files[index] || memory.files[0];
  if (!activeFile) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className={`${contained ? 'absolute' : 'fixed'} inset-0 z-50 bg-black flex flex-col items-center justify-center select-none`}
        role="dialog"
        aria-modal="true"
        aria-label={memory.title}
      >
        <div className="relative w-full h-full max-w-lg sm:max-h-[90vh] sm:rounded-3xl overflow-hidden bg-slate-950 flex flex-col">
          {/* Segmented Progress Bars */}
          <div className="absolute top-0 left-0 right-0 z-20 p-3 pt-4 bg-gradient-to-b from-black/70 to-transparent space-y-3">
            <div className="flex items-center gap-1.5">
              {memory.files.map((item, i) => (
                <div
                  key={item.id}
                  className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden"
                >
                  <div
                    className={`h-full bg-white transition-all ${
                      i < index ? 'w-full' : i === index ? 'w-full animate-[pulse_4.5s_linear]' : 'w-0'
                    }`}
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-white truncate">{memory.title}</h2>
                <p className="text-xs text-white/75 truncate">
                  {formatDateGroupHeader(activeFile.takenAt)}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  aria-label={paused ? 'Продолжить' : 'Пауза'}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-white hover:bg-white/15"
                >
                  {paused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Закрыть воспоминание"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-white hover:bg-white/15"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          {/* Slide Image */}
          <motion.img
            key={activeFile.id}
            src={`/api/files/${activeFile.id}/content`}
            alt={activeFile.name}
            referrerPolicy="no-referrer"
            initial={{ opacity: 0.4, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="w-full h-full object-cover"
          />

          {/* Tap Zones */}
          <button
            type="button"
            aria-label="Предыдущий слайд"
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            className="absolute inset-y-20 left-0 w-1/3 z-10 flex items-center justify-start pl-2 opacity-0 hover:opacity-100 transition-opacity"
          >
            <span className="p-2 rounded-full bg-black/40 text-white">
              <ChevronLeft className="w-5 h-5" />
            </span>
          </button>
          <button
            type="button"
            aria-label="Следующий слайд"
            onClick={() => {
              if (index < memory.files.length - 1) setIndex((i) => i + 1);
              else onClose();
            }}
            className="absolute inset-y-20 right-0 w-1/3 z-10 flex items-center justify-end pr-2 opacity-0 hover:opacity-100 transition-opacity"
          >
            <span className="p-2 rounded-full bg-black/40 text-white">
              <ChevronRight className="w-5 h-5" />
            </span>
          </button>

          {/* Footer Action */}
          <div className="absolute bottom-0 left-0 right-0 z-20 p-4 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between">
            <span className="text-xs text-white/80 truncate max-w-[200px]">{activeFile.name}</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onInspectPhoto(activeFile);
              }}
              className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-medium backdrop-blur-md min-h-[40px]"
            >
              Открыть фото
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}

