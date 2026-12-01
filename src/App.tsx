import React, { useState, useRef, useEffect } from 'react';
import { Header } from './components/Header';
import { CrawlConfigPanel } from './components/CrawlConfigPanel';
import { CrawlProgress } from './components/CrawlProgress';
import { ImageTable } from './components/ImageTable';
import { ImageGrid } from './components/ImageGrid';
import { ImageDetailModal } from './components/ImageDetailModal';
import { StatsSummary } from './components/StatsSummary';
import { ExportModal } from './components/ExportModal';
import { CrawlOptions, CrawlProgressData, ExtractedImage } from './types';
import { LayoutGrid, Table, Trash2, Globe, Sparkles, FileSpreadsheet } from 'lucide-react';
import { User } from 'firebase/auth';
import { initAuth, googleSignIn, clearCachedToken, logout } from './utils/googleAuth';

export default function App() {
  // Crawl Options
  const [options, setOptions] = useState<CrawlOptions>({
    targetUrl: 'https://educa.ibge.gov.br/',
    maxPages: 20,
    sameDomainOnly: true,
    extractBackgrounds: true,
    extractSvg: true,
    mode: 'site',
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
  
  // UI View state
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selectedImage, setSelectedImage] = useState<ExtractedImage | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  // Google Workspace Auth State
  const [needsAuth, setNeedsAuth] = useState(true);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // SSE EventSource ref
  const eventSourceRef = useRef<EventSource | null>(null);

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
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, []);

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
    setOptions((prev) => ({ ...prev, targetUrl: url }));
  };

  // Stop Crawl
  const handleStopCrawl = () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setProgress((prev) => ({
      ...prev,
      status: 'stopped',
      logs: [...prev.logs, `[${new Date().toLocaleTimeString('pt-BR')}] Escaneamento interrompido pelo usuário.`],
    }));
  };

  // Start Crawl
  const handleStartCrawl = () => {
    // Reset state for new crawl
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    setImages([]);
    setSelectedIds(new Set());
    setProgress({
      status: 'crawling',
      pagesCrawled: 0,
      totalPagesQueued: 1,
      currentPageUrl: options.targetUrl,
      totalImagesFound: 0,
      uniqueImagesCount: 0,
      logs: [],
    });

    const params = new URLSearchParams({
      url: options.targetUrl,
      maxPages: options.maxPages.toString(),
      sameDomainOnly: options.sameDomainOnly.toString(),
      extractBackgrounds: options.extractBackgrounds.toString(),
      mode: options.mode,
    });

    const sse = new EventSource(`/api/crawl/stream?${params.toString()}`);
    eventSourceRef.current = sse;

    const seenKeys = new Set<string>();

    sse.addEventListener('init', (e) => {
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        status: 'crawling',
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
        totalPagesQueued: data.totalPagesQueued,
      }));
    });

    sse.addEventListener('image_found', (e) => {
      const imgObj = JSON.parse(e.data) as ExtractedImage;
      const key = `${imgObj.imageUrl}||${imgObj.pageUrl}`;
      
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        setImages((prev) => [imgObj, ...prev]);
        
        setProgress((prev) => ({
          ...prev,
          totalImagesFound: prev.totalImagesFound + 1,
          uniqueImagesCount: seenKeys.size,
        }));
      }
    });

    sse.addEventListener('complete', (e) => {
      const data = JSON.parse(e.data);
      setProgress((prev) => ({
        ...prev,
        status: 'completed',
        pagesCrawled: data.pagesCrawled,
      }));
      sse.close();
      eventSourceRef.current = null;
    });

    sse.onerror = (err) => {
      if (sse.readyState === EventSource.CLOSED) {
        return;
      }
      setProgress((prev) => {
        if (prev.status === 'completed') return prev;
        const newStatus = prev.uniqueImagesCount > 0 ? 'completed' : 'error';
        return {
          ...prev,
          status: newStatus,
          logs: [
            ...prev.logs,
            `[${new Date().toLocaleTimeString('pt-BR')}] ${
              newStatus === 'completed'
                ? 'Varredura finalizada.'
                : 'Conexão encerrada.'
            }`,
          ],
        };
      });
      sse.close();
      eventSourceRef.current = null;
    };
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
    if (selectedIds.size === images.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(images.map((i) => i.id)));
    }
  };

  const handleClearImages = () => {
    setImages([]);
    setSelectedIds(new Set());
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
        {images.length > 0 && <StatsSummary images={images} />}

        {/* Extracted Images Toolbar & Main Section */}
        {images.length > 0 ? (
          <div className="space-y-3">
            
            {/* View Mode & Actions Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white border border-slate-200 p-2.5 rounded-xl shadow-2xs">
              
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider pl-1">
                  Exibição ({images.length} Imagens)
                </span>
                
                {/* View Mode Toggle */}
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 ml-2">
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
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExportModal(true)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-lg transition-colors shadow-xs flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Exportar / Sheets</span>
                  {selectedIds.size > 0 && (
                    <span className="bg-emerald-800 text-white text-[10px] px-1.5 py-0.2 rounded font-mono font-bold">
                      {selectedIds.size}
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

            {/* Render View Table or Grid */}
            {viewMode === 'table' ? (
              <ImageTable
                images={images}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                onToggleSelectAll={handleToggleSelectAll}
                onOpenModal={setSelectedImage}
              />
            ) : (
              <ImageGrid
                images={images}
                selectedIds={selectedIds}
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
                Pronto para Extrair Imagens do Site
              </h2>
              <p className="text-xs text-slate-600 max-w-md mx-auto mb-5 leading-relaxed">
                Digite a URL do site desejado (ex: <strong>https://educa.ibge.gov.br/</strong>) e clique em <strong>Iniciar Busca</strong>. O robô varrerá todas as subpáginas acessíveis e extrairá as imagens e URLs em formato de tabela.
              </p>

              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setOptions((prev) => ({ ...prev, targetUrl: 'https://educa.ibge.gov.br/' }));
                    setTimeout(handleStartCrawl, 100);
                  }}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-xs uppercase tracking-wider rounded transition-colors shadow-xs flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Testar com IBGE Educa</span>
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
          images={images}
          selectedIds={selectedIds}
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
        <p>Buscador e Extrator de Imagens Web • High Density • Varrer site completo e listar imagens + URLs em tabela</p>
      </footer>

    </div>
  );
}
