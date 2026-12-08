'use client';

import { useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Eraser,
  Film,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatRelativeTimeBn } from '@/lib/db';
import { STRINGS } from '@/lib/strings';
import type { VideoProject } from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';

interface HomeViewProps {
  script: string;
  onScriptChange: (value: string) => void;
  onCreateProject: () => Promise<void>;
  projects: VideoProject[];
  projectsLoaded: boolean;
  onOpenProject: (project: VideoProject) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
}

export default function HomeView({
  script,
  onScriptChange,
  onCreateProject,
  projects,
  projectsLoaded,
  onOpenProject,
  onDeleteProject,
}: HomeViewProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [emptyHint, setEmptyHint] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const trimmedScript = script.trim();
  const charCount = script.length;
  const lineCount =
    trimmedScript.length === 0
      ? 0
      : script.split('\n').filter((line) => line.trim().length > 0).length;

  const handleCreateClick = async () => {
    if (!trimmedScript) {
      setEmptyHint(true);
      textareaRef.current?.focus();
      return;
    }
    setEmptyHint(false);
    setIsSaving(true);
    try {
      await onCreateProject();
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectExample = (exampleScript: string) => {
    onScriptChange(exampleScript);
    setEmptyHint(false);
    textareaRef.current?.focus();
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId) return;
    const idToDelete = pendingDeleteId;
    setPendingDeleteId(null);
    await onDeleteProject(idToDelete);
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left / Main: Script Composer */}
        <section
          aria-labelledby="home-composer-heading"
          className="lg:col-span-7"
        >
          <div className="mb-5">
            <h1
              id="home-composer-heading"
              className="text-balance text-2xl font-semibold tracking-tight text-[#F3F4F8] sm:text-3xl"
            >
              {STRINGS.home.heading}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#A1A7B8] sm:text-base">
              {STRINGS.home.subheading}
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#141721] p-4 sm:p-5">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <label
                htmlFor="jexra-script-input"
                className="text-sm font-medium text-[#E2E5EE]"
              >
                {STRINGS.home.scriptLabel}
              </label>

              {script.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onScriptChange('');
                    setEmptyHint(false);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[#A1A7B8] transition-colors duration-150 hover:bg-white/[0.05] hover:text-[#F3F4F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
                >
                  <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{STRINGS.home.clearScript}</span>
                </button>
              ) : null}
            </div>

            <textarea
              id="jexra-script-input"
              ref={textareaRef}
              value={script}
              onChange={(event) => {
                onScriptChange(event.target.value);
                if (emptyHint && event.target.value.trim().length > 0) {
                  setEmptyHint(false);
                }
              }}
              rows={7}
              placeholder={STRINGS.home.scriptPlaceholder}
              className="w-full resize-y rounded-xl border border-white/[0.08] bg-[#0E1119] p-4 text-base leading-relaxed text-[#F3F4F8] placeholder:text-[#6F7689] transition-colors duration-150 focus:border-[#6D6AF6]/70 focus:outline-none focus:ring-2 focus:ring-[#6D6AF6]/25 min-h-[180px] sm:min-h-[210px]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6F7689] tabular-nums">
              <div className="flex items-center gap-2">
                <span>
                  {charCount} {STRINGS.home.charCountSuffix}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {lineCount} {STRINGS.home.lineCountSuffix}
                </span>
              </div>
              {emptyHint ? (
                <span className="text-amber-300" role="status">
                  {STRINGS.home.emptyScriptHint}
                </span>
              ) : null}
            </div>

            {/* 3 Example Script Chips */}
            <div className="mt-5 border-t border-white/[0.07] pt-4">
              <p className="mb-2.5 text-xs font-medium text-[#A1A7B8]">
                {STRINGS.home.examplesHeading}
              </p>
              <div className="flex flex-wrap gap-2">
                {STRINGS.exampleScripts.map((example) => {
                  const isSelected = script.trim() === example.script.trim();
                  return (
                    <button
                      key={example.id}
                      type="button"
                      onClick={() => handleSelectExample(example.script)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                          : 'border-white/[0.08] bg-[#1B1F2C] text-[#D2D6E2] hover:border-white/[0.16] hover:bg-[#222738]'
                      }`}
                    >
                      <Sparkles
                        className="h-3.5 w-3.5 text-[#8A87FA]"
                        aria-hidden="true"
                      />
                      <span>{example.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Action */}
            <div className="mt-5">
              <button
                type="button"
                onClick={handleCreateClick}
                disabled={isSaving}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-6 text-base font-semibold text-white transition-all duration-150 hover:bg-[#7A77F8] active:scale-[0.99] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
              >
                <span>{STRINGS.home.createVideoCta}</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Recent Projects */}
        <section
          aria-labelledby="home-recent-heading"
          className="lg:col-span-5"
        >
          <div className="mb-3.5 flex items-center justify-between gap-3">
            <h2
              id="home-recent-heading"
              className="text-base font-semibold text-[#F3F4F8]"
            >
              {STRINGS.home.recentHeading}
            </h2>
            {projectsLoaded && projects.length > 0 ? (
              <span className="text-xs text-[#6F7689] tabular-nums">
                {projects.length}
              </span>
            ) : null}
          </div>

          {!projectsLoaded ? (
            <div
              aria-busy="true"
              className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#141721] p-4"
            >
              {[1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="h-[64px] animate-pulse rounded-xl bg-[#1B1F2C]"
                />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#141721] px-6 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#A1A7B8]">
                <Film className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#E2E5EE]">
                {STRINGS.home.recentEmptyTitle}
              </p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#6F7689]">
                {STRINGS.home.recentEmptyBody}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
              {projects.map((project) => (
                <div
                  key={project.id}
                  className="flex items-center gap-2 px-3 py-2.5 transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl hover:bg-white/[0.025]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(project)}
                    className="flex min-h-[52px] min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                  >
                    <span className="w-full truncate text-sm font-medium text-[#F3F4F8]">
                      {project.title}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#6F7689] tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatRelativeTimeBn(project.updatedAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.aspectRatio}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.resolution}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.length}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.style}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPendingDeleteId(project.id)}
                    aria-label={`${STRINGS.home.deleteProjectAria}: ${project.title}`}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#6F7689] transition-colors duration-150 hover:bg-red-500/12 hover:text-red-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title={STRINGS.home.deleteDialogTitle}
        body={STRINGS.home.deleteDialogBody}
        confirmLabel={STRINGS.home.confirmDelete}
        cancelLabel={STRINGS.home.cancel}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
