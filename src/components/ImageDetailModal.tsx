import React, { useState } from 'react';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  Download,
  Globe,
  Tag,
  Layers,
  FileText,
  Hash,
  Sparkles,
  Maximize,
  MessageSquareQuote,
  AlertTriangle,
} from 'lucide-react';
import { ExtractedImage } from '../types';
import { extractImageKeywords } from '../utils/keywords';

interface ImageDetailModalProps {
  image: ExtractedImage | null;
  onClose: () => void;
}

export const ImageDetailModal: React.FC<ImageDetailModalProps> = ({ image, onClose }) => {
  const [copied, setCopied] = useState(false);

  if (!image) return null;

  const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(image.imageUrl)}`;
  const baseKeywords =
    image.keywords ||
    extractImageKeywords(
      image.imageUrl,
      image.alt,
      image.filename,
      image.pageTitle,
      image.tagType,
      image.nearestHeading,
      image.caption
    );
  const allThemes = Array.from(new Set([...(image.aiThemes || []), ...baseKeywords]));
  const pagesList = image.pages && image.pages.length > 0 ? image.pages : [{ url: image.pageUrl, title: image.pageTitle }];

  const handleCopy = () => {
    navigator.clipboard.writeText(image.imageUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden shadow-xl flex flex-col text-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="p-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase shrink-0 ${
                image.fileType === 'PNG' ? 'bg-blue-100 text-blue-700' :
                image.fileType === 'JPG' ? 'bg-orange-100 text-orange-700' :
                image.fileType === 'SVG' ? 'bg-purple-100 text-purple-700' :
                image.fileType === 'WEBP' ? 'bg-teal-100 text-teal-700' :
                'bg-slate-100 text-slate-700'
              }`}
            >
              {image.fileType}
            </span>
            {image.dimensions && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-200/70 text-slate-700 shrink-0">
                {image.dimensions.width}×{image.dimensions.height} px
              </span>
            )}
            <h2 className="text-xs font-bold text-slate-900 truncate max-w-md">
              {image.filename}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 bg-white hover:bg-slate-200 text-slate-500 rounded border border-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 overflow-y-auto space-y-3.5">
          
          {/* Boilerplate Warning */}
          {image.isBoilerplate && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-center gap-2 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <span className="font-bold">Imagem marcada como moldura/descartada:</span>{' '}
                <span>{image.boilerplateReason || 'Filtro automático'}</span>
              </div>
            </div>
          )}

          {/* Main Image Stage */}
          <div className="w-full h-60 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center p-3 relative overflow-hidden">
            <img
              src={image.imageUrl}
              alt={image.alt || image.filename}
              onError={(e) => {
                (e.target as HTMLImageElement).src = proxyUrl;
              }}
              className="max-h-full max-w-full object-contain rounded"
            />
          </div>

          {/* AI Description Card */}
          {image.aiDescription && (
            <div className="bg-indigo-50/70 p-3 rounded-lg border border-indigo-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-indigo-700 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <Sparkles className="w-3 h-3 text-indigo-600" />
                  Descrição com IA
                </span>
                {image.aiType && (
                  <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold uppercase">
                    {image.aiType}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-800 leading-relaxed">{image.aiDescription}</p>
            </div>
          )}

          {(image.sourceCredit || image.aiSource) && (
            <div className="bg-emerald-50/70 p-2.5 rounded-lg border border-emerald-200 text-xs text-emerald-900">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block mb-0.5">
                Fonte / Crédito
              </span>
              <span>{image.sourceCredit || image.aiSource}</span>
            </div>
          )}

          {/* Temas / Palavras-chave */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1.5">
            <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
              <Hash className="w-3 h-3 text-indigo-600" />
              Temas e Palavras-chave
            </span>
            <div className="flex flex-wrap gap-1.5">
              {allThemes.length > 0 ? (
                allThemes.map((kw, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-white text-indigo-700 border border-indigo-200 shadow-2xs"
                  >
                    #{kw}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-400 italic">Nenhuma palavra-chave identificada.</span>
              )}
            </div>
          </div>

          {/* Details Table & Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            
            {/* Left Column */}
            <div className="space-y-2">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <FileText className="w-3 h-3 text-indigo-600" />
                  Nome do Arquivo
                </span>
                <p className="font-mono text-slate-900 font-medium break-all text-[11px]">{image.filename}</p>
              </div>

              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <MessageSquareQuote className="w-3 h-3 text-indigo-600" />
                  Legenda / Contexto
                </span>
                <p className="text-slate-800 text-[11px]">
                  {image.caption || <span className="text-slate-400 italic">Nenhuma legenda capturada</span>}
                </p>
              </div>

              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <Tag className="w-3 h-3 text-indigo-600" />
                  Texto Alternativo (ALT)
                </span>
                <p className="text-slate-800 text-[11px]">{image.alt || <span className="text-slate-400 italic">Sem texto ALT</span>}</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                  <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                    <Layers className="w-3 h-3 text-indigo-600" />
                    Tag HTML
                  </span>
                  <p className="font-mono text-slate-900 uppercase font-semibold text-[11px]">&lt;{image.tagType}&gt;</p>
                </div>
                <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                  <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                    <Maximize className="w-3 h-3 text-indigo-600" />
                    Dimensões
                  </span>
                  <p className="font-mono text-slate-900 font-semibold text-[11px]">
                    {image.dimensions ? `${image.dimensions.width} × ${image.dimensions.height} px` : 'Não detectada'}
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column */}
            <div className="space-y-2">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <Globe className="w-3 h-3 text-indigo-600" />
                  Páginas onde aparece ({pagesList.length})
                </span>
                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                  {pagesList.map((p, i) => (
                    <a
                      key={i}
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-indigo-600 hover:underline break-all block text-[11px] font-medium"
                    >
                      {i === 0 ? '★ ' : '• '}
                      {p.title || p.url}
                    </a>
                  ))}
                </div>
              </div>

              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  URL Direta da Imagem
                </span>
                <p className="font-mono text-slate-700 break-all select-all text-[11px]">{image.imageUrl}</p>
              </div>
            </div>

          </div>

        </div>

        {/* Modal Footer Actions */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <button
            onClick={handleCopy}
            className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs rounded border border-slate-300 transition-colors flex items-center gap-1.5"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'URL Copiada!' : 'Copiar URL'}</span>
          </button>

          <div className="flex items-center gap-2">
            <a
              href={`/api/download-image?url=${encodeURIComponent(image.imageUrl)}&filename=${encodeURIComponent(image.filename)}`}
              download={image.filename}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-indigo-700 font-semibold text-xs rounded border border-indigo-200 transition-colors flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>Baixar Imagem</span>
            </a>
            <a
              href={image.imageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded transition-colors shadow-xs flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Abrir Original</span>
            </a>
          </div>
        </div>

      </div>
    </div>
  );
};
