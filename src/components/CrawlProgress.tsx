import React, { useState } from 'react';
import { Loader2, Square, Terminal, CheckCircle, AlertTriangle, Globe, ChevronDown, ChevronUp } from 'lucide-react';
import { CrawlProgressData } from '../types';

interface CrawlProgressProps {
  progress: CrawlProgressData;
  onStopCrawl: () => void;
}

export const CrawlProgress: React.FC<CrawlProgressProps> = ({ progress, onStopCrawl }) => {
  const [showLogs, setShowLogs] = useState(false);

  const isCrawling = progress.status === 'crawling';
  const isStopping = progress.status === 'stopping';
  const isCompleted = progress.status === 'completed' && !progress.hasFatalPageError;
  const isError = progress.status === 'error' || (progress.status === 'completed' && Boolean(progress.hasFatalPageError));
  const isStopped = progress.status === 'stopped';

  const denominator = Math.min(
    progress.pageLimit || progress.totalPagesQueued || 1,
    Math.max(progress.totalPagesQueued || 1, progress.pagesCrawled || 1)
  );
  const currentCrawled = progress.pagesCrawled || 0;
  const percentage = Math.min(Math.round((currentCrawled / Math.max(denominator, 1)) * 100), 100);

  return (
    <div
      className={`p-3 rounded-xl border transition-all ${
        isCrawling || isStopping
          ? 'bg-white border-indigo-400 shadow-md ring-1 ring-indigo-400/20'
          : isCompleted
          ? 'bg-white border-emerald-300 shadow-sm'
          : isError
          ? 'bg-white border-rose-300 shadow-sm'
          : 'bg-white border-amber-300 shadow-sm'
      }`}
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        
        {/* Status indicator & current page */}
        <div className="flex items-center gap-3">
          {(isCrawling || isStopping) && (
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center justify-center shrink-0">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          )}
          {isCompleted && (
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
              <CheckCircle className="w-4 h-4" />
            </div>
          )}
          {isError && (
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
          )}
          {isStopped && (
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
          )}

          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-bold text-slate-800">
                {isCrawling && 'Varrendo site e indexando imagens...'}
                {isStopping && 'Finalizando varredura e analisando dimensões/filtros...'}
                {isCompleted && 'Escaneamento Concluído com Sucesso!'}
                {isError && 'Varredura bloqueada ou sem acesso ao site'}
                {isStopped &&
                  (progress.interruptedAtPages !== undefined
                    ? `Varredura interrompida em ${progress.interruptedAtPages} página(s)`
                    : `Varredura encerrada em ${progress.pagesCrawled} página(s)`)}
              </h3>
              <span className="text-[10px] px-1.5 py-0.5 rounded font-mono bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                {progress.pagesCrawled}
                {progress.pageLimit ? ` / ${progress.pageLimit}` : ''} páginas
              </span>
            </div>
            {(isCompleted || isError || isStopped) && progress.stopReason && (
              <p className={`text-[11px] mt-0.5 ${isError ? 'text-rose-700 font-medium' : 'text-slate-600'}`}>
                {progress.stopReason}
              </p>
            )}
            {isStopped && progress.uniqueImagesCount > 0 && (
              <p className="text-[11px] text-amber-700 mt-0.5">
                As {progress.uniqueImagesCount} imagens já capturadas foram mantidas e podem ser exportadas normalmente.
              </p>
            )}
            {progress.currentPageUrl && (isCrawling || isStopping) && (
              <p className="text-[11px] text-slate-500 truncate max-w-md font-mono mt-0.5 flex items-center gap-1">
                <Globe className="w-3 h-3 text-indigo-500 shrink-0" />
                <span className="truncate">{progress.currentPageUrl}</span>
              </p>
            )}
          </div>
        </div>

        {/* Counters & Action Button */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 text-center">
              <span className="block text-[9px] text-slate-400 uppercase font-bold tracking-wider">Imagens Únicas</span>
              <span className="text-xs font-bold text-indigo-600 font-mono">{progress.uniqueImagesCount}</span>
            </div>
            <div className="bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 text-center">
              <span className="block text-[9px] text-slate-400 uppercase font-bold tracking-wider">Na fila</span>
              <span className="text-xs font-bold text-slate-700 font-mono">{progress.totalPagesQueued}</span>
            </div>
          </div>

          {isCrawling && (
            <button
              type="button"
              onClick={onStopCrawl}
              className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 text-xs font-semibold rounded transition-colors flex items-center gap-1.5"
              title="Encerra a leitura de novas páginas e roda dimensões e filtros sobre o que já foi coletado"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Parar e finalizar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowLogs(!showLogs)}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 transition-colors text-xs flex items-center gap-1 font-semibold"
            title="Ver Log"
          >
            <Terminal className="w-3.5 h-3.5 text-indigo-600" />
            <span className="hidden sm:inline text-[11px]">Log</span>
            {showLogs ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

      </div>

      {/* Progress Bar */}
      {(isCrawling || isStopping) && (
        <div className="mt-2.5">
          <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden border border-slate-200">
            <div
              className="bg-indigo-600 h-full transition-all duration-300 rounded-full"
              style={{ width: `${Math.max(percentage, 3)}%` }}
            />
          </div>
        </div>
      )}

      {/* Terminal Log Console */}
      {showLogs && (
        <div className="mt-2.5 pt-2 border-t border-slate-100">
          <div className="bg-slate-900 rounded-lg p-2.5 border border-slate-800 text-[11px] font-mono text-emerald-400 max-h-40 overflow-y-auto space-y-1">
            {progress.logs.length === 0 ? (
              <p className="text-slate-500">Aguardando eventos...</p>
            ) : (
              progress.logs.map((log, index) => (
                <div key={index} className="leading-snug">
                  {log}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
