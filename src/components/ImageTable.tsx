import React, { useState, useMemo } from 'react';
import {
  Search,
  Copy,
  Check,
  ExternalLink,
  Filter,
  Eye,
  Download,
  ArrowUpDown,
  CheckSquare,
  Square,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  AlertCircle,
  Tag,
  Sparkles,
} from 'lucide-react';
import { ExtractedImage } from '../types';
import { extractImageKeywords } from '../utils/keywords';

interface ImageTableProps {
  images: ExtractedImage[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onOpenModal: (image: ExtractedImage) => void;
}

export const ImageTable: React.FC<ImageTableProps> = ({
  images,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenModal,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<'filename' | 'fileType' | 'pageUrl' | 'foundAt'>('foundAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Filter & Search Logic
  const filteredImages = useMemo(() => {
    return images.filter((img) => {
      if (formatFilter !== 'ALL' && img.fileType.toUpperCase() !== formatFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const matchesFilename = img.filename.toLowerCase().includes(query);
        const matchesUrl = img.imageUrl.toLowerCase().includes(query);
        const matchesAlt = (img.alt || '').toLowerCase().includes(query);
        const matchesCaption = (img.caption || '').toLowerCase().includes(query);
        const matchesPage = img.pageUrl.toLowerCase().includes(query);
        const matchesPageTitle = (img.pageTitle || '').toLowerCase().includes(query);
        const matchesAiDesc = (img.aiDescription || '').toLowerCase().includes(query);
        const matchesAiSource = (img.sourceCredit || img.aiSource || '').toLowerCase().includes(query);

        const baseKws =
          img.keywords ||
          extractImageKeywords(
            img.imageUrl,
            img.alt,
            img.filename,
            img.pageTitle,
            img.tagType,
            img.nearestHeading,
            img.caption
          );
        const allKws = [...(img.aiThemes || []), ...baseKws];
        const matchesKeywords = allKws.some((k) => k.toLowerCase().includes(query));

        return (
          matchesFilename ||
          matchesUrl ||
          matchesAlt ||
          matchesCaption ||
          matchesPage ||
          matchesPageTitle ||
          matchesAiDesc ||
          matchesAiSource ||
          matchesKeywords
        );
      }
      return true;
    });
  }, [images, formatFilter, searchTerm]);

  // Sort Logic
  const sortedImages = useMemo(() => {
    return [...filteredImages].sort((a, b) => {
      let valA = (a[sortField] || '') as string;
      let valB = (b[sortField] || '') as string;

      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
      if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredImages, sortField, sortOrder]);

  // Pagination Logic
  const totalPages = Math.ceil(sortedImages.length / pageSize) || 1;
  const paginatedImages = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedImages.slice(start, start + pageSize);
  }, [sortedImages, currentPage, pageSize]);

  const handleSort = (field: 'filename' | 'fileType' | 'pageUrl' | 'foundAt') => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const formatCounts = useMemo(() => {
    const map: Record<string, number> = { ALL: images.length };
    images.forEach((img) => {
      const type = img.fileType.toUpperCase();
      map[type] = (map[type] || 0) + 1;
    });
    return map;
  }, [images]);

  const allSelectedOnPage =
    paginatedImages.length > 0 && paginatedImages.every((img) => selectedIds.has(img.id));

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col">
      
      {/* Controls Bar: Search & Filters */}
      <div className="p-3 border-b border-slate-200 bg-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-3">
        
        {/* Search Field */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Buscar por tema, descrição, legenda, nome ou URL..."
            className="w-full bg-white border border-slate-300 text-slate-800 placeholder-slate-400 text-xs rounded-lg pl-8 pr-4 py-1.5 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
            >
              ✕
            </button>
          )}
        </div>

        {/* Format Filter Badges */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0 scrollbar-thin">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mr-1 flex items-center gap-1 shrink-0">
            <Filter className="w-3 h-3 text-indigo-600" /> Formato:
          </span>
          {['ALL', 'PNG', 'JPG', 'WEBP', 'SVG', 'GIF'].map((fmt) => {
            const count = formatCounts[fmt] || 0;
            if (fmt !== 'ALL' && count === 0) return null;
            const isSelected = formatFilter === fmt;
            return (
              <button
                key={fmt}
                onClick={() => {
                  setFormatFilter(fmt);
                  setCurrentPage(1);
                }}
                className={`px-2 py-0.5 rounded text-xs font-semibold transition-all shrink-0 flex items-center gap-1 ${
                  isSelected
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-300 hover:bg-slate-50'
                }`}
              >
                <span>{fmt === 'ALL' ? 'Todos' : fmt}</span>
                <span
                  className={`text-[10px] px-1 py-0.2 rounded font-mono ${
                    isSelected ? 'bg-indigo-700 text-indigo-100' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

      </div>

      {/* Main Responsive Table */}
      <div className="overflow-x-auto min-h-[350px]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 text-slate-500 text-[11px] font-bold border-b border-slate-200 uppercase tracking-wider">
              
              {/* Checkbox */}
              <th className="p-2.5 w-10 text-center">
                <button
                  type="button"
                  onClick={onToggleSelectAll}
                  className="text-slate-400 hover:text-indigo-600 transition-colors"
                  title="Selecionar todos visíveis"
                >
                  {allSelectedOnPage ? (
                    <CheckSquare className="w-4 h-4 text-indigo-600" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
              </th>

              {/* Preview Thumbnail */}
              <th className="p-2.5 w-16">Imagem</th>

              {/* Filename, Caption, ALT & AI Description */}
              <th
                className="p-2.5 cursor-pointer hover:text-slate-900 transition-colors min-w-[220px]"
                onClick={() => handleSort('filename')}
              >
                <div className="flex items-center gap-1">
                  <span>Nome, Legenda & Descrição</span>
                  <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>

              {/* Palavras-chave */}
              <th className="p-2.5 min-w-[160px]">
                <div className="flex items-center gap-1">
                  <Tag className="w-3 h-3 text-indigo-500" />
                  <span>Temas / Palavras-chave</span>
                </div>
              </th>

              {/* Format & Real Dimensions */}
              <th
                className="p-2.5 cursor-pointer hover:text-slate-900 transition-colors w-28"
                onClick={() => handleSort('fileType')}
              >
                <div className="flex items-center gap-1">
                  <span>Tipo / Dim.</span>
                  <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>

              {/* Direct Image URL */}
              <th className="p-2.5">URL da Imagem</th>

              {/* Source Page URL */}
              <th
                className="p-2.5 cursor-pointer hover:text-slate-900 transition-colors min-w-[180px]"
                onClick={() => handleSort('pageUrl')}
              >
                <div className="flex items-center gap-1">
                  <span>Página de Origem</span>
                  <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>

              {/* Actions */}
              <th className="p-2.5 w-24 text-right">Ações</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
            {paginatedImages.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-10 text-center text-slate-500">
                  <AlertCircle className="w-7 h-7 mx-auto mb-2 text-slate-400" />
                  <p className="text-xs font-semibold text-slate-700">Nenhuma imagem encontrada.</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Tente modificar a busca, outro formato ou desative o filtro "Mostrar só imagens de conteúdo".
                  </p>
                </td>
              </tr>
            ) : (
              paginatedImages.map((img, idx) => {
                const isSelected = selectedIds.has(img.id);
                const isCopied = copiedId === img.id;

                const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(img.imageUrl)}`;
                const baseKws =
                  img.keywords ||
                  extractImageKeywords(
                    img.imageUrl,
                    img.alt,
                    img.filename,
                    img.pageTitle,
                    img.tagType,
                    img.nearestHeading,
                    img.caption
                  );
                const keywords = Array.from(new Set([...(img.aiThemes || []), ...baseKws]));
                const occurrences = img.occurrences || img.pages?.length || 1;

                return (
                  <tr
                    key={img.id}
                    className={`hover:bg-indigo-50/40 border-b border-slate-100 transition-colors ${
                      isSelected
                        ? 'bg-indigo-50/60'
                        : img.isBoilerplate
                        ? 'bg-amber-50/30 opacity-80'
                        : idx % 2 === 0
                        ? 'bg-white'
                        : 'bg-slate-50/50'
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="p-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => onToggleSelect(img.id)}
                        className="text-slate-400 hover:text-indigo-600 transition-colors"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-indigo-600" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </td>

                    {/* Image Thumbnail Preview */}
                    <td className="p-2.5">
                      <div
                        onClick={() => onOpenModal(img)}
                        className="relative group w-12 h-10 rounded bg-slate-100 border border-slate-200 overflow-hidden cursor-pointer flex items-center justify-center hover:border-indigo-500 transition-all shadow-2xs"
                      >
                        <img
                          src={img.imageUrl}
                          alt={img.alt || img.filename}
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = proxyUrl;
                          }}
                          loading="lazy"
                          className="max-h-full max-w-full object-contain p-0.5 group-hover:scale-105 transition-transform"
                        />
                        <div className="absolute inset-0 bg-indigo-950/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <Maximize2 className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    </td>

                    {/* Filename, Caption, Alt & AI Description */}
                    <td className="p-2.5 max-w-xs space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <div
                          onClick={() => onOpenModal(img)}
                          className="font-semibold text-slate-900 hover:text-indigo-600 cursor-pointer truncate"
                          title={img.filename}
                        >
                          {img.filename}
                        </div>
                        {img.isBoilerplate && (
                          <span
                            className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold shrink-0"
                            title={img.boilerplateReason || 'Moldura / descartada'}
                          >
                            Descartada
                          </span>
                        )}
                      </div>

                      {img.aiDescription && (
                        <div className="text-[11px] text-indigo-900 bg-indigo-50/70 border border-indigo-200/70 rounded px-1.5 py-1 leading-snug">
                          <span className="inline-flex items-center gap-0.5 font-bold text-indigo-700 mr-1 text-[9px] uppercase">
                            <Sparkles className="w-2.5 h-2.5" />
                            {img.aiType || 'IA'}:
                          </span>
                          <span>{img.aiDescription}</span>
                        </div>
                      )}

                      {(img.sourceCredit || img.aiSource) && (
                        <div className="text-[10px] text-emerald-700 truncate" title={img.sourceCredit || img.aiSource || ''}>
                          <span className="font-semibold">Fonte:</span> {img.sourceCredit || img.aiSource}
                        </div>
                      )}

                      {img.caption && (
                        <div className="text-[10px] text-slate-700 truncate" title={img.caption}>
                          <span className="font-semibold text-slate-500">Legenda:</span> {img.caption}
                        </div>
                      )}

                      <div className="text-[10px] text-slate-500 truncate" title={img.alt || 'Sem ALT'}>
                        {img.alt ? (
                          <span className="text-slate-600">ALT: "{img.alt}"</span>
                        ) : (
                          <span className="text-slate-400 italic">Sem ALT</span>
                        )}
                      </div>
                    </td>

                    {/* Palavras-chave / Temas */}
                    <td className="p-2.5 max-w-[210px]">
                      <div className="flex flex-wrap gap-1 items-center">
                        {keywords.length > 0 ? (
                          keywords.map((kw, kIdx) => (
                            <button
                              key={kIdx}
                              type="button"
                              onClick={() => {
                                setSearchTerm(kw);
                                setCurrentPage(1);
                              }}
                              title={`Filtrar por "${kw}"`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 border border-slate-200/80 hover:border-indigo-200 transition-colors"
                            >
                              #{kw}
                            </button>
                          ))
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">-</span>
                        )}
                      </div>
                    </td>

                    {/* Format / Dimensions */}
                    <td className="p-2.5">
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                          img.fileType === 'PNG' ? 'bg-blue-100 text-blue-700' :
                          img.fileType === 'JPG' ? 'bg-orange-100 text-orange-700' :
                          img.fileType === 'SVG' ? 'bg-purple-100 text-purple-700' :
                          img.fileType === 'WEBP' ? 'bg-teal-100 text-teal-700' :
                          'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {img.fileType}
                      </span>
                      <div className="text-[10px] font-mono text-slate-700 font-semibold mt-0.5">
                        {img.dimensions ? `${img.dimensions.width}×${img.dimensions.height}px` : '—'}
                      </div>
                      <div className="text-[9px] text-slate-400 font-mono uppercase">
                        &lt;{img.tagType}&gt;
                      </div>
                    </td>

                    {/* Image Direct URL */}
                    <td className="p-2.5 max-w-[220px]">
                      <div className="flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                        <span className="font-mono text-[11px] text-slate-700 truncate flex-1" title={img.imageUrl}>
                          {img.imageUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(img.imageUrl, img.id)}
                          className="p-1 hover:bg-slate-200 text-slate-500 hover:text-indigo-600 rounded transition-colors shrink-0"
                          title="Copiar URL da Imagem"
                        >
                          {isCopied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </div>
                    </td>

                    {/* Source Page URL + Occurrences */}
                    <td className="p-2.5 max-w-xs">
                      <a
                        href={img.pageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 hover:underline max-w-full"
                        title={img.pageTitle ? `${img.pageTitle} (${img.pageUrl})` : img.pageUrl}
                      >
                        <span className="truncate">{img.pageTitle || img.pageUrl}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                      {occurrences > 1 && (
                        <div
                          className="text-[10px] text-slate-500 font-mono mt-0.5"
                          title={(img.pages || []).map((p) => p.title || p.url).join('\n')}
                        >
                          Em {occurrences} páginas
                        </div>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="p-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <a
                          href={`/api/download-image?url=${encodeURIComponent(img.imageUrl)}&filename=${encodeURIComponent(img.filename)}`}
                          download={img.filename}
                          className="p-1 bg-white hover:bg-indigo-50 text-indigo-600 hover:text-indigo-800 border border-slate-200 hover:border-indigo-300 rounded transition-colors"
                          title="Baixar Imagem"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => onOpenModal(img)}
                          className="p-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded transition-colors"
                          title="Visualizar em Detalhes"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={img.imageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded transition-colors"
                          title="Abrir em Nova Aba"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </td>

                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Table Footer: Pagination & Items Count */}
      <div className="p-2.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-600">
        
        <div>
          Exibindo <strong className="text-slate-900">{paginatedImages.length}</strong> de{' '}
          <strong className="text-slate-900">{sortedImages.length}</strong> imagens
          {selectedIds.size > 0 && (
            <span className="ml-2 text-indigo-600 font-bold">
              ({selectedIds.size} selecionadas)
            </span>
          )}
        </div>

        {/* Pagination controls */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <span>Por pág.:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="bg-white border border-slate-300 text-slate-800 text-xs rounded px-1.5 py-0.5 focus:outline-none"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1 bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-40 rounded text-slate-700"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono text-slate-800 font-semibold">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1 bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-40 rounded text-slate-700"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

      </div>

    </div>
  );
};
