import React from 'react';
import { Image as ImageIcon, CheckCircle, AlertTriangle, FileCheck, Layers, BarChart3 } from 'lucide-react';
import { ExtractedImage } from '../types';

interface StatsSummaryProps {
  images: ExtractedImage[];
}

export const StatsSummary: React.FC<StatsSummaryProps> = ({ images }) => {
  if (images.length === 0) return null;

  const total = images.length;
  
  // Unique Image URLs
  const uniqueUrls = new Set(images.map((i) => i.imageUrl)).size;

  // Format distribution
  const formatCounts: Record<string, number> = {};
  let imagesWithAlt = 0;

  images.forEach((img) => {
    const fmt = img.fileType.toUpperCase();
    formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
    if (img.alt && img.alt.trim().length > 0) {
      imagesWithAlt++;
    }
  });

  const altPercentage = Math.round((imagesWithAlt / total) * 100);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      
      {/* Total Images */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 shadow-2xs">
        <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center justify-center shrink-0">
          <ImageIcon className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Total de Imagens</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono text-slate-900">{total}</span>
            <span className="text-[11px] text-slate-500 font-mono">({uniqueUrls} únicas)</span>
          </div>
        </div>
      </div>

      {/* Accessibility ALT Score */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 shadow-2xs">
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
          altPercentage >= 70 ? 'bg-emerald-50 text-emerald-600 border-emerald-200' :
          altPercentage >= 40 ? 'bg-amber-50 text-amber-600 border-amber-200' :
          'bg-rose-50 text-rose-600 border-rose-200'
        }`}>
          <FileCheck className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Acessibilidade (ALT)</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono text-slate-900">{altPercentage}%</span>
            <span className="text-[11px] text-slate-500">({imagesWithAlt}/{total} com alt)</span>
          </div>
        </div>
      </div>

      {/* Format Breakdown */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:col-span-2 flex flex-col justify-between shadow-2xs">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider flex items-center gap-1">
            <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
            Distribuição por Formato
          </span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {Object.entries(formatCounts).map(([fmt, count]) => {
            const pct = Math.round((count / total) * 100);
            return (
              <div
                key={fmt}
                className="bg-slate-50 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 text-[11px]"
              >
                <span className="font-mono font-bold text-slate-800">{fmt}</span>
                <span className="text-indigo-600 font-mono font-bold">{count}</span>
                <span className="text-[10px] text-slate-400">({pct}%)</span>
              </div>
            );
          })}
        </div>
      </div>

    </div>
  );
};
