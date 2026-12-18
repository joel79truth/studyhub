import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Sparkles,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  FileText,
  Search,
  CheckSquare,
  Square,
  ExternalLink,
  Loader2,
  StopCircle,
  Play,
} from 'lucide-react';
import { supabase } from '../supabase';
import API_BASE_URL from '../lib/apiConfig';

export default function AdminExtractTab({ onCountChange }) {
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [itemStatus, setItemStatus] = useState({}); // { [id]: { state: 'extracting'|'done'|'error', extracted?: number, message?: string } }
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 });
  const stopRequestedRef = useRef(false);

  const getToken = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  }, []);

  const fetchUnextracted = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = await getToken();
      if (!token) throw new Error('Please sign in to view un-extracted papers.');

      const res = await fetch(`${API_BASE_URL}/api/exam/unprocessed-papers`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Failed to load papers (${res.status})`);

      const list = Array.isArray(json.papers) ? json.papers : [];
      setPapers(list);
      onCountChange?.(list.length);
      setSelectedIds((prev) => {
        const valid = new Set(list.map((p) => p.id));
        const next = new Set();
        for (const id of prev) {
          if (valid.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err) {
      setError(err?.message || 'Could not load un-extracted papers.');
    } finally {
      setLoading(false);
    }
  }, [getToken, onCountChange]);

  useEffect(() => {
    fetchUnextracted();
  }, [fetchUnextracted]);

  const filteredPapers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return papers;
    return papers.filter((p) =>
      [p.course, p.program, p.file_name, p.title, p.year, p.exam_type]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [papers, search]);

  const pendingFiltered = useMemo(
    () => filteredPapers.filter((p) => itemStatus[p.id]?.state !== 'done'),
    [filteredPapers, itemStatus]
  );

  const allFilteredSelected =
    pendingFiltered.length > 0 && pendingFiltered.every((p) => selectedIds.has(p.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pendingFiltered.forEach((p) => next.delete(p.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pendingFiltered.forEach((p) => next.add(p.id));
        return next;
      });
    }
  };

  const toggleOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const extractSinglePaper = useCallback(async (paperId, tokenOverride = null) => {
    const token = tokenOverride || (await getToken());
    if (!token) throw new Error('Authentication session expired.');

    setItemStatus((prev) => ({
      ...prev,
      [paperId]: { state: 'extracting' },
    }));

    try {
      const res = await fetch(`${API_BASE_URL}/api/exam/batch-upload-past-papers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ paperIds: [paperId] }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `Extraction failed (${res.status})`);
      }

      const result = Array.isArray(json.results) ? json.results[0] : null;
      if (!result || !result.success) {
        throw new Error(result?.error || 'No valid questions extracted');
      }

      setItemStatus((prev) => ({
        ...prev,
        [paperId]: {
          state: 'done',
          extracted: result.extracted ?? 0,
          flagged: result.flagged_for_review ?? 0,
        },
      }));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(paperId);
        return next;
      });
      return true;
    } catch (err) {
      setItemStatus((prev) => ({
        ...prev,
        [paperId]: {
          state: 'error',
          message: err?.message || 'Extraction failed',
        },
      }));
      return false;
    }
  }, [getToken]);

  const handleExtractSelected = async () => {
    const ids = pendingFiltered.filter((p) => selectedIds.has(p.id)).map((p) => p.id);
    if (!ids.length || isBatchRunning) return;

    stopRequestedRef.current = false;
    setIsBatchRunning(true);
    setBatchProgress({ done: 0, total: ids.length });

    try {
      const token = await getToken();
      let done = 0;
      for (const id of ids) {
        if (stopRequestedRef.current) break;
        await extractSinglePaper(id, token);
        done += 1;
        setBatchProgress({ done, total: ids.length });
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  const remainingCount = useMemo(
    () => papers.filter((p) => itemStatus[p.id]?.state !== 'done').length,
    [papers, itemStatus]
  );

  useEffect(() => {
    onCountChange?.(remainingCount);
  }, [remainingCount, onCountChange]);

  return (
    <section className="bg-white rounded-2xl p-3.5 sm:p-5 border border-slate-200/90 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Sparkles size={16} className="text-amber-500 flex-shrink-0" />
            <span>Extract Questions for Quizzes</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
              {remainingCount} pending
            </span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Un-extracted past papers appear here. Extract them so their questions become available in Quizzes, Exam Focus, and Last-Minute review.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchUnextracted}
          disabled={loading || isBatchRunning}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search & Bulk Actions */}
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by course, program, year, or filename..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={pendingFiltered.length === 0 || isBatchRunning}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors disabled:opacity-50"
          >
            {allFilteredSelected ? <CheckSquare size={14} className="text-amber-600" /> : <Square size={14} />}
            <span>{allFilteredSelected ? 'Deselect All' : `Select All (${pendingFiltered.length})`}</span>
          </button>

          {isBatchRunning ? (
            <button
              type="button"
              onClick={() => { stopRequestedRef.current = true; }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-colors"
            >
              <StopCircle size={14} />
              <span>Stop ({batchProgress.done}/{batchProgress.total})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExtractSelected}
              disabled={selectedIds.size === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white shadow-sm transition-all disabled:opacity-40"
            >
              <Play size={13} />
              <span>Extract Selected ({selectedIds.size})</span>
            </button>
          )}
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
          <div className="flex-1">{error}</div>
        </div>
      )}

      {/* Loading / Empty / List */}
      {loading ? (
        <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 size={24} className="animate-spin text-amber-500" />
          <span className="text-xs font-medium">Loading un-extracted papers...</span>
        </div>
      ) : filteredPapers.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <CheckCircle2 size={32} className="mx-auto text-emerald-500" />
          <p className="text-sm font-bold text-slate-800">
            {papers.length === 0 ? 'All past papers are extracted!' : 'No matching papers found'}
          </p>
          <p className="text-xs text-slate-500">
            {papers.length === 0
              ? 'Every uploaded past paper has already been processed into quiz questions.'
              : 'Try clearing your search filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
          {filteredPapers.map((paper) => {
            const status = itemStatus[paper.id];
            const isDone = status?.state === 'done';
            const isExtracting = status?.state === 'extracting';
            const isError = status?.state === 'error' || (!status && paper.processing_status === 'error');
            const errorMsg = status?.message || paper.processing_error;
            const isSelected = selectedIds.has(paper.id);
            const displayName = paper.title || paper.file_name || paper.course || 'Untitled Paper';

            return (
              <div
                key={paper.id}
                className={`flex items-start sm:items-center gap-3 p-3 rounded-xl border transition-colors ${
                  isDone
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : isError
                    ? 'bg-rose-50/40 border-rose-200'
                    : isSelected
                    ? 'bg-amber-50/50 border-amber-300'
                    : 'bg-slate-50/60 border-slate-200/80 hover:border-slate-300'
                }`}
              >
                <button
                  type="button"
                  disabled={isDone || isExtracting || isBatchRunning}
                  onClick={() => toggleOne(paper.id)}
                  className="mt-0.5 sm:mt-0 text-slate-500 hover:text-amber-600 disabled:opacity-40 flex-shrink-0"
                  aria-label={`Select ${displayName}`}
                >
                  {isDone ? (
                    <CheckCircle2 size={18} className="text-emerald-600" />
                  ) : isSelected ? (
                    <CheckSquare size={18} className="text-amber-600" />
                  ) : (
                    <Square size={18} />
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <FileText size={14} className="text-indigo-500 flex-shrink-0" />
                    <span className="text-xs font-bold text-slate-900 truncate max-w-[260px] sm:max-w-md">
                      {paper.course || displayName}
                    </span>
                    {paper.year && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                        {paper.year}
                      </span>
                    )}
                    {paper.semester && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                        Sem {paper.semester}
                      </span>
                    )}
                    {paper.exam_type && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium uppercase">
                        {paper.exam_type.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-500 truncate">
                    {paper.program || 'Unknown Program'} • {displayName}
                  </p>

                  {isDone && (
                    <p className="text-[11px] font-bold text-emerald-700">
                      Extracted {status.extracted} question{status.extracted === 1 ? '' : 's'}
                      {status.flagged ? ` (${status.flagged} flagged for review)` : ''}
                    </p>
                  )}

                  {isError && errorMsg && (
                    <p className="text-[11px] text-rose-700 font-medium break-words">
                      Error: {errorMsg}
                    </p>
                  )}

                  {!paper.course_id && (
                    <p className="text-[11px] text-amber-700 font-medium">
                      Missing course_id — may require re-upload if extraction fails.
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {paper.file_url && (
                    <a
                      href={paper.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-white border border-transparent hover:border-slate-200 transition-colors"
                      title="Open paper file"
                    >
                      <ExternalLink size={14} />
                    </a>
                  )}

                  {!isDone && (
                    <button
                      type="button"
                      disabled={isExtracting || isBatchRunning}
                      onClick={() => extractSinglePaper(paper.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors disabled:opacity-50"
                    >
                      {isExtracting ? (
                        <>
                          <Loader2 size={12} className="animate-spin" />
                          <span>Extracting...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={12} />
                          <span>Extract</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
