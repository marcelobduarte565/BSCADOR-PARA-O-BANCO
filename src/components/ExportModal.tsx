import React, { useState } from 'react';
import {
  X,
  FileSpreadsheet,
  FileJson,
  Copy,
  Check,
  Download,
  ExternalLink,
  Loader2,
  FileArchive,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import JSZip from 'jszip';
import { User } from 'firebase/auth';
import { ExtractedImage } from '../types';
import { GoogleSignInButton } from './GoogleSignInButton';

interface ExportModalProps {
  images: ExtractedImage[];
  selectedIds: Set<string>;
  onClose: () => void;
  googleUser: User | null;
  googleToken: string | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  onGoogleLogin: () => Promise<string | null>;
  onTokenExpired: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  images,
  selectedIds,
  onClose,
  googleUser,
  googleToken,
  needsAuth,
  isLoggingIn,
  onGoogleLogin,
  onTokenExpired,
}) => {
  const [copied, setCopied] = useState(false);
  const [sheetExportState, setSheetExportState] = useState<'idle' | 'exporting' | 'success' | 'error'>('idle');
  const [sheetUrl, setSheetUrl] = useState<string>('');
  const [sheetError, setSheetError] = useState<string>('');
  const [copiedSheetLink, setCopiedSheetLink] = useState(false);

  const targetImages = selectedIds.size > 0
    ? images.filter((i) => selectedIds.has(i.id))
    : images;

  const defaultDomain = (() => {
    try {
      return targetImages[0]?.pageUrl ? new URL(targetImages[0].pageUrl).hostname : 'Web';
    } catch {
      return 'Web';
    }
  })();

  const [sheetTitle, setSheetTitle] = useState(
    `Imagens - ${defaultDomain} (${new Date().toLocaleDateString('pt-BR')})`
  );

  // Zip Download State
  const [zipState, setZipState] = useState<'idle' | 'downloading' | 'success' | 'error'>('idle');
  const [zipProgress, setZipProgress] = useState<{ current: number; total: number }>({ current: 0, total: 0 });

  const runSheetsExport = async (accessToken: string) => {
    setSheetExportState('exporting');
    setSheetError('');

    try {
      const res = await fetch('/api/export-sheets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          images: targetImages,
          title: sheetTitle.trim() || `Imagens - ${defaultDomain}`,
        }),
      });

      if (res.status === 401 || res.status === 403) {
        onTokenExpired();
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          errData.error || 'Sessão Google expirada ou sem permissão. Conecte sua conta Google novamente.'
        );
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Erro HTTP ${res.status} ao exportar para o Google Sheets.`);
      }

      const data = await res.json();
      setSheetUrl(data.spreadsheetUrl);
      setSheetExportState('success');
    } catch (err: any) {
      setSheetExportState('error');
      setSheetError(err.message || 'Falha ao criar e preencher a planilha.');
    }
  };

  const handleGoogleSignInForExport = async () => {
    setSheetError('');
    try {
      const token = await onGoogleLogin();
      if (!token) {
        setSheetExportState('error');
        setSheetError('Não foi possível conectar sua conta Google.');
      }
    } catch (err: any) {
      setSheetExportState('error');
      setSheetError(err?.message || 'Autenticação cancelada ou bloqueada pelo navegador.');
    }
  };

  // 1. Export directly to Google Sheets via Firebase Auth OAuth token
  const handleExportGoogleSheets = async () => {
    if (!googleToken || needsAuth) {
      try {
        const token = await onGoogleLogin();
        if (token) {
          await runSheetsExport(token);
        }
      } catch (err: any) {
        setSheetExportState('error');
        setSheetError(err?.message || 'Falha na autenticação com o Google.');
      }
      return;
    }

    await runSheetsExport(googleToken);
  };

  // 2. Download all as a .ZIP archive
  const handleExportZip = async () => {
    setZipState('downloading');
    setZipProgress({ current: 0, total: targetImages.length });

    try {
      const zip = new JSZip();
      const folder = zip.folder('imagens') || zip;
      const usedFilenames = new Set<string>();

      for (let i = 0; i < targetImages.length; i++) {
        const img = targetImages[i];
        setZipProgress({ current: i + 1, total: targetImages.length });

        try {
          // Fetch image data using proxy to avoid CORS
          const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(img.imageUrl)}`;
          const response = await fetch(proxyUrl);
          if (response.ok) {
            const blob = await response.blob();
            
            // Deduplicate filename
            let baseName = img.filename || `imagem_${i + 1}.jpg`;
            if (usedFilenames.has(baseName)) {
              baseName = `${i + 1}_${baseName}`;
            }
            usedFilenames.add(baseName);

            folder.file(baseName, blob);
          }
        } catch (err) {
          console.warn(`Erro ao baixar imagem para o zip: ${img.imageUrl}`, err);
        }
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const downloadUrl = URL.createObjectURL(zipBlob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `imagens_extraidas_${Date.now()}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(downloadUrl);

      setZipState('success');
      setTimeout(() => setZipState('idle'), 3000);
    } catch (err) {
      console.error('Erro ao gerar arquivo zip:', err);
      setZipState('error');
      setTimeout(() => setZipState('idle'), 3000);
    }
  };

  // 3. Export as CSV (with Formula =IMAGE() column for Excel/Sheets)
  const handleExportCSV = () => {
    const headers = [
      '#',
      'Miniatura',
      'Descrição (IA)',
      'Tipo',
      'Temas/Palavras-chave',
      'Legenda',
      'Dimensões',
      'Nome do Arquivo',
      'URL da Imagem',
      'Página de origem',
      'Título da Página',
      'Nº de páginas onde aparece',
      'Fonte/Crédito',
      'Data',
    ];
    const rows = targetImages.map((img, idx) => {
      const mergedThemes = Array.from(
        new Set([...(img.aiThemes || []), ...(img.keywords || [])])
      ).join(', ');
      const formula = img.imageUrl.startsWith('http') ? `=IMAGE("${img.imageUrl.replace(/"/g, '""')}")` : '';
      const dims = img.dimensions ? `${img.dimensions.width}×${img.dimensions.height}` : '';
      const tipo = img.aiType || img.fileType || '';
      const legenda = img.caption || img.alt || '';
      const occurrences = img.occurrences || img.pages?.length || 1;
      const dateStr = img.foundAt ? new Date(img.foundAt).toLocaleString('pt-BR') : '';

      return [
        idx + 1,
        formula,
        `"${(img.aiDescription || '').replace(/"/g, '""')}"`,
        `"${tipo.replace(/"/g, '""')}"`,
        `"${mergedThemes.replace(/"/g, '""')}"`,
        `"${legenda.replace(/"/g, '""')}"`,
        `"${dims}"`,
        `"${img.filename.replace(/"/g, '""')}"`,
        `"${img.imageUrl.replace(/"/g, '""')}"`,
        `"${img.pageUrl.replace(/"/g, '""')}"`,
        `"${(img.pageTitle || '').replace(/"/g, '""')}"`,
        occurrences,
        `"${(img.aiSource || '').replace(/"/g, '""')}"`,
        `"${dateStr}"`,
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `imagens_extraidas_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // 4. Export as JSON
  const handleExportJSON = () => {
    const jsonContent = JSON.stringify(targetImages, null, 2);
    const blob = new Blob([jsonContent], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `imagens_extraidas_${Date.now()}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // 5. Copy URLs to clipboard
  const handleCopyUrls = () => {
    const urlsText = targetImages.map((img) => img.imageUrl).join('\n');
    navigator.clipboard.writeText(urlsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopySheetLink = () => {
    if (sheetUrl) {
      navigator.clipboard.writeText(sheetUrl);
      setCopiedSheetLink(true);
      setTimeout(() => setCopiedSheetLink(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-5 shadow-xl space-y-4 text-slate-800 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span>Opções de Exportação e Download</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Exportando <strong>{targetImages.length}</strong> {selectedIds.size > 0 ? 'imagens selecionadas' : 'imagens no total'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 bg-white hover:bg-slate-100 text-slate-500 rounded border border-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Google Sheets Success Card */}
        {sheetExportState === 'success' && sheetUrl && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl space-y-2.5 animate-fade-in">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h4 className="text-xs font-bold text-emerald-900">Planilha Criada no seu Google Drive!</h4>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  Todas as {targetImages.length} imagens foram salvas com palavras-chave e miniaturas renderizadas via fórmula <code>=IMAGE()</code>.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <a
                href={sheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded shadow-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir no Google Sheets</span>
              </a>
              <button
                type="button"
                onClick={handleCopySheetLink}
                className="px-3 py-1.5 bg-white hover:bg-emerald-100/50 text-emerald-800 border border-emerald-300 font-semibold text-xs rounded transition-colors flex items-center gap-1"
                title="Copiar link"
              >
                {copiedSheetLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSheetLink ? 'Copiado!' : 'Copiar Link'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Google Sheets Error Card */}
        {sheetExportState === 'error' && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-rose-800 text-xs">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-bold block">Erro na Exportação para o Google Sheets</span>
              <span className="text-[11px] text-rose-700">{sheetError}</span>
            </div>
          </div>
        )}

        {/* Export Action Options */}
        <div className="space-y-2.5">
          
          {/* 1. GOOGLE SHEETS / DRIVE EXPORT (FEATURED) */}
          <div className="p-3 bg-gradient-to-r from-indigo-50/80 to-emerald-50/60 border-2 border-indigo-500/40 rounded-xl space-y-2.5 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                {sheetExportState === 'exporting' ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-5 h-5" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="block text-xs font-bold text-slate-900">Salvar no Google Drive (Google Sheets)</span>
                  <span className="bg-indigo-600 text-white text-[9px] font-bold px-1.5 py-0.2 rounded uppercase">Nuvem</span>
                </div>
                <span className="block text-[10px] text-slate-600 mt-0.5">
                  {googleUser && !needsAuth
                    ? `Conectado como ${googleUser.email || googleUser.displayName}`
                    : 'Conecte sua conta Google para salvar a planilha diretamente no seu Drive.'}
                </span>
              </div>
              <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            </div>

            <div className="space-y-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                  Nome da planilha no Google Drive
                </label>
                <input
                  type="text"
                  value={sheetTitle}
                  onChange={(e) => setSheetTitle(e.target.value)}
                  disabled={sheetExportState === 'exporting'}
                  placeholder="Nome da planilha..."
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {needsAuth || !googleToken ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-0.5">
                  <GoogleSignInButton
                    onClick={handleGoogleSignInForExport}
                    disabled={isLoggingIn}
                    label={isLoggingIn ? 'Conectando...' : 'Entrar com Google'}
                  />
                  <span className="text-[10px] text-slate-500">
                    Autorize o acesso ao Drive e Sheets para exportar.
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleExportGoogleSheets}
                  disabled={sheetExportState === 'exporting'}
                  className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-xs rounded-lg shadow-xs transition-colors flex items-center justify-center gap-1.5"
                >
                  {sheetExportState === 'exporting' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Criando planilha no seu Google Drive...</span>
                    </>
                  ) : (
                    <>
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Criar Planilha no Meu Google Drive</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* 2. BATCH DOWNLOAD ZIP */}
          <button
            onClick={handleExportZip}
            disabled={zipState === 'downloading'}
            className="w-full p-2.5 bg-slate-50 hover:bg-indigo-50/50 border border-slate-200 hover:border-indigo-300 rounded-xl flex items-center gap-3 transition-colors text-left group disabled:opacity-60"
          >
            <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center shrink-0">
              {zipState === 'downloading' ? (
                <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
              ) : (
                <FileArchive className="w-4 h-4" />
              )}
            </div>
            <div className="flex-1">
              <span className="block text-xs font-bold text-slate-900">Baixar Imagens em Arquivo ZIP (.zip)</span>
              <span className="block text-[10px] text-slate-500">
                {zipState === 'downloading'
                  ? `Baixando e compactando (${zipProgress.current}/${zipProgress.total})...`
                  : 'Salva todas as imagens extraídas compactadas no seu computador'}
              </span>
            </div>
            <Download className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600" />
          </button>

          {/* 3. CSV Download */}
          <button
            onClick={handleExportCSV}
            className="w-full p-2.5 bg-slate-50 hover:bg-indigo-50/50 border border-slate-200 hover:border-indigo-300 rounded-xl flex items-center gap-3 transition-colors text-left group"
          >
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="flex-1">
              <span className="block text-xs font-bold text-slate-900">Planilha Excel / CSV (.csv)</span>
              <span className="block text-[10px] text-slate-500">Tabela completa com URLs, nomes de arquivo, páginas e fórmulas</span>
            </div>
            <Download className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600" />
          </button>

          {/* 4. JSON Download */}
          <button
            onClick={handleExportJSON}
            className="w-full p-2.5 bg-slate-50 hover:bg-indigo-50/50 border border-slate-200 hover:border-indigo-300 rounded-xl flex items-center gap-3 transition-colors text-left group"
          >
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center justify-center shrink-0">
              <FileJson className="w-4 h-4" />
            </div>
            <div className="flex-1">
              <span className="block text-xs font-bold text-slate-900">Arquivo JSON (.json)</span>
              <span className="block text-[10px] text-slate-500">Estrutura JSON bruta para desenvolvedores e integração</span>
            </div>
            <Download className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600" />
          </button>

          {/* 5. Copy URLs */}
          <button
            onClick={handleCopyUrls}
            className="w-full p-2.5 bg-slate-50 hover:bg-indigo-50/50 border border-slate-200 hover:border-indigo-300 rounded-xl flex items-center gap-3 transition-colors text-left group"
          >
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-600 border border-teal-200 flex items-center justify-center shrink-0">
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </div>
            <div className="flex-1">
              <span className="block text-xs font-bold text-slate-900">Copiar Lista de URLs para Área de Transferência</span>
              <span className="block text-[10px] text-slate-500">Copia as URLs brutas de todas as imagens (uma por linha)</span>
            </div>
          </button>

        </div>

        {/* Modal Footer */}
        <div className="pt-1 text-right border-t border-slate-100 flex items-center justify-between">
          <span className="text-[10px] text-slate-400 font-mono">
            {targetImages.length} itens selecionados
          </span>
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs rounded border border-slate-300 transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
