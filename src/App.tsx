import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Header } from './components/Header';
import { CrawlConfigPanel } from './components/CrawlConfigPanel';
import { CrawlProgress } from './components/CrawlProgress';
import { ImageTable } from './components/ImageTable';
import { ImageGrid } from './components/ImageGrid';
import { ImageDetailModal } from './components/ImageDetailModal';
import { StatsSummary } from './components/StatsSummary';
import { ExportModal } from './components/ExportModal';
import { CrawlOptions, CrawlProgressData, ExtractedImage } from './types';
import {
  LayoutGrid,
  Table,
  Trash2,
  Globe,
  Sparkles,
  FileSpreadsheet,
  Filter,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { initAuth, googleSignIn, clearCachedToken, logout } from './utils/googleAuth';

export default function App() {
  // Crawl Options
  const [options, setOptions] = useState<CrawlOptions>({
    targetUrl: 'https://www.sogeografia.com.br',
    maxPages: 20,
    sameDomainOnly: true,
    extractBackgrounds: true,
    extractSvg: true,
    mode: 'site',
    pathPrefix: '/Conteudos/',
    requestDelayMs: 1000,
    boilerplateThresholdPercent: 20,
    minDimensionPx: 100,
  });

  // Crawl Progress State
  const [progress, setProgress] = useState<CrawlProgressData>({
    status: 'idle',
    pagesCrawled: 0,
    totalPagesQueued: 0,
    currentPageUrl: '',
    totalImagesFound: 0,
    uniqueImagesCount: 0,
    logs: [],
  });

  // Results State
  const [images, setImages] = useState<ExtractedImage[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showContentOnly, setShowContentOnly] = useState<boolean>(true);

  // On-demand Gemini Description State
  const [isDescribing, setIsDescribing] = useState(false);
  const [describeMessage, setDescribeMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // UI View state
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selectedImage, setSelectedImage] = useState<ExtractedImage | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  // Google Workspace Auth State
  const [needsAuth, setNeedsAuth] = useState(true);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // SSE EventSource ref & Crawl ID / reconnect refs
  const eventSourceRef = useRef<EventSource | null>(null);
  const activeCrawlIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const crawlFinishedRef = useRef<boolean>(false);

  // Initialize Firebase Auth listener & cleanup SSE on unmount
  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
        setNeedsAuth(false);
      },
      () => {
        setGoogleToken(null);
        setNeedsAuth(true);
      }
    );
    return () => {
      unsubscribe();
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, []);

  // Derived content vs discarded lists
  const contentImages = useMemo(() => images.filter((img) => !img.isBoilerplate), [images]);
  const discardedCount = images.length - contentImages.length;
  const displayedImages = useMemo(
    () => (showContentOnly ? contentImages : images),
    [showContentOnly, contentImages, images]
  );

  // Keep selectedIds consistent with active visibility filter
  const visibleSelectedIds = useMemo(() => {
    const visibleSet = new Set(displayedImages.map((i) => i.id));
    const filtered = new Set<string>();
    selectedIds.forEach((id) => {
      if (visibleSet.has(id)) filtered.add(id);
    });
    return filtered;
  }, [displayedImages, selectedIds]);

  const handleGoogleLogin = async (): Promise<string | null> => {
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn();
      if (result) {
        setGoogleToken(result.accessToken);
        setGoogleUser(result.user);
        setNeedsAuth(false);
        return result.accessToken;
      }
      return null;
    } catch (err) {
      console.error('Google login failed:', err);
      throw err;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await logout();
    setGoogleToken(null);
    setGoogleUser(null);
    setNeedsAuth(true);
  };

  const handleTokenExpired = () => {
    clearCachedToken();
    setGoogleToken(null);
    setNeedsAuth(true);
  };

  // Handle preset selection
  const handleSelectPreset = (url: string) => {
    setOptions((prev) => ({
      ...prev,
      targetUrl: url,
      pathPrefix: url.includes('sogeografia.com.br')
        ? '/Conteudos/'
        : prev.pathPrefix === '/Conteudos/'
        ? ''
        : prev.pathPrefix,
    }));
  };

  // Stop Crawl ("Parar e finalizar" -> executa pós-processamento no servidor antes de encerrar)
  const handleStopCrawl = async () => {
    const crawlId = activeCrawlIdRef.current;
    if (!crawlId) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      setProgress((prev) => ({
        ...prev,
        status: 'stopped',
        interruptedAtPages: prev.pagesCrawled,
      }));
      return;
    }

    setProgress((prev) => ({
      ...prev,
      status: 'stopping',
      logs: [
        ...prev.logs,
        `[${new Date().toLocaleTimeString('pt-BR')}] Solicitando parada e pós-processamento...`,
      ],
    }));

    try {
      const res = await fetch('/api/crawl/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ crawlId }),
      });
      if (!res.ok) {
        throw new Error('Falha ao sinalizar parada');
      }
    } catch {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      activeCrawlIdRef.current = null;
      setProgress((prev) => ({
        ...prev,
        status: 'stopped',
        interruptedAtPages: prev.pagesCrawled,
        logs: [
          ...prev.logs,
          `[${new Date().toLocaleTimeString('pt-BR')}] Varredura interrompida em ${prev.pagesCrawled} página(s).`,
        ],
      }));
    }
  };

  // Attach SSE listeners with automatic resume on proxy/network drop
  const connectCrawlSse = (streamUrl: string, crawlId: string, isResume: boolean) => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const sse = new EventSource(streamUrl);
    eventSourceRef.current = sse;

    sse.addEventListener('init', (e) => {
      reconnectAttemptsRef.current = 0;
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        status: prev.status === 'stopping' ? 'stopping' : 'crawling',
        pageLimit: data.maxPages || prev.pageLimit,
      }));
    });

    sse.addEventListener('snapshot', (e) => {
      const data = JSON.parse(e.data);
      if (Array.isArray(data.images)) {
        setImages((prev) => {
          const prevMap = new Map<string, ExtractedImage>(prev.map((p) => [p.id, p]));
          return (data.images as ExtractedImage[]).map((img) => {
            const old = prevMap.get(img.id);
            return old?.aiDescription
              ? {
                  ...img,
                  aiDescription: old.aiDescription,
                  aiType: old.aiType,
                  aiThemes: old.aiThemes,
                  aiSource: old.aiSource,
                }
              : img;
          });
        });
      }
      setProgress((prev) => ({
        ...prev,
        pagesCrawled: data.pagesCrawled ?? prev.pagesCrawled,
        pageLimit: data.pageLimit ?? prev.pageLimit,
        totalPagesQueued: data.totalPagesQueued ?? prev.totalPagesQueued,
        currentPageUrl: data.currentPageUrl ?? prev.currentPageUrl,
        totalImagesFound: Array.isArray(data.images) ? data.images.length : prev.totalImagesFound,
        uniqueImagesCount: Array.isArray(data.images) ? data.images.length : prev.uniqueImagesCount,
        logs: Array.isArray(data.logs) ? data.logs : prev.logs,
      }));
    });

    sse.addEventListener('log', (e) => {
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        logs: [...prev.logs, data.message],
      }));
    });

    sse.addEventListener('page_start', (e) => {
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        currentPageUrl: data.currentPageUrl,
        pagesCrawled: data.pagesCrawled,
        pageLimit: data.pageLimit || prev.pageLimit,
        totalPagesQueued: data.totalPagesQueued,
      }));
    });

    sse.addEventListener('page_done', (e) => {
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        pagesCrawled: data.pagesCrawled,
        pageLimit: data.pageLimit || prev.pageLimit,
        totalPagesQueued: data.totalPagesQueued,
        uniqueImagesCount: data.uniqueImagesCount ?? prev.uniqueImagesCount,
      }));
    });

    sse.addEventListener('image_found', (e) => {
      const imgObj = JSON.parse(e.data) as ExtractedImage;
      setImages((prev) => {
        if (prev.some((i) => i.id === imgObj.id)) return prev;
        const next = [imgObj, ...prev];
        setProgress((p) => ({
          ...p,
          totalImagesFound: next.length,
          uniqueImagesCount: next.length,
        }));
        return next;
      });
    });

    sse.addEventListener('image_updated', (e) => {
      const updatedImg = JSON.parse(e.data) as ExtractedImage;
      setImages((prev) => prev.map((img) => (img.id === updatedImg.id ? updatedImg : img)));
    });

    sse.addEventListener('images_finalized', (e) => {
      const data = JSON.parse(e.data);
      if (Array.isArray(data.images)) {
        setImages(data.images);
        setProgress((prev) => ({
          ...prev,
          totalImagesFound: data.images.length,
          uniqueImagesCount: data.images.length,
        }));
      }
    });

    sse.addEventListener('complete', (e) => {
      crawlFinishedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        status: data.stoppedEarly ? 'stopped' : 'completed',
        pagesCrawled: data.pagesCrawled,
        interruptedAtPages: data.stoppedEarly ? data.pagesCrawled : undefined,
        stopReason: data.stopReason,
        hasFatalPageError: Boolean(data.hasFatalPageError),
      }));
      sse.close();
      eventSourceRef.current = null;
      activeCrawlIdRef.current = null;
    });

    sse.onerror = () => {
      if (crawlFinishedRef.current || activeCrawlIdRef.current !== crawlId) {
        sse.close();
        return;
      }

      sse.close();
      eventSourceRef.current = null;

      // Tenta reconectar automaticamente (sobrevive a timeouts de ~5 min do proxy/Cloud Run em varreduras longas)
      if (reconnectAttemptsRef.current < 6) {
        reconnectAttemptsRef.current += 1;
        const attempt = reconnectAttemptsRef.current;
        if (!isResume || attempt === 1) {
          setProgress((prev) => ({
            ...prev,
            logs: [
              ...prev.logs,
              `[${new Date().toLocaleTimeString('pt-BR')}] Conexão SSE oscilou; reconectando automaticamente (tentativa ${attempt}/6)...`,
            ],
          }));
        }
        reconnectTimerRef.current = setTimeout(() => {
          if (crawlFinishedRef.current || activeCrawlIdRef.current !== crawlId) return;
          const resumeParams = new URLSearchParams({ crawlId, resume: '1' });
          connectCrawlSse(`/api/crawl/stream?${resumeParams.toString()}`, crawlId, true);
        }, 1500);
        return;
      }

      // Preserva tudo que já chegou se a conexão cair definitivamente
      setProgress((prev) => {
        if (prev.status === 'completed' || prev.status === 'stopped') return prev;
        return {
          ...prev,
          status: 'stopped',
          interruptedAtPages: prev.pagesCrawled,
          stopReason: 'A conexão com o servidor caiu e não pôde ser restabelecida. Resultados parciais preservados.',
          logs: [
            ...prev.logs,
            `[${new Date().toLocaleTimeString('pt-BR')}] Varredura interrompida em ${prev.pagesCrawled} página(s). Resultados parciais mantidos.`,
          ],
        };
      });
      activeCrawlIdRef.current = null;
    };
  };

  // Start Crawl
  const handleStartCrawl = (overrideOptions?: Partial<CrawlOptions>) => {
    const effectiveOptions = overrideOptions ? { ...options, ...overrideOptions } : options;
    if (overrideOptions) {
      setOptions(effectiveOptions);
    }

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const crawlId = `crawl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    activeCrawlIdRef.current = crawlId;
    crawlFinishedRef.current = false;
    reconnectAttemptsRef.current = 0;

    setImages([]);
    setSelectedIds(new Set());
    setDescribeMessage(null);
    setProgress({
      status: 'crawling',
      pagesCrawled: 0,
      pageLimit: effectiveOptions.mode === 'single' ? 1 : effectiveOptions.maxPages,
      totalPagesQueued: 1,
      currentPageUrl: effectiveOptions.targetUrl,
      totalImagesFound: 0,
      uniqueImagesCount: 0,
      logs: [],
      stopReason: undefined,
      hasFatalPageError: false,
    });

    const params = new URLSearchParams({
      crawlId,
      url: effectiveOptions.targetUrl,
      maxPages: effectiveOptions.maxPages.toString(),
      sameDomainOnly: effectiveOptions.sameDomainOnly.toString(),
      extractBackgrounds: effectiveOptions.extractBackgrounds.toString(),
      mode: effectiveOptions.mode,
      pathPrefix: effectiveOptions.pathPrefix.trim(),
      requestDelayMs: effectiveOptions.requestDelayMs.toString(),
      boilerplateThresholdPercent: effectiveOptions.boilerplateThresholdPercent.toString(),
      minDimensionPx: effectiveOptions.minDimensionPx.toString(),
    });

    connectCrawlSse(`/api/crawl/stream?${params.toString()}`, crawlId, false);
  };

  // On-demand Gemini AI description for up to 20 selected images
  const handleDescribeSelected = async () => {
    const selectedImgs = displayedImages.filter((i) => visibleSelectedIds.has(i.id));
    if (selectedImgs.length === 0) return;

    if (selectedImgs.length > 20) {
      setDescribeMessage({
        type: 'error',
        text: `Você selecionou ${selectedImgs.length} imagens. Selecione no máximo 20 imagens por vez para descrever com IA.`,
      });
      return;
    }

    setIsDescribing(true);
    setDescribeMessage(null);

    try {
      const res = await fetch('/api/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrls: selectedImgs.map((i) => i.imageUrl),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Erro HTTP ${res.status} ao descrever imagens.`);
      }

      const resultMap = new Map<string, any>();
      for (const item of data.results || []) {
        if (item && item.imageUrl && !item.error) {
          resultMap.set(item.imageUrl, item);
        }
      }

      setImages((prev) =>
        prev.map((img) => {
          const ai = resultMap.get(img.imageUrl);
          if (!ai) return img;
          const existingCredit = img.sourceCredit || img.aiSource;
          return {
            ...img,
            aiDescription: ai.descricao,
            aiType: ai.tipo,
            aiThemes: ai.temas,
            aiSource: existingCredit ? img.aiSource : (ai.fonte_visivel ?? null),
          };
        })
      );

      // Update open detail modal if needed
      if (selectedImage && resultMap.has(selectedImage.imageUrl)) {
        const ai = resultMap.get(selectedImage.imageUrl);
        setSelectedImage((prev) => {
          if (!prev) return null;
          const existingCredit = prev.sourceCredit || prev.aiSource;
          return {
            ...prev,
            aiDescription: ai.descricao,
            aiType: ai.tipo,
            aiThemes: ai.temas,
            aiSource: existingCredit ? prev.aiSource : (ai.fonte_visivel ?? null),
          };
        });
      }

      const errorsCount = (data.results || []).filter((r: any) => r.error).length;
      setDescribeMessage({
        type: resultMap.size > 0 ? 'success' : 'error',
        text:
          resultMap.size > 0
            ? `${resultMap.size} imagem(ns) descrita(s) com IA${errorsCount > 0 ? ` (${errorsCount} falhou)` : ''}.`
            : 'Nenhuma imagem pôde ser analisada pela IA.',
      });
    } catch (err: any) {
      setDescribeMessage({
        type: 'error',
        text: err?.message || 'Erro ao chamar o serviço de descrição com IA.',
      });
    } finally {
      setIsDescribing(false);
    }
  };

  // Toggle selection
  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (visibleSelectedIds.size === displayedImages.length && displayedImages.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(displayedImages.map((i) => i.id)));
    }
  };

  const handleClearImages = () => {
    setImages([]);
    setSelectedIds(new Set());
    setDescribeMessage(null);
    setProgress((prev) => ({ ...prev, status: 'idle', totalImagesFound: 0, uniqueImagesCount: 0 }));
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 font-sans antialiased flex flex-col selection:bg-indigo-500/20 selection:text-indigo-700">
      
      {/* Top Navigation Bar */}
      <Header
        onSelectPreset={handleSelectPreset}
        activeUrl={options.targetUrl}
        googleUser={googleUser}
        needsAuth={needsAuth}
        isLoggingIn={isLoggingIn}
        onGoogleLogin={() => {
          handleGoogleLogin().catch(() => {});
        }}
        onGoogleLogout={handleGoogleLogout}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 space-y-4">
        
        {/* Configuration Panel */}
        <CrawlConfigPanel
          options={options}
          onChangeOptions={setOptions}
          onStartCrawl={handleStartCrawl}
          isCrawling={progress.status === 'crawling'}
        />

        {/* Live Crawl Progress Bar & Stats */}
        {progress.status !== 'idle' && (
          <CrawlProgress progress={progress} onStopCrawl={handleStopCrawl} />
        )}

        {/* Dashboard Analytics Bar */}
        {images.length > 0 && (
          <StatsSummary
            images={displayedImages}
            contentCount={contentImages.length}
            discardedCount={discardedCount}
          />
        )}

        {/* Extracted Images Toolbar & Main Section */}
        {images.length > 0 ? (
          <div className="space-y-3">
            
            {/* View Mode, Content Filter Toggle & Actions Header */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-white border border-slate-200 p-2.5 rounded-xl shadow-2xs">
              
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider pl-1">
                  Exibição ({displayedImages.length})
                </span>
                
                {/* View Mode Toggle */}
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button
                    onClick={() => setViewMode('table')}
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition-all flex items-center gap-1 ${
                      viewMode === 'table'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Table className="w-3.5 h-3.5" />
                    <span>Tabela</span>
                  </button>
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition-all flex items-center gap-1 ${
                      viewMode === 'grid'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Galeria</span>
                  </button>
                </div>

                {/* Toggle: Mostrar só imagens de conteúdo + contador */}
                <label className="inline-flex items-center gap-2 px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer select-none text-xs">
                  <input
                    type="checkbox"
                    checked={showContentOnly}
                    onChange={(e) => setShowContentOnly(e.target.checked)}
                    className="rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
                  />
                  <Filter className="w-3 h-3 text-indigo-600" />
                  <span className="font-semibold text-slate-700">Mostrar só imagens de conteúdo</span>
                  <span className="font-mono text-[11px] text-slate-500 bg-white px-1.5 py-0.2 rounded border border-slate-200">
                    {contentImages.length} de conteúdo / {discardedCount} descartadas
                  </span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleDescribeSelected}
                  disabled={isDescribing || visibleSelectedIds.size === 0 || visibleSelectedIds.size > 20}
                  title={
                    visibleSelectedIds.size === 0
                      ? 'Selecione de 1 a 20 imagens na lista para descrever com IA'
                      : visibleSelectedIds.size > 20
                      ? 'Selecione no máximo 20 imagens por vez'
                      : 'Gerar descrição, tipo e temas geográficos com Gemini'
                  }
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg transition-colors shadow-xs flex items-center gap-1.5"
                >
                  {isDescribing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isDescribing ? 'Descrevendo...' : 'Descrever selecionadas com IA'}
                  </span>
                  {visibleSelectedIds.size > 0 && (
                    <span className="bg-indigo-800 text-white text-[10px] px-1.5 py-0.2 rounded font-mono font-bold">
                      {visibleSelectedIds.size}/20
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowExportModal(true)}
                  disabled={displayedImages.length === 0}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg transition-colors shadow-xs flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Exportar / Sheets</span>
                  {visibleSelectedIds.size > 0 && (
                    <span className="bg-emerald-800 text-white text-[10px] px-1.5 py-0.2 rounded font-mono font-bold">
                      {visibleSelectedIds.size}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleClearImages}
                  disabled={progress.status === 'crawling'}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 hover:text-rose-600 font-semibold text-xs rounded transition-colors border border-slate-300 flex items-center gap-1"
                  title="Limpar resultados"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Limpar</span>
                </button>
              </div>

            </div>

            {describeMessage && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                  describeMessage.type === 'success'
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {describeMessage.type === 'success' ? (
                  <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{describeMessage.text}</span>
              </div>
            )}

            {/* Render View Table or Grid */}
            {viewMode === 'table' ? (
              <ImageTable
                images={displayedImages}
                selectedIds={visibleSelectedIds}
                onToggleSelect={handleToggleSelect}
                onToggleSelectAll={handleToggleSelectAll}
                onOpenModal={setSelectedImage}
              />
            ) : (
              <ImageGrid
                images={displayedImages}
                selectedIds={visibleSelectedIds}
                onToggleSelect={handleToggleSelect}
                onOpenModal={setSelectedImage}
              />
            )}

          </div>
        ) : (
          /* Empty State Welcome */
          progress.status === 'idle' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto my-6 shadow-xs">
              <div className="w-14 h-14 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center justify-center mx-auto mb-3">
                <Globe className="w-7 h-7" />
              </div>
              <h2 className="text-base font-bold text-slate-900 mb-1">
                Banco de Imagens Educacionais de Geografia
              </h2>
              <p className="text-xs text-slate-600 max-w-md mx-auto mb-5 leading-relaxed">
                Digite a URL do site educativo (ex: <strong>https://www.sogeografia.com.br</strong> com caminho <code>/Conteudos/</code> ou <strong>https://educa.ibge.gov.br/</strong>) para extrair mapas, gráficos, fotos e esquemas filtrando automaticamente logos e ícones.
              </p>

              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() =>
                    handleStartCrawl({
                      targetUrl: 'https://www.sogeografia.com.br',
                      pathPrefix: '/Conteudos/',
                    })
                  }
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-xs uppercase tracking-wider rounded transition-colors shadow-xs flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Testar com Só Geografia</span>
                </button>
              </div>
            </div>
          )
        )}

      </main>

      {/* Image Detail Lightbox Modal */}
      <ImageDetailModal
        image={selectedImage}
        onClose={() => setSelectedImage(null)}
      />

      {/* Export Options Modal */}
      {showExportModal && (
        <ExportModal
          images={displayedImages}
          selectedIds={visibleSelectedIds}
          onClose={() => setShowExportModal(false)}
          googleUser={googleUser}
          googleToken={googleToken}
          needsAuth={needsAuth}
          isLoggingIn={isLoggingIn}
          onGoogleLogin={handleGoogleLogin}
          onTokenExpired={handleTokenExpired}
        />
      )}

      {/* Footer */}
      <footer className="h-8 border-t border-slate-200 bg-slate-100 text-[10px] text-slate-500 font-medium flex items-center justify-center px-4">
        <p>Buscador e Extrator de Imagens Web • Banco de Imagens de Geografia • Filtro automático de moldura e exportação para Google Sheets</p>
      </footer>

    </div>
  );
}
