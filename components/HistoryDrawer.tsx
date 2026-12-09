'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Film,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime } from '@/lib/db';
import { formatLengthBadge } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type { VideoProject } from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';

interface HistoryDrawerProps {
  open: boolean;
  projects: VideoProject[];
  activeProjectId: string | null;
  projectsLoaded: boolean;
  onClose: () => void;
  onOpenProject: (project: VideoProject) => void;
  onRenameProject: (projectId: string, nextTitle: string) => Promise<void>;
  onDuplicateProject: (project: VideoProject) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onRestoreProject: (project: VideoProject) => Promise<void>;
}

export default function HistoryDrawer({
  open,
  projects,
  activeProjectId,
  projectsLoaded,
  onClose,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onRestoreProject,
}: HistoryDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteProject, setConfirmDeleteProject] =
    useState<VideoProject | null>(null);
  const [deletedUndoProject, setDeletedUndoProject] =
    useState<VideoProject | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const undoTimerRef = useRef<number | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const handleDrawerClose = useCallback(() => {
    setRenamingId(null);
    setConfirmDeleteProject(null);
    setSearchQuery('');
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (confirmDeleteProject) return;
        if (renamingId) {
          setRenamingId(null);
          return;
        }
        handleDrawerClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, confirmDeleteProject, renamingId, handleDrawerClose]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const showSearch = projects.length > 6;

  const filteredProjects = useMemo(() => {
    if (!showSearch || !searchQuery.trim()) return projects;
    const q = searchQuery.trim().toLowerCase();
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.script.toLowerCase().includes(q)
    );
  }, [projects, searchQuery, showSearch]);

  const startRename = (project: VideoProject) => {
    setRenamingId(project.id);
    setRenameDraft(project.title);
  };

  const commitRename = async (projectId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    setBusyId(projectId);
    try {
      await onRenameProject(projectId, trimmed);
    } finally {
      setBusyId(null);
    }
  };

  const handleDuplicate = async (project: VideoProject) => {
    if (busyId) return;
    setBusyId(project.id);
    try {
      await onDuplicateProject(project);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    const target = confirmDeleteProject;
    setConfirmDeleteProject(null);
    if (!target) return;

    setBusyId(target.id);
    try {
      await onDeleteProject(target.id);
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
      setDeletedUndoProject(target);
      undoTimerRef.current = window.setTimeout(() => {
        setDeletedUndoProject(null);
        undoTimerRef.current = null;
      }, 6000);
    } finally {
      setBusyId(null);
    }
  };

  const handleUndoDelete = async () => {
    const target = deletedUndoProject;
    if (!target) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setDeletedUndoProject(null);
    await onRestoreProject(target);
  };

  return (
    <>
      <AnimatePresence>
        {open ? (
          <div
            className="fixed inset-0 z-50 flex justify-end"
            role="dialog"
            aria-modal="true"
            aria-label={STRINGS.history.title}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={handleDrawerClose}
              className="fixed inset-0 bg-black/75"
            />

            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="jexra-glass-sheet relative z-10 flex h-dvh w-full max-w-md flex-col border-l border-white/[0.1] shadow-2xl"
            >
              {/* Header */}
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-semibold text-[#F2EFE9]">
                    {STRINGS.history.title}
                  </h2>
                  {projectsLoaded ? (
                    <span className="rounded-lg border border-white/[0.08] bg-[#181D26] px-2 py-0.5 text-xs font-medium text-[#A7ADB8] tabular-nums">
                      {projects.length}
                    </span>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={handleDrawerClose}
                  aria-label="Close"
                  title="Close"
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#A7ADB8] transition-colors hover:bg-white/[0.07] hover:text-[#F2EFE9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {/* Search bar (only when > 6 projects) */}
              {showSearch ? (
                <div className="shrink-0 border-b border-white/[0.07] px-4 py-3">
                  <div className="relative flex items-center">
                    <Search
                      className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#8A92A0]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={STRINGS.history.searchPlaceholder}
                      aria-label={STRINGS.history.searchPlaceholder}
                      className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#0A0C10]/85 pr-10 pl-10 text-sm text-[#F2EFE9] placeholder:text-[#8A92A0] focus:border-[#FFB454]/65 focus:outline-none"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        title="Clear search"
                        className="absolute right-1 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#8A92A0] hover:text-[#F2EFE9]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Project List */}
              <div className="flex-1 overflow-y-auto px-4 py-3 pb-[calc(5rem+env(safe-area-inset-bottom))]">
                {!projectsLoaded ? (
                  <div className="space-y-2.5">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        className="h-20 rounded-2xl border border-white/[0.06] bg-[#181D26]/60"
                      />
                    ))}
                  </div>
                ) : projects.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#181D26] text-[#FFB454]">
                      <Film className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <p className="text-sm text-[#A7ADB8]">
                      {STRINGS.history.empty}
                    </p>
                  </div>
                ) : filteredProjects.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#181D26] text-[#8A92A0]">
                      <Search className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <p className="text-sm text-[#A7ADB8]">
                      {STRINGS.history.noMatches}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredProjects.map((project) => {
                      const isActive = project.id === activeProjectId;
                      const isRenaming = renamingId === project.id;
                      const isBusy = busyId === project.id;

                      return (
                        <div
                          key={project.id}
                          className={`rounded-2xl border p-2.5 transition-colors duration-150 ${
                            isActive
                              ? 'jexra-active-glow'
                              : 'border-white/[0.07] bg-[#11151B]/90 hover:border-white/[0.14] hover:bg-[#181D26]'
                          }`}
                        >
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void commitRename(project.id);
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                ref={renameInputRef}
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.stopPropagation();
                                    setRenamingId(null);
                                  }
                                }}
                                aria-label={STRINGS.history.rename}
                                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#FFB454]/60 bg-[#0A0C10] px-3 text-sm text-[#F2EFE9] focus:outline-none"
                              />
                              <button
                                type="submit"
                                aria-label={STRINGS.studio.saveScene}
                                title={STRINGS.studio.saveScene}
                                className="jexra-btn-primary flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl"
                              >
                                <Check className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                aria-label={STRINGS.history.cancel}
                                title={STRINGS.history.cancel}
                                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]"
                              >
                                <X className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onOpenProject(project)}
                                className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454]"
                              >
                                <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-[#0A0C10]">
                                  {project.thumbnailDataUrl ? (
                                    <Image
                                      src={project.thumbnailDataUrl}
                                      alt=""
                                      width={56}
                                      height={56}
                                      referrerPolicy="no-referrer"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <Film
                                      className="h-5 w-5 text-[#FFB454]/75"
                                      aria-hidden="true"
                                    />
                                  )}
                                </div>

                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-[#F2EFE9]">
                                    {project.title}
                                  </p>
                                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#8A92A0] tabular-nums">
                                    <span>{project.options.aspectRatio}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      {formatLengthBadge(
                                        project.options.length,
                                        project.script
                                      )}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      {formatRelativeTime(project.updatedAt)}
                                    </span>
                                  </p>
                                </div>
                              </button>

                              <div className="flex shrink-0 items-center">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => startRename(project)}
                                  aria-label={STRINGS.history.rename}
                                  title={STRINGS.history.rename}
                                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#A7ADB8] transition-colors hover:bg-white/[0.07] hover:text-[#F2EFE9] disabled:opacity-45"
                                >
                                  <Pencil
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDuplicate(project)}
                                  aria-label={STRINGS.history.duplicate}
                                  title={STRINGS.history.duplicate}
                                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#A7ADB8] transition-colors hover:bg-white/[0.07] hover:text-[#F2EFE9] disabled:opacity-45"
                                >
                                  <Copy className="h-4 w-4" aria-hidden="true" />
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setConfirmDeleteProject(project)
                                  }
                                  aria-label={STRINGS.history.delete}
                                  title={STRINGS.history.delete}
                                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#A7ADB8] transition-colors hover:bg-[#F2616F]/15 hover:text-[#F2616F] disabled:opacity-45"
                                >
                                  <Trash2
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Floating Undo Delete Toast */}
              <AnimatePresence>
                {deletedUndoProject ? (
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ duration: 0.18 }}
                    className="pointer-events-auto absolute inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 flex items-center justify-between gap-3 rounded-2xl border border-white/[0.12] bg-[#1F2530] px-4 py-2.5 shadow-xl"
                  >
                    <span className="truncate text-xs font-medium text-[#F2EFE9]">
                      {STRINGS.history.deletedToast}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleUndoDelete()}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#FFB454]/15 px-3 text-xs font-semibold text-[#FFB454] transition-colors hover:bg-[#FFB454]/25"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{STRINGS.history.undo}</span>
                    </button>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>

      <ConfirmDialog
        open={confirmDeleteProject !== null}
        title={STRINGS.history.deleteConfirmTitle}
        body={STRINGS.history.deleteConfirmBody}
        confirmLabel={STRINGS.history.delete}
        cancelLabel={STRINGS.history.cancel}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmDeleteProject(null)}
      />
    </>
  );
}
