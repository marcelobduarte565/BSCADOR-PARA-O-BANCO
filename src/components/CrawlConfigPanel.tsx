import React from 'react';
import { Search, Layers, Play, Settings2, ShieldCheck, Image as ImageIcon, Globe, Info } from 'lucide-react';
import { CrawlOptions } from '../types';

interface CrawlConfigPanelProps {
  options: CrawlOptions;
  onChangeOptions: (newOptions: CrawlOptions) => void;
  onStartCrawl: () => void;
  isCrawling: boolean;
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

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm text-slate-800">
      <form onSubmit={handleSubmit} className="space-y-4">
        
        {/* Main URL Input */}
        <div>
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
              placeholder="Ex: https://educa.ibge.gov.br/"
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
          <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-1">
            <Info className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>
              URL principal (ex: <strong>https://educa.ibge.gov.br/</strong>). O robô irá rastrear todas as páginas acessíveis e extrair as imagens em formato de tabela.
            </span>
          </p>
        </div>

        {/* Configuration Options */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3">
          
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

          {/* Max Pages (if site mode) */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Settings2 className="w-3 h-3 text-indigo-600" />
                Limite de Páginas
              </span>
              <span className="text-indigo-600 font-mono font-bold text-xs">
                {options.mode === 'single' ? '1 pág.' : `${options.maxPages} págs`}
              </span>
            </label>
            <div className="flex items-center gap-2 mt-2">
              <input
                type="range"
                min="5"
                max="100"
                step="5"
                value={options.maxPages}
                disabled={isCrawling || options.mode === 'single'}
                onChange={(e) => onChangeOptions({ ...options, maxPages: parseInt(e.target.value, 10) })}
                className="w-full accent-indigo-600 bg-slate-200 h-1.5 rounded cursor-pointer disabled:opacity-40"
              />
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
