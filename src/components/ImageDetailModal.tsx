import React, { useState } from 'react';
import { X, Copy, Check, ExternalLink, Download, Globe, Tag, Layers, FileText, Hash } from 'lucide-react';
import { ExtractedImage } from '../types';
import { extractImageKeywords } from '../utils/keywords';

interface ImageDetailModalProps {
  image: ExtractedImage | null;
  onClose: () => void;
}

export const ImageDetailModal: React.FC<ImageDetailModalProps> = ({ image, onClose }) => {
  if (!image) return null;

  const [copied, setCopied] = useState(false);
  const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(image.imageUrl)}`;
  const keywords = image.keywords || extractImageKeywords(image.imageUrl, image.alt, image.filename, image.pageTitle, image.tagType);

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
          <div className="flex items-center gap-2">
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
              image.fileType === 'PNG' ? 'bg-blue-100 text-blue-700' :
              image.fileType === 'JPG' ? 'bg-orange-100 text-orange-700' :
              image.fileType === 'SVG' ? 'bg-purple-100 text-purple-700' :
              image.fileType === 'WEBP' ? 'bg-teal-100 text-teal-700' :
              'bg-slate-100 text-slate-700'
            }`}>
              {image.fileType}
            </span>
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
        <div className="p-4 overflow-y-auto space-y-4">
          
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

          {/* Palavras-chave */}
          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1.5">
            <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
              <Hash className="w-3 h-3 text-indigo-600" />
              Palavras-chave
            </span>
            <div className="flex flex-wrap gap-1.5">
              {keywords.length > 0 ? (
                keywords.map((kw, i) => (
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
                  <Tag className="w-3 h-3 text-indigo-600" />
                  Texto Alternativo (ALT)
                </span>
                <p className="text-slate-800 text-[11px]">{image.alt || <span className="text-slate-400 italic">Sem texto ALT</span>}</p>
              </div>

              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <Layers className="w-3 h-3 text-indigo-600" />
                  Tag HTML Origem
                </span>
                <p className="font-mono text-slate-900 uppercase font-semibold text-[11px]">&lt;{image.tagType}&gt;</p>
              </div>
            </div>

            {/* Right Column */}
            <div className="space-y-2">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-0.5">
                <span className="text-slate-500 font-bold flex items-center gap-1 text-[10px] uppercase tracking-wider">
                  <Globe className="w-3 h-3 text-indigo-600" />
                  Página de Origem
                </span>
                <a
                  href={image.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-indigo-600 hover:underline break-all block text-[11px] font-medium"
                >
                  {image.pageTitle || image.pageUrl}
                </a>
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
