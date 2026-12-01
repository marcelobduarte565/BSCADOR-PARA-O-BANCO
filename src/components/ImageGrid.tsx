import React, { useState } from 'react';
import { Copy, Check, ExternalLink, Maximize2, CheckSquare, Square, Download, Sparkles } from 'lucide-react';
import { ExtractedImage } from '../types';

interface ImageGridProps {
  images: ExtractedImage[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onOpenModal: (image: ExtractedImage) => void;
}

export const ImageGrid: React.FC<ImageGridProps> = ({
  images,
  selectedIds,
  onToggleSelect,
  onOpenModal,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyToClipboard = (text: string, id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
      {images.map((img) => {
        const isSelected = selectedIds.has(img.id);
        const isCopied = copiedId === img.id;
        const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(img.imageUrl)}`;

        return (
          <div
            key={img.id}
            onClick={() => onOpenModal(img)}
            className={`group bg-white border rounded-lg overflow-hidden cursor-pointer transition-all hover:shadow-md flex flex-col relative ${
              isSelected
                ? 'border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/30'
                : img.isBoilerplate
                ? 'border-amber-300/80 opacity-75'
                : 'border-slate-200 hover:border-indigo-300'
            }`}
          >
            {/* Selection checkbox button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(img.id);
              }}
              className="absolute top-1.5 left-1.5 z-10 p-0.5 bg-white/90 backdrop-blur rounded border border-slate-300 text-slate-500 hover:text-indigo-600 transition-colors"
            >
              {isSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
              ) : (
                <Square className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
              )}
            </button>

            {/* Type badge */}
            <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
              {img.aiType && (
                <span className="px-1 py-0.2 rounded text-[9px] font-bold uppercase bg-indigo-600 text-white shadow-2xs flex items-center gap-0.5">
                  <Sparkles className="w-2.5 h-2.5" />
                  {img.aiType}
                </span>
              )}
              <span
                className={`px-1 py-0.2 rounded text-[9px] font-mono font-bold uppercase border shadow-2xs ${
                  img.fileType === 'PNG' ? 'bg-blue-100 text-blue-700 border-blue-200' :
                  img.fileType === 'JPG' ? 'bg-orange-100 text-orange-700 border-orange-200' :
                  img.fileType === 'SVG' ? 'bg-purple-100 text-purple-700 border-purple-200' :
                  img.fileType === 'WEBP' ? 'bg-teal-100 text-teal-700 border-teal-200' :
                  'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {img.fileType}
              </span>
            </div>

            {/* Thumbnail area */}
            <div className="h-32 bg-slate-50 flex items-center justify-center p-2 relative overflow-hidden">
              <img
                src={img.imageUrl}
                alt={img.alt || img.filename}
                onError={(e) => {
                  (e.target as HTMLImageElement).src = proxyUrl;
                }}
                loading="lazy"
                className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform duration-200"
              />
              {img.dimensions && (
                <span className="absolute bottom-1 right-1 px-1 py-0.2 rounded bg-slate-900/70 text-white text-[9px] font-mono">
                  {img.dimensions.width}×{img.dimensions.height}
                </span>
              )}
              {img.isBoilerplate && (
                <span className="absolute bottom-1 left-1 px-1 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold">
                  Descartada
                </span>
              )}
              <div className="absolute inset-0 bg-indigo-950/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                <Maximize2 className="w-5 h-5 drop-shadow-sm" />
              </div>
            </div>

            {/* Card Content Info */}
            <div className="p-2 flex-1 flex flex-col justify-between border-t border-slate-100 bg-white text-xs">
              <div>
                <p className="font-semibold text-slate-900 truncate text-[11px]" title={img.filename}>
                  {img.filename}
                </p>
                <p className="text-[10px] text-slate-500 truncate mt-0.5" title={img.aiDescription || img.caption || img.alt || 'Sem descrição'}>
                  {img.aiDescription || img.caption || (img.alt ? `ALT: ${img.alt}` : 'Sem texto ALT')}
                </p>
              </div>

              <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-1 text-[10px]">
                <button
                  type="button"
                  onClick={(e) => copyToClipboard(img.imageUrl, img.id, e)}
                  className="flex items-center gap-1 text-slate-600 hover:text-indigo-600 transition-colors font-medium truncate"
                  title="Copiar URL"
                >
                  {isCopied ? <Check className="w-3 h-3 text-emerald-600 shrink-0" /> : <Copy className="w-3 h-3 shrink-0" />}
                  <span>{isCopied ? 'Copiado' : 'Copiar URL'}</span>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <a
                    href={`/api/download-image?url=${encodeURIComponent(img.imageUrl)}&filename=${encodeURIComponent(img.filename)}`}
                    download={img.filename}
                    onClick={(e) => e.stopPropagation()}
                    className="p-1 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded transition-colors"
                    title="Baixar imagem"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>

                  <a
                    href={img.imageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded transition-colors"
                    title="Abrir original"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>

          </div>
        );
      })}
    </div>
  );
};
