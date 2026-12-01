import React from 'react';
import {
  Layers,
  Play,
  Settings2,
  ShieldCheck,
  Globe,
  Info,
  FolderTree,
  Clock,
  Filter,
  Maximize,
} from 'lucide-react';
import { CrawlOptions } from '../types';

interface CrawlConfigPanelProps {
  options: CrawlOptions;
  onChangeOptions: (newOptions: CrawlOptions) => void;
  onStartCrawl: () => void;
  isCrawling: boolean;
}

function formatEstimatedTime(totalMs: number): string {
  const totalSeconds = Math.max(1, Math.round(totalMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (seconds === 0) return `${minutes} min`;
  return `${minutes} min ${seconds} s`;
}

export const CrawlConfigPanel: React.FC<CrawlConfigPanelProps> = ({
  options,
  onChangeOptions,
  onStartCrawl,
  isCrawling,
}) => {
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!options.targetUrl.trim()) return;
    onStartCrawl();
  };

  const effectivePages = options.mode === 'single' ? 1 : options.maxPages;
  const estimatedWaitMs = Math.max(0, effectivePages - 1) * options.requestDelayMs;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm text-slate-800">
      <form onSubmit={handleSubmit} className="space-y-4">
        
        {/* Main URL Input + Path Prefix */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-8">
            <label htmlFor="targetUrl" className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1">
              URL do Site Alvo (Escaneamento Completo)
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3 text-slate-400 pointer-events-none">
                <Globe className="w-4 h-4 text-indigo-500" />
              </div>
              <input
                id="targetUrl"
                type="text"
                value={options.targetUrl}
                onChange={(e) => onChangeOptions({ ...options, targetUrl: e.target.value })}
                placeholder="Ex: https://www.sogeografia.com.br"
                disabled={isCrawling}
                required
                className="w-full bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-lg pl-9 pr-32 py-2.5 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors font-mono"
              />
              <button
                type="submit"
                disabled={isCrawling || !options.targetUrl.trim()}
                className="absolute right-1.5 px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white font-semibold text-xs uppercase tracking-wider rounded transition-colors shadow-sm flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isCrawling ? 'Varrendo...' : 'Iniciar Busca'}</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-4">
            <label htmlFor="pathPrefix" className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-1">
              <FolderTree className="w-3 h-3 text-indigo-500" />
              Restringir ao caminho (opcional)
            </label>
            <input
              id="pathPrefix"
              type="text"
              value={options.pathPrefix}
              onChange={(e) => onChangeOptions({ ...options, pathPrefix: e.target.value })}
              placeholder="Ex: /Conteudos/"
              disabled={isCrawling || options.mode === 'single'}
              className="w-full bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors font-mono disabled:opacity-50"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 -mt-2">
          <p className="text-[11px] text-slate-500 flex items-center gap-1">
            <Info className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>
              A página inicial é sempre visitada. Com <strong>Restringir ao caminho</strong> (ex: <code>/Conteudos/</code>), só links com esse prefixo entram na fila. Respeita <code>/robots.txt</code>.
            </span>
          </p>
          <span className="text-[11px] font-mono text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded shrink-0 self-start sm:self-auto">
            Tempo estimado: ~{options.mode === 'single' ? '2 s' : formatEstimatedTime(estimatedWaitMs)}
          </span>
        </div>

        {/* Configuration Options */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          
          {/* Mode Selector */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-1">
              <Layers className="w-3 h-3 text-indigo-600" />
              Modo de Escaneamento
            </label>
            <div className="grid grid-cols-2 gap-1 bg-white p-1 rounded border border-slate-200">
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, mode: 'site' })}
                disabled={isCrawling}
                className={`px-2 py-1 rounded text-xs font-semibold transition-all ${
                  options.mode === 'site'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todas as Páginas
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, mode: 'single' })}
                disabled={isCrawling}
                className={`px-2 py-1 rounded text-xs font-semibold transition-all ${
                  options.mode === 'single'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Página Inicial
              </button>
            </div>
          </div>

          {/* Max Pages (up to 1000) */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Settings2 className="w-3 h-3 text-indigo-600" />
                Limite de Páginas (máx. 1000)
              </span>
            </label>
            <div className="flex items-center gap-2 mt-1.5">
              <input
                type="range"
                min="5"
                max="1000"
                step="5"
                value={options.maxPages}
                disabled={isCrawling || options.mode === 'single'}
                onChange={(e) => onChangeOptions({ ...options, maxPages: parseInt(e.target.value, 10) })}
                className="flex-1 accent-indigo-600 bg-slate-200 h-1.5 rounded cursor-pointer disabled:opacity-40"
              />
              <input
                type="number"
                min={1}
                max={1000}
                value={options.mode === 'single' ? 1 : options.maxPages}
                disabled={isCrawling || options.mode === 'single'}
                onChange={(e) => {
                  const val = Math.min(1000, Math.max(1, parseInt(e.target.value, 10) || 1));
                  onChangeOptions({ ...options, maxPages: val });
                }}
                className="w-16 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs font-mono font-bold text-indigo-700 text-center disabled:opacity-40"
              />
            </div>
          </div>

          {/* Request Interval & Boilerplate Filters */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-indigo-600" />
                  Intervalo
                </span>
                <span className="text-indigo-600 font-mono font-bold text-[11px]">
                  {options.requestDelayMs} ms
                </span>
              </label>
              <input
                type="range"
                min="500"
                max="5000"
                step="250"
                value={options.requestDelayMs}
                disabled={isCrawling || options.mode === 'single'}
                onChange={(e) => onChangeOptions({ ...options, requestDelayMs: parseInt(e.target.value, 10) })}
                className="w-full accent-indigo-600 bg-slate-200 h-1.5 rounded cursor-pointer disabled:opacity-40 mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/80">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase flex items-center gap-0.5" title="Descartar imagens que aparecem em mais de X% das páginas">
                  <Filter className="w-2.5 h-2.5 text-indigo-600" />
                  Moldura (%)
                </label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={options.boilerplateThresholdPercent}
                  disabled={isCrawling}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      boilerplateThresholdPercent: Math.min(100, Math.max(1, parseInt(e.target.value, 10) || 20)),
                    })
                  }
                  className="w-full mt-0.5 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs font-mono text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase flex items-center gap-0.5" title="Tamanho mínimo em pixels (largura e altura)">
                  <Maximize className="w-2.5 h-2.5 text-indigo-600" />
                  Mínimo (px)
                </label>
                <input
                  type="number"
                  min={10}
                  max={1000}
                  step={10}
                  value={options.minDimensionPx}
                  disabled={isCrawling}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      minDimensionPx: Math.min(2000, Math.max(10, parseInt(e.target.value, 10) || 100)),
                    })
                  }
                  className="w-full mt-0.5 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs font-mono text-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Extra Toggles */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1.5">
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-indigo-600" />
              Filtros de Captura
            </label>
            
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={options.sameDomainOnly}
                disabled={isCrawling}
                onChange={(e) => onChangeOptions({ ...options, sameDomainOnly: e.target.checked })}
                className="rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
              />
              <span>Apenas no mesmo domínio</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={options.extractBackgrounds}
                disabled={isCrawling}
                onChange={(e) => onChangeOptions({ ...options, extractBackgrounds: e.target.checked })}
                className="rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
              />
              <span>Incluir background-image CSS</span>
            </label>
          </div>

        </div>

      </form>
    </div>
  );
};
