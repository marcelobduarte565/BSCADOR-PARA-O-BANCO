import express, { Request, Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import * as cheerio from 'cheerio';
import { GoogleGenAI, Type } from '@google/genai';
import {
  extractImageKeywords,
  cleanPageTitle,
  detectCommonTitleSuffix,
} from './src/utils/keywords';
import {
  HONEST_USER_AGENT,
  addAllowedDomain,
  clearAllowedDomains,
  safeFetch,
  validateSafeExternalUrl,
} from './server/security';
import { fetchRobotsPolicy } from './server/robots';
import { populateDimensionsBatch } from './server/imageDimensions';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Controle de crawls ativos com suporte a reconexão SSE (resiliência a timeouts de proxy) e "Parar e finalizar"
interface CrawlJob {
  crawlId: string;
  stopRequested: boolean;
  status: 'crawling' | 'completed' | 'stopped';
  targetUrl: string;
  pageLimit: number;
  pagesCrawled: number;
  totalPagesQueued: number;
  currentPageUrl: string;
  logs: string[];
  foundImagesMap: Map<string, any>;
  finalizedImages: any[] | null;
  completePayload: any | null;
  clients: Set<Response>;
  orphanTimer: ReturnType<typeof setTimeout> | null;
}

const activeCrawls = new Map<string, CrawlJob>();

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

function getFileType(urlStr: string): string {
  try {
    const url = new URL(urlStr);
    const pathname = url.pathname.toLowerCase();

    if (pathname.endsWith('.png')) return 'PNG';
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'JPG';
    if (pathname.endsWith('.webp')) return 'WebP';
    if (pathname.endsWith('.svg')) return 'SVG';
    if (pathname.endsWith('.gif')) return 'GIF';
    if (pathname.endsWith('.avif')) return 'AVIF';
    if (pathname.endsWith('.ico')) return 'ICO';
    if (pathname.endsWith('.bmp')) return 'BMP';
    if (urlStr.startsWith('data:image/svg')) return 'SVG (Data URI)';
    if (urlStr.startsWith('data:image/png')) return 'PNG (Data URI)';
    if (urlStr.startsWith('data:image/jpeg')) return 'JPG (Data URI)';
    if (urlStr.startsWith('data:image/webp')) return 'WebP (Data URI)';
  } catch {
    // fallback
  }
  return 'OUTRO';
}

function getFilename(urlStr: string): string {
  try {
    if (urlStr.startsWith('data:')) return 'data-uri-image';
    const url = new URL(urlStr);
    const parts = url.pathname.split('/');
    const lastPart = parts[parts.length - 1];
    return lastPart ? decodeURIComponent(lastPart) : 'imagem';
  } catch {
    return 'imagem';
  }
}

function resolveUrl(relative: string, base: string): string | null {
  try {
    if (!relative || relative.startsWith('javascript:')) {
      return null;
    }
    if (relative.startsWith('data:')) {
      return relative.startsWith('data:image/') ? relative : null;
    }
    if (relative.startsWith('//')) {
      const baseUrl = new URL(base);
      return `${baseUrl.protocol}${relative}`;
    }
    const resolved = new URL(relative, base);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.href;
  } catch {
    return null;
  }
}

function normalizeImageKey(urlStr: string): string {
  if (urlStr.startsWith('data:')) return urlStr;
  try {
    const u = new URL(urlStr);
    u.hash = '';
    u.protocol = 'http:';
    return u.href;
  } catch {
    return urlStr.split('#')[0].replace(/^https:\/\//i, 'http://');
  }
}

function isNonContentPageTitle(title: string): boolean {
  const cleaned = cleanPageTitle(title).trim().toLowerCase();
  if (!cleaned) return false;
  return /^(anuncie|contato|pedidos|d[uú]vidas|fale\s+conosco)\b/i.test(cleaned);
}

function detectStaticBoilerplate(
  imageUrl: string,
  tagType: string,
  filename: string
): { isBoilerplate: boolean; reason?: string } {
  if (tagType === 'meta') {
    return { isBoilerplate: true, reason: 'Meta tag social (og:image / twitter:image)' };
  }
  if (tagType === 'link') {
    return { isBoilerplate: true, reason: 'Ícone / Favicon do site (tag link)' };
  }

  const lowerUrl = imageUrl.toLowerCase();
  const lowerName = filename.toLowerCase();

  let pathname = lowerUrl;
  try {
    pathname = new URL(imageUrl).pathname.toLowerCase();
  } catch {
    // usa lowerUrl
  }

  if (pathname.includes('favicon') || lowerName.includes('favicon')) {
    return { isBoilerplate: true, reason: 'Favicon do site' };
  }

  if (pathname.includes('/imagens/home/') || lowerUrl.includes('/imagens/home/')) {
    return { isBoilerplate: true, reason: 'Imagem da home (/imagens/home/)' };
  }

  const junkPathPatterns = ['/produtos/', '/amazon/', '/banner', '/ads/', '/logo'];
  for (const pat of junkPathPatterns) {
    if (pathname.includes(pat) || lowerUrl.includes(pat)) {
      return { isBoilerplate: true, reason: `Caminho descartado (${pat})` };
    }
  }

  const socialNames = ['facebook', 'twitter', 'whats', 'tweetar', 'instagram', 'youtube'];
  for (const name of socialNames) {
    if (lowerName.includes(name) || pathname.includes(name)) {
      return { isBoilerplate: true, reason: `Ícone social / marca (${name})` };
    }
  }

  return { isBoilerplate: false };
}

function sanitizeCaption(rawCaption: string): string {
  const trimmed = (rawCaption || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  if (trimmed === 'Imagem (Link <a>)') return '';
  if (/\.(jpe?g|gif|png|webp)$/i.test(trimmed)) return '';
  return trimmed;
}

function extractCreditFromText(text: string): string {
  if (!text) return '';
  const match = text.match(
    /(?:^|[\s.;(\n])(?:Fonte|Crédito|Credito|Foto|Imagem)\s*:\s*([^\n.;!?]{2,200})/i
  );
  if (match && match[1]) {
    return match[1].replace(/[\s,;:-]+$/, '').trim();
  }
  return '';
}

function extractNearestHeading($: cheerio.CheerioAPI, el: any): string {
  const $el = $(el);

  const parents = $el.parents().toArray();
  for (const parent of parents) {
    const tagName = (parent as any).tagName?.toLowerCase();
    if (tagName === 'body' || tagName === 'html') break;

    const prevHeading = $(parent).prevAll('h1, h2').first().text().replace(/\s+/g, ' ').trim();
    if (prevHeading) return prevHeading;

    const innerHeading = $(parent).find('h1, h2').first().text().replace(/\s+/g, ' ').trim();
    if (innerHeading) return innerHeading;
  }

  const firstH1 = $('h1').first().text().replace(/\s+/g, ' ').trim();
  if (firstH1) return firstH1;
  return $('h2').first().text().replace(/\s+/g, ' ').trim();
}

function extractCaptionAndCredit($: cheerio.CheerioAPI, el: any): { caption: string; sourceCredit: string } {
  const $el = $(el);
  let rawCaption = '';
  let nearbyText = '';

  const cleanText = (node: cheerio.Cheerio<any>) =>
    node.clone().find('script, style').remove().end().text().replace(/\s+/g, ' ').trim();

  // 1. <figcaption> dentro de <figure>
  const figure = $el.closest('figure');
  if (figure.length > 0) {
    const figcap = cleanText(figure.find('figcaption').first());
    if (figcap && figcap.length <= 200) {
      rawCaption = figcap;
    }
    const figText = cleanText(figure);
    if (figText && figText.length <= 300) {
      nearbyText = figText;
    }
  }

  // 2. Irmãos imediatos e pai imediato
  const nextText = cleanText($el.next());
  if (!rawCaption && nextText && nextText.length >= 3 && nextText.length <= 200) {
    rawCaption = nextText;
  }

  const prevText = cleanText($el.prev());
  if (!rawCaption && prevText && prevText.length >= 3 && prevText.length <= 200) {
    rawCaption = prevText;
  }

  const parent = $el.parent();
  const parentTag = (parent[0] as any)?.tagName?.toLowerCase();
  if (parent.length > 0 && parentTag !== 'body' && parentTag !== 'html') {
    const parentText = cleanText(parent);
    if (!rawCaption && parentTag !== 'a' && parentText.length >= 3 && parentText.length <= 200) {
      rawCaption = parentText;
    }
    if (!nearbyText && parentText.length <= 300) {
      nearbyText = parentText;
    } else if (!nearbyText) {
      // Sobe no máximo um nível ou combina irmãos próximos até 300 chars
      const combined = [prevText, nextText].filter(Boolean).join(' ').slice(0, 300);
      if (combined) nearbyText = combined;
    }
  }

  const caption = sanitizeCaption(rawCaption);
  const sourceCredit =
    extractCreditFromText(caption) ||
    extractCreditFromText(nearbyText) ||
    extractCreditFromText(nextText.slice(0, 300)) ||
    extractCreditFromText(prevText.slice(0, 300));

  return { caption, sourceCredit };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Endpoint para "Parar e finalizar" preservando pós-processamento
app.post('/api/crawl/stop', (req: Request, res: Response) => {
  const crawlId = typeof req.body?.crawlId === 'string' ? req.body.crawlId : '';
  const state = crawlId ? activeCrawls.get(crawlId) : undefined;
  if (state) {
    state.stopRequested = true;
    res.json({ ok: true });
  } else {
    res.status(404).json({ ok: false, error: 'Varredura não encontrada ou já finalizada.' });
  }
});

// Download image endpoint (com allowlist, bloqueio SSRF e filename*=UTF-8'')
app.get('/api/download-image', async (req: Request, res: Response) => {
  const imageUrl = req.query.url as string;
  const customFilename = req.query.filename as string;
  if (!imageUrl || imageUrl.startsWith('data:')) {
    res.status(400).send('URL inválida');
    return;
  }

  try {
    const safeUrl = await validateSafeExternalUrl(imageUrl, { requireAllowlist: true });
    const response = await safeFetch(safeUrl.href, {
      headers: {
        'User-Agent': HONEST_USER_AGENT,
        'Accept': '*/*',
        'Referer': `${safeUrl.origin}/`,
      },
      signal: AbortSignal.timeout(15000),
      requireAllowlist: true,
    });

    if (!response.ok) {
      res.status(response.status).send('Erro ao baixar imagem');
      return;
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const filename = customFilename || getFilename(safeUrl.href);
    const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;]/g, '_');

    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );

    const arrayBuffer = await response.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  } catch (err: any) {
    const status = err?.message?.includes('não pertence') || err?.message?.includes('não permitido') ? 403 : 500;
    res.status(status).send(`Erro ao baixar: ${err.message}`);
  }
});

// Image Proxy route (com allowlist e bloqueio SSRF)
app.get('/api/proxy-image', async (req: Request, res: Response) => {
  const imageUrl = req.query.url as string;
  if (!imageUrl || imageUrl.startsWith('data:')) {
    res.status(400).send('URL inválida');
    return;
  }

  try {
    const safeUrl = await validateSafeExternalUrl(imageUrl, { requireAllowlist: true });
    const response = await safeFetch(safeUrl.href, {
      headers: {
        'User-Agent': HONEST_USER_AGENT,
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        'Referer': `${safeUrl.origin}/`,
      },
      signal: AbortSignal.timeout(15000),
      requireAllowlist: true,
    });

    if (!response.ok) {
      res.status(response.status).send('Erro ao buscar imagem no site de origem');
      return;
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');

    const arrayBuffer = await response.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  } catch (error: any) {
    const status = error?.message?.includes('não pertence') || error?.message?.includes('não permitido') ? 403 : 500;
    res.status(status).send(`Erro proxy: ${error.message}`);
  }
});

// Rota sob demanda para descrição de imagens selecionadas com Gemini (até 20 imagens)
app.post('/api/describe', async (req: Request, res: Response) => {
  const rawUrls: string[] = Array.isArray(req.body?.imageUrls)
    ? req.body.imageUrls
    : Array.isArray(req.body?.images)
    ? req.body.images.map((item: any) => item?.imageUrl).filter(Boolean)
    : [];

  const uniqueUrls = Array.from(new Set(rawUrls.filter((u) => typeof u === 'string' && u.trim())));
  if (uniqueUrls.length === 0) {
    res.status(400).json({ error: 'Envie pelo menos uma URL de imagem para descrever.' });
    return;
  }

  if (uniqueUrls.length > 20) {
    res.status(400).json({ error: 'Selecione no máximo 20 imagens por vez para descrição com IA.' });
    return;
  }

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
    return;
  }

  const promptText =
    'Você está analisando uma imagem educacional para montar um banco de imagens para professores de Geografia. ' +
    'Responda em português com JSON contendo: ' +
    'descricao (1 frase objetiva descrevendo o que aparece na imagem), ' +
    'tipo (exatamente um de: "mapa", "gráfico", "foto", "esquema", "tabela", "ilustração", "outro"), ' +
    'temas (lista com até 5 temas de Geografia relacionados), e ' +
    'fonte_visivel (texto exato de crédito ou fonte visível dentro da imagem, ou null se não houver nenhum texto de fonte/crédito visível).';

  const describeOne = async (imageUrl: string) => {
    try {
      const safeUrl = await validateSafeExternalUrl(imageUrl, { requireAllowlist: true });
      const imgRes = await safeFetch(safeUrl.href, {
        headers: {
          'User-Agent': HONEST_USER_AGENT,
          'Accept': 'image/*,*/*;q=0.8',
          'Referer': `${safeUrl.origin}/`,
        },
        signal: AbortSignal.timeout(15000),
        requireAllowlist: true,
      });

      if (!imgRes.ok) {
        return { imageUrl, error: `Falha ao baixar imagem (HTTP ${imgRes.status})` };
      }

      const contentTypeHeader = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      const buffer = Buffer.from(await imgRes.arrayBuffer());
      if (buffer.byteLength > 8 * 1024 * 1024) {
        return { imageUrl, error: 'Imagem maior que 8 MB.' };
      }

      const parts: any[] = [];
      if (contentTypeHeader.includes('svg') || safeUrl.pathname.toLowerCase().endsWith('.svg')) {
        parts.push({
          text: `Conteúdo SVG da imagem (${safeUrl.href}):\n${buffer.toString('utf8').slice(0, 15000)}`,
        });
      } else {
        const mimeType = contentTypeHeader.startsWith('image/') ? contentTypeHeader : 'image/jpeg';
        parts.push({
          inlineData: {
            mimeType,
            data: buffer.toString('base64'),
          },
        });
      }
      parts.push({ text: promptText });

      const aiResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              descricao: { type: Type.STRING, description: '1 frase em português descrevendo a imagem.' },
              tipo: {
                type: Type.STRING,
                enum: ['mapa', 'gráfico', 'foto', 'esquema', 'tabela', 'ilustração', 'outro'],
              },
              temas: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Até 5 temas de Geografia em português.',
              },
              fonte_visivel: {
                type: Type.STRING,
                nullable: true,
                description: 'Crédito ou fonte visível na imagem, ou null.',
              },
            },
            required: ['descricao', 'tipo', 'temas'],
          },
        },
      });

      const rawJson = (aiResponse.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson);

      return {
        imageUrl,
        descricao: typeof parsed.descricao === 'string' ? parsed.descricao.trim() : '',
        tipo: parsed.tipo || 'outro',
        temas: Array.isArray(parsed.temas) ? parsed.temas.slice(0, 5) : [],
        fonte_visivel: parsed.fonte_visivel ?? null,
      };
    } catch (err: any) {
      return {
        imageUrl,
        error: err?.message || 'Erro ao analisar imagem com IA',
      };
    }
  };

  const results: any[] = new Array(uniqueUrls.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, uniqueUrls.length) }, async () => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor++;
      results[idx] = await describeOne(uniqueUrls[idx]);
    }
  });
  await Promise.all(workers);

  res.json({ results });
});

// Export directly to Google Sheets (com suporte opcional a pasta/Shared Drive via Drive API)
app.post('/api/export-sheets', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;

  if (!token) {
    res.status(401).json({ error: 'Token de acesso Google OAuth não fornecido.' });
    return;
  }

  const { images, title, folderId, folderName } = req.body;
  if (!Array.isArray(images) || images.length === 0) {
    res.status(400).json({ error: 'Nenhuma imagem enviada para exportação.' });
    return;
  }

  try {
    const sheetTitle =
      title ||
      `Banco de Imagens - ${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

    let spreadsheetId = '';
    let sheetIdTab1 = 0;
    let sheetIdTab2 = 1;
    let actualFolderId: string | null = typeof folderId === 'string' && folderId.trim() ? folderId.trim() : null;
    let actualFolderName: string | null = actualFolderId && typeof folderName === 'string' ? folderName.trim() : null;
    let warning: string | null = null;

    // 1. Se o usuário escolheu uma pasta no Drive, cria via Drive API
    if (actualFolderId) {
      const driveCreateRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true',
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: sheetTitle,
            mimeType: 'application/vnd.google-apps.spreadsheet',
            parents: [actualFolderId],
          }),
        }
      );

      if (driveCreateRes.ok) {
        const driveFile = await driveCreateRes.json();
        spreadsheetId = driveFile.id;

        // Obtém o sheetId da aba padrão criada pela Drive API e cria/renomeia as duas abas
        const metaRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`,
          {
            headers: { 'Authorization': `Bearer ${token}` },
          }
        );
        if (!metaRes.ok) {
          const errText = await metaRes.text();
          res.status(metaRes.status).json({ error: `Erro ao inspecionar planilha criada: ${errText}` });
          return;
        }
        const metaData = await metaRes.json();
        const existingFirstSheetId = metaData.sheets?.[0]?.properties?.sheetId ?? 0;
        sheetIdTab1 = existingFirstSheetId;
        sheetIdTab2 = existingFirstSheetId + 1001;

        const setupTabsRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: [
                {
                  updateSheetProperties: {
                    properties: {
                      sheetId: sheetIdTab1,
                      title: 'Imagens Extraídas',
                      gridProperties: { frozenRowCount: 2 },
                    },
                    fields: 'title,gridProperties.frozenRowCount',
                  },
                },
                {
                  addSheet: {
                    properties: {
                      sheetId: sheetIdTab2,
                      title: 'Por tema',
                      gridProperties: { frozenRowCount: 2 },
                    },
                  },
                },
              ],
            }),
          }
        );

        if (!setupTabsRes.ok) {
          const errText = await setupTabsRes.text();
          res.status(setupTabsRes.status).json({ error: `Erro ao configurar abas da planilha: ${errText}` });
          return;
        }
      } else if (driveCreateRes.status === 403 || driveCreateRes.status === 404) {
        // Fallback: cria na raiz do Meu Drive com aviso claro
        actualFolderId = null;
        actualFolderName = null;
        warning = 'Não foi possível salvar na pasta escolhida; a planilha foi criada no Meu Drive';
      } else {
        const errText = await driveCreateRes.text();
        res.status(driveCreateRes.status).json({ error: `Erro ao criar planilha na pasta do Drive: ${errText}` });
        return;
      }
    }

    // Criação na raiz do Meu Drive (sem pasta selecionada ou após fallback 403/404)
    if (!spreadsheetId) {
      const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: {
            title: sheetTitle,
          },
          sheets: [
            {
              properties: {
                sheetId: 0,
                title: 'Imagens Extraídas',
                gridProperties: { frozenRowCount: 2 },
              },
            },
            {
              properties: {
                sheetId: 1,
                title: 'Por tema',
                gridProperties: { frozenRowCount: 2 },
              },
            },
          ],
        }),
      });

      if (!createRes.ok) {
        const errText = await createRes.text();
        console.error('Error creating spreadsheet:', errText);
        res.status(createRes.status).json({ error: `Erro ao criar planilha no Google Sheets: ${errText}` });
        return;
      }

      const createData = await createRes.json();
      spreadsheetId = createData.spreadsheetId;
      sheetIdTab1 = 0;
      sheetIdTab2 = 1;
    }

    const warningNotice = 'Imagens de terceiros — verificar direitos e citar a fonte antes de republicar.';

    // 2. Aba 1: "Imagens Extraídas" (15 colunas: Tipo = só IA, Formato separado após Dimensões)
    const headersTab1 = [
      '#',
      'Miniatura',
      'Descrição (IA)',
      'Tipo',
      'Temas/Palavras-chave',
      'Legenda',
      'Dimensões',
      'Formato',
      'Nome do Arquivo',
      'URL da Imagem',
      'Página de origem',
      'Título da Página',
      'Nº de páginas onde aparece',
      'Fonte/Crédito',
      'Data',
    ];

    const getCleanLegend = (img: any) => {
      const cap = sanitizeCaption(img.caption || '');
      if (cap) return cap;
      const alt = sanitizeCaption(img.alt || '');
      return alt;
    };

    const dataRowsTab1 = images.map((img: any, idx: number) => {
      const escapedUrl = (img.imageUrl || '').replace(/"/g, '""');
      const formula = escapedUrl.startsWith('http') ? `=IMAGE("${escapedUrl}")` : '';
      const baseKws =
        Array.isArray(img.keywords) && img.keywords.length > 0
          ? img.keywords
          : extractImageKeywords(
              img.imageUrl,
              img.alt,
              img.filename,
              img.pageTitle,
              img.tagType,
              img.nearestHeading,
              img.caption
            );
      const mergedThemes = Array.from(
        new Set([...(Array.isArray(img.aiThemes) ? img.aiThemes : []), ...baseKws])
      ).join(', ');

      const dimsText = img.dimensions ? `${img.dimensions.width}×${img.dimensions.height}` : '';
      const tipoText = img.aiType || ''; // Vazio se a IA não rodou
      const formatoText = img.fileType || '';
      const legendaText = getCleanLegend(img);
      const occurrencesCount = img.occurrences || (Array.isArray(img.pages) ? img.pages.length : 1);
      const fonteCredito = img.sourceCredit || img.aiSource || '';

      return [
        idx + 1,
        formula,
        img.aiDescription || '',
        tipoText,
        mergedThemes,
        legendaText,
        dimsText,
        formatoText,
        img.filename || '',
        img.imageUrl || '',
        img.pageUrl || '',
        img.pageTitle || '',
        occurrencesCount,
        fonteCredito,
        img.foundAt ? new Date(img.foundAt).toLocaleString('pt-BR') : '',
      ];
    });

    const valuesTab1 = [[warningNotice], headersTab1, ...dataRowsTab1];

    // 3. Aba 2: "Por tema" (12 colunas: Tipo = só IA, Formato separado após Dimensões)
    const groupedMap = new Map<string, any[]>();
    for (const img of images) {
      const topic = (img.pageTitle || 'Sem Título').trim() || 'Sem Título';
      const list = groupedMap.get(topic) || [];
      list.push(img);
      groupedMap.set(topic, list);
    }

    const sortedTopics = Array.from(groupedMap.entries()).sort((a, b) =>
      a[0].localeCompare(b[0], 'pt-BR')
    );

    const headersTab2 = [
      'Tema (Título da Página)',
      'Qtd. no Tema',
      'Miniatura',
      'Descrição (IA)',
      'Tipo',
      'Temas/Palavras-chave',
      'Legenda',
      'Dimensões',
      'Formato',
      'URL da Imagem',
      'Página de origem',
      'Fonte/Crédito',
    ];

    const dataRowsTab2: any[][] = [];
    for (const [topic, groupImgs] of sortedTopics) {
      for (const img of groupImgs) {
        const escapedUrl = (img.imageUrl || '').replace(/"/g, '""');
        const formula = escapedUrl.startsWith('http') ? `=IMAGE("${escapedUrl}")` : '';
        const baseKws =
          Array.isArray(img.keywords) && img.keywords.length > 0
            ? img.keywords
            : extractImageKeywords(
                img.imageUrl,
                img.alt,
                img.filename,
                img.pageTitle,
                img.tagType,
                img.nearestHeading,
                img.caption
              );
        const mergedThemes = Array.from(
          new Set([...(Array.isArray(img.aiThemes) ? img.aiThemes : []), ...baseKws])
        ).join(', ');

        dataRowsTab2.push([
          topic,
          groupImgs.length,
          formula,
          img.aiDescription || '',
          img.aiType || '',
          mergedThemes,
          getCleanLegend(img),
          img.dimensions ? `${img.dimensions.width}×${img.dimensions.height}` : '',
          img.fileType || '',
          img.imageUrl || '',
          img.pageUrl || '',
          img.sourceCredit || img.aiSource || '',
        ]);
      }
    }

    const valuesTab2 = [[warningNotice], headersTab2, ...dataRowsTab2];

    const batchWriteRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: [
            {
              range: "'Imagens Extraídas'!A1",
              values: valuesTab1,
            },
            {
              range: "'Por tema'!A1",
              values: valuesTab2,
            },
          ],
        }),
      }
    );

    if (!batchWriteRes.ok) {
      const errText = await batchWriteRes.text();
      console.error('Error writing spreadsheet values:', errText);
      res.status(batchWriteRes.status).json({ error: `Erro ao preencher os dados da planilha: ${errText}` });
      return;
    }

    // 4. Formatação das duas abas
    const batchRequests: any[] = [
      {
        mergeCells: {
          range: { sheetId: sheetIdTab1, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 15 },
          mergeType: 'MERGE_ALL',
        },
      },
      {
        mergeCells: {
          range: { sheetId: sheetIdTab2, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 12 },
          mergeType: 'MERGE_ALL',
        },
      },
      {
        repeatCell: {
          range: { sheetId: sheetIdTab1, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 15 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.99, green: 0.95, blue: 0.78 },
              textFormat: { foregroundColor: { red: 0.57, green: 0.25, blue: 0.05 }, bold: true, fontSize: 10 },
              horizontalAlignment: 'LEFT',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: { sheetId: sheetIdTab2, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 12 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.99, green: 0.95, blue: 0.78 },
              textFormat: { foregroundColor: { red: 0.57, green: 0.25, blue: 0.05 }, bold: true, fontSize: 10 },
              horizontalAlignment: 'LEFT',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: { sheetId: sheetIdTab1, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 15 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.28, green: 0.35, blue: 0.85 },
              textFormat: { foregroundColor: { red: 1.0, green: 1.0, blue: 1.0 }, bold: true, fontSize: 10 },
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: { sheetId: sheetIdTab2, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 12 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.28, green: 0.35, blue: 0.85 },
              textFormat: { foregroundColor: { red: 1.0, green: 1.0, blue: 1.0 }, bold: true, fontSize: 10 },
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: sheetIdTab1, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 },
          properties: { pixelSize: 90 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: sheetIdTab2, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 },
          properties: { pixelSize: 90 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: sheetIdTab1, dimension: 'ROWS', startIndex: 2, endIndex: images.length + 2 },
          properties: { pixelSize: 64 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: sheetIdTab2, dimension: 'ROWS', startIndex: 2, endIndex: dataRowsTab2.length + 2 },
          properties: { pixelSize: 64 },
          fields: 'pixelSize',
        },
      },
      {
        autoResizeDimensions: {
          dimensions: { sheetId: sheetIdTab1, dimension: 'COLUMNS', startIndex: 2, endIndex: 15 },
        },
      },
      {
        autoResizeDimensions: {
          dimensions: { sheetId: sheetIdTab2, dimension: 'COLUMNS', startIndex: 0, endIndex: 2 },
        },
      },
      {
        autoResizeDimensions: {
          dimensions: { sheetId: sheetIdTab2, dimension: 'COLUMNS', startIndex: 3, endIndex: 12 },
        },
      },
    ];

    await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests: batchRequests }),
    });

    const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
    const folderUrl = actualFolderId ? `https://drive.google.com/drive/folders/${actualFolderId}` : null;

    res.json({
      success: true,
      spreadsheetId,
      spreadsheetUrl,
      title: sheetTitle,
      totalExported: images.length,
      folderId: actualFolderId,
      folderName: actualFolderName,
      folderUrl,
      warning,
    });
  } catch (error: any) {
    console.error('Google Sheets export failed:', error);
    res.status(500).json({ error: error.message || 'Erro ao exportar para o Google Sheets' });
  }
});

// SSE Route for Streaming Crawler Progress & Live Results (com suporte a reconexão automática via crawlId)
app.get('/api/crawl/stream', async (req: Request, res: Response) => {
  const crawlId =
    typeof req.query.crawlId === 'string' && req.query.crawlId.trim()
      ? req.query.crawlId.trim()
      : `crawl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const isResumeRequest = req.query.resume === '1';

  const setupSseHeaders = (response: Response) => {
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
  };

  const writeSseEvent = (response: Response, event: string, data: any) => {
    if (response.writableEnded) return;
    try {
      response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (typeof (response as any).flush === 'function') {
        (response as any).flush();
      }
    } catch {
      // cliente desconectado
    }
  };

  // Se for reconexão de uma varredura existente em andamento ou recém-concluída
  const existingJob = activeCrawls.get(crawlId);
  if (existingJob) {
    setupSseHeaders(res);
    if (existingJob.orphanTimer) {
      clearTimeout(existingJob.orphanTimer);
      existingJob.orphanTimer = null;
    }
    existingJob.clients.add(res);

    const heartbeat = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(heartbeat);
        return;
      }
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      existingJob.clients.delete(res);
      if (existingJob.clients.size === 0 && existingJob.status === 'crawling') {
        existingJob.orphanTimer = setTimeout(() => {
          if (existingJob.clients.size === 0 && existingJob.status === 'crawling') {
            existingJob.stopRequested = true;
          }
        }, 120000);
      }
    });

    writeSseEvent(res, 'init', {
      status: existingJob.status,
      crawlId: existingJob.crawlId,
      targetUrl: existingJob.targetUrl,
      maxPages: existingJob.pageLimit,
      resumed: true,
    });

    writeSseEvent(res, 'snapshot', {
      pagesCrawled: existingJob.pagesCrawled,
      pageLimit: existingJob.pageLimit,
      totalPagesQueued: existingJob.totalPagesQueued,
      currentPageUrl: existingJob.currentPageUrl,
      logs: existingJob.logs,
      images: existingJob.finalizedImages || Array.from(existingJob.foundImagesMap.values()),
    });

    if (existingJob.status !== 'crawling' && existingJob.completePayload) {
      if (existingJob.finalizedImages) {
        writeSseEvent(res, 'images_finalized', { images: existingJob.finalizedImages });
      }
      writeSseEvent(res, 'complete', existingJob.completePayload);
      clearInterval(heartbeat);
      existingJob.clients.delete(res);
      res.end();
    }
    return;
  }

  if (isResumeRequest) {
    res.status(404).json({ error: 'Varredura não encontrada para reconexão.' });
    return;
  }

  const targetUrlStr = req.query.url as string;
  const maxPages = Math.min(Math.max(parseInt((req.query.maxPages as string) || '20', 10) || 20, 1), 1000);
  const sameDomainOnly = req.query.sameDomainOnly !== 'false';
  const extractBackgrounds = req.query.extractBackgrounds !== 'false';
  const mode = (req.query.mode as string) === 'single' ? 'single' : 'site';
  const rawPathPrefix = ((req.query.pathPrefix as string) || '').trim();
  const pathPrefix = rawPathPrefix
    ? rawPathPrefix.startsWith('/')
      ? rawPathPrefix
      : `/${rawPathPrefix}`
    : '';
  const requestDelayMs = Math.min(
    Math.max(parseInt((req.query.requestDelayMs as string) || '1000', 10) || 1000, 500),
    5000
  );
  const boilerplateThresholdPercent = Math.min(
    Math.max(parseFloat((req.query.boilerplateThresholdPercent as string) || '20') || 20, 1),
    100
  );
  const minDimensionPx = Math.min(
    Math.max(parseInt((req.query.minDimensionPx as string) || '100', 10) || 100, 10),
    2000
  );

  if (!targetUrlStr) {
    res.status(400).json({ error: 'Parâmetro url é obrigatório' });
    return;
  }

  let formattedStartUrl = targetUrlStr.trim();
  if (!formattedStartUrl.startsWith('http://') && !formattedStartUrl.startsWith('https://')) {
    formattedStartUrl = 'https://' + formattedStartUrl;
  }

  let startParsed: URL;
  try {
    startParsed = await validateSafeExternalUrl(formattedStartUrl, { requireAllowlist: false });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'URL do site inválida ou não permitida' });
    return;
  }

  let targetHost = startParsed.hostname.toLowerCase();
  let baseTargetHost = targetHost.replace(/^www\./, '');
  const startOrigin = startParsed.origin;
  const pageLimit = mode === 'single' ? 1 : maxPages;

  clearAllowedDomains();
  addAllowedDomain(targetHost);
  if (baseTargetHost !== targetHost) {
    addAllowedDomain(baseTargetHost);
  }

  const job: CrawlJob = {
    crawlId,
    stopRequested: false,
    status: 'crawling',
    targetUrl: startParsed.href,
    pageLimit,
    pagesCrawled: 0,
    totalPagesQueued: 1,
    currentPageUrl: startParsed.href,
    logs: [],
    foundImagesMap: new Map<string, any>(),
    finalizedImages: null,
    completePayload: null,
    clients: new Set<Response>(),
    orphanTimer: null,
  };
  activeCrawls.set(crawlId, job);

  setupSseHeaders(res);
  job.clients.add(res);

  const sendEvent = (event: string, data: any) => {
    for (const client of job.clients) {
      writeSseEvent(client, event, data);
    }
  };

  const heartbeat = setInterval(() => {
    for (const client of job.clients) {
      if (!client.writableEnded) {
        try {
          client.write(': keep-alive\n\n');
        } catch {
          job.clients.delete(client);
        }
      }
    }
  }, 15000);

  req.on('close', () => {
    job.clients.delete(res);
    // Se nenhum cliente estiver conectado (ex.: timeout de proxy do Cloud Run), aguarda 2 min para reconexão antes de encerrar
    if (job.clients.size === 0 && job.status === 'crawling') {
      job.orphanTimer = setTimeout(() => {
        if (job.clients.size === 0 && job.status === 'crawling') {
          job.stopRequested = true;
        }
      }, 120000);
    }
  });

  const visitedUrls = new Set<string>();
  const visitedPageTitles: string[] = [];
  const queue: string[] = [startParsed.href];
  const queuedUrlsSet = new Set<string>([startParsed.href]);
  const skippedRobotsLogged = new Set<string>();
  let firstPageHttpStatus: number | null = null;
  let firstPageErrorText: string | null = null;
  let matchingPathLinksQueued = 0;

  const addLog = (msg: string) => {
    const timeStr = new Date().toLocaleTimeString('pt-BR');
    const logLine = `[${timeStr}] ${msg}`;
    job.logs.push(logLine);
    sendEvent('log', { message: logLine });
  };

  addLog(`Iniciando escaneamento de: ${startParsed.href}`);
  addLog(`Modo: ${mode === 'single' ? 'Página Única' : 'Varredura Completa do Site'}`);
  addLog(`Limite de páginas: ${pageLimit} • Intervalo: ${requestDelayMs} ms`);
  if (pathPrefix) {
    addLog(`Restrição de caminho ativa: ${pathPrefix} (página inicial sempre visitada)`);
  }

  const { policy: robotsPolicy, found: robotsFound } = await fetchRobotsPolicy(startOrigin);
  addLog(
    robotsFound
      ? `robots.txt carregado para ${startOrigin} (regras de User-agent: * aplicadas).`
      : `robots.txt não encontrado em ${startOrigin}; prosseguindo normalmente.`
  );

  sendEvent('init', {
    status: 'crawling',
    crawlId,
    targetUrl: startParsed.href,
    maxPages: pageLimit,
  });

  const registerImage = (params: {
    imageUrl: string;
    pageUrl: string;
    rawPageTitle: string;
    alt: string;
    tagType: string;
    nearestHeading: string;
    caption: string;
    sourceCredit: string;
  }): boolean => {
    const { imageUrl, pageUrl, rawPageTitle, alt, tagType, nearestHeading, caption, sourceCredit } = params;
    addAllowedDomain(imageUrl);

    const key = normalizeImageKey(imageUrl);
    const cleanedTitle = cleanPageTitle(rawPageTitle);
    const existing = job.foundImagesMap.get(key);

    if (existing) {
      const alreadyOnPage = existing.pages.some((p: { url: string }) => p.url === pageUrl);
      if (!alreadyOnPage) {
        existing.pages.push({ url: pageUrl, title: cleanedTitle });
        existing.occurrences = existing.pages.length;

        if (!existing.alt && alt) existing.alt = alt;
        if (!existing.caption && caption) existing.caption = caption;
        if (!existing.nearestHeading && nearestHeading) existing.nearestHeading = nearestHeading;
        if (!existing.sourceCredit && sourceCredit) existing.sourceCredit = sourceCredit;

        existing.keywords = extractImageKeywords(
          existing.imageUrl,
          existing.alt,
          existing.filename,
          existing.pageTitle,
          existing.tagType,
          existing.nearestHeading,
          existing.caption
        );

        sendEvent('image_updated', existing);
      }
      return false;
    }

    const filename = getFilename(imageUrl);
    const staticCheck = detectStaticBoilerplate(imageUrl, tagType, filename);

    const imgObj = {
      id: `img_${job.foundImagesMap.size + 1}_${Date.now()}`,
      imageUrl,
      pageUrl,
      pageTitle: cleanedTitle,
      rawPageTitle,
      pages: [{ url: pageUrl, title: cleanedTitle }],
      occurrences: 1,
      alt,
      caption,
      nearestHeading,
      sourceCredit,
      keywords: extractImageKeywords(
        imageUrl,
        alt,
        filename,
        cleanedTitle,
        tagType,
        nearestHeading,
        caption
      ),
      tagType,
      fileType: getFileType(imageUrl),
      filename,
      foundAt: new Date().toISOString(),
      isBoilerplate: staticCheck.isBoilerplate,
      boilerplateReason: staticCheck.reason,
    };

    job.foundImagesMap.set(key, imgObj);
    sendEvent('image_found', imgObj);
    return true;
  };

  // Escopo isolado por página para liberar HTML e árvore Cheerio imediatamente após cada página
  const fetchAndProcessPage = async (cleanUrl: string, isFirstPage: boolean) => {
    const parsedOrigin = new URL(cleanUrl).origin;
    const response = await safeFetch(cleanUrl, {
      headers: {
        'User-Agent': HONEST_USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        'Referer': `${parsedOrigin}/`,
      },
      signal: AbortSignal.timeout(12000),
      requireAllowlist: false,
    });

    const finalPageUrl = response.url || cleanUrl;
    if (isFirstPage && finalPageUrl) {
      try {
        const finalHost = new URL(finalPageUrl).hostname.toLowerCase();
        targetHost = finalHost;
        baseTargetHost = finalHost.replace(/^www\./, '');
        addAllowedDomain(finalHost);
      } catch {
        // ignora
      }
    }

    if (!response.ok) {
      if (isFirstPage) {
        firstPageHttpStatus = response.status;
      }
      addLog(`Aviso: Página retornou status HTTP ${response.status}: ${finalPageUrl}`);
      return;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      addLog(`Página ignorada (não é HTML): ${contentType}`);
      return;
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const rawPageTitle = $('title').text().replace(/\s+/g, ' ').trim() || 'Sem Título';
    visitedPageTitles.push(rawPageTitle);

    let newImagesFromPage = 0;

    // 1. <img> tags
    $('img').each((_, el) => {
      const src =
        $(el).attr('src') ||
        $(el).attr('data-src') ||
        $(el).attr('data-original') ||
        $(el).attr('data-lazy-src') ||
        $(el).attr('data-image');
      const alt = ($(el).attr('alt') || $(el).attr('title') || $(el).attr('aria-label') || '').trim();
      const nearestHeading = extractNearestHeading($, el);
      const { caption, sourceCredit } = extractCaptionAndCredit($, el);

      if (src) {
        const absoluteImgUrl = resolveUrl(src, finalPageUrl);
        if (absoluteImgUrl) {
          if (
            registerImage({
              imageUrl: absoluteImgUrl,
              pageUrl: finalPageUrl,
              rawPageTitle,
              alt,
              tagType: 'img',
              nearestHeading,
              caption,
              sourceCredit,
            })
          ) {
            newImagesFromPage++;
          }
        }
      }

      const srcset = $(el).attr('srcset');
      if (srcset) {
        const srcsetUrls = srcset.split(',').map((item) => item.trim().split(' ')[0]);
        for (const sUrl of srcsetUrls) {
          const absoluteImgUrl = resolveUrl(sUrl, finalPageUrl);
          if (absoluteImgUrl) {
            const altText = alt ? `${alt} (srcset)` : 'Imagem (srcset)';
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: finalPageUrl,
                rawPageTitle,
                alt: altText,
                tagType: 'srcset',
                nearestHeading,
                caption,
                sourceCredit,
              })
            ) {
              newImagesFromPage++;
            }
          }
        }
      }
    });

    // 2. <source> tags inside <picture>
    $('source').each((_, el) => {
      const srcset = $(el).attr('srcset') || $(el).attr('src');
      if (srcset) {
        const nearestHeading = extractNearestHeading($, el);
        const { caption, sourceCredit } = extractCaptionAndCredit($, el);
        const srcsetUrls = srcset.split(',').map((item) => item.trim().split(' ')[0]);
        for (const sUrl of srcsetUrls) {
          const absoluteImgUrl = resolveUrl(sUrl, finalPageUrl);
          if (absoluteImgUrl) {
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: finalPageUrl,
                rawPageTitle,
                alt: 'Fonte da Imagem (<picture>)',
                tagType: 'source',
                nearestHeading,
                caption,
                sourceCredit,
              })
            ) {
              newImagesFromPage++;
            }
          }
        }
      }
    });

    // 3. CSS background-image inline
    if (extractBackgrounds) {
      $('[style*="background"]').each((_, el) => {
        const styleAttr = $(el).attr('style') || '';
        const bgMatches = styleAttr.match(/url\(['"]?([^'"]+)['"]?\)/g);
        if (bgMatches) {
          const nearestHeading = extractNearestHeading($, el);
          const { caption, sourceCredit } = extractCaptionAndCredit($, el);
          for (const match of bgMatches) {
            const rawUrl = match.replace(/url\(['"]?/, '').replace(/['"]?\)/, '');
            const absoluteImgUrl = resolveUrl(rawUrl, finalPageUrl);
            if (absoluteImgUrl && !absoluteImgUrl.startsWith('data:font')) {
              if (
                registerImage({
                  imageUrl: absoluteImgUrl,
                  pageUrl: finalPageUrl,
                  rawPageTitle,
                  alt: 'Imagem de Fundo CSS (background-image)',
                  tagType: 'background',
                  nearestHeading,
                  caption,
                  sourceCredit,
                })
              ) {
                newImagesFromPage++;
              }
            }
          }
        }
      });
    }

    // 4. Favicons & Meta images
    $('link[rel*="icon"], link[rel*="apple-touch-icon"]').each((_, el) => {
      const href = $(el).attr('href');
      if (href) {
        const absoluteImgUrl = resolveUrl(href, finalPageUrl);
        if (absoluteImgUrl) {
          if (
            registerImage({
              imageUrl: absoluteImgUrl,
              pageUrl: finalPageUrl,
              rawPageTitle,
              alt: 'Ícone do Site (Favicon / Icon)',
              tagType: 'link',
              nearestHeading: '',
              caption: '',
              sourceCredit: '',
            })
          ) {
            newImagesFromPage++;
          }
        }
      }
    });

    $('meta[property="og:image"], meta[name="og:image"], meta[name="twitter:image"], meta[property="twitter:image"]').each((_, el) => {
      const content = $(el).attr('content');
      if (content) {
        const absoluteImgUrl = resolveUrl(content, finalPageUrl);
        if (absoluteImgUrl) {
          if (
            registerImage({
              imageUrl: absoluteImgUrl,
              pageUrl: finalPageUrl,
              rawPageTitle,
              alt: 'Meta Tag Imagem (og:image / twitter:image)',
              tagType: 'meta',
              nearestHeading: '',
              caption: '',
              sourceCredit: '',
            })
          ) {
            newImagesFromPage++;
          }
        }
      }
    });

    // 5. Links <a> apontando diretamente para imagens
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (href) {
        const absoluteImgUrl = resolveUrl(href, finalPageUrl);
        if (absoluteImgUrl) {
          const isImageExtension = /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl);
          const isImagePath =
            absoluteImgUrl.includes('/images/') ||
            absoluteImgUrl.includes('/img/') ||
            absoluteImgUrl.includes('/media/');

          if (isImageExtension || isImagePath) {
            const linkText = $(el).text().replace(/\s+/g, ' ').trim() || $(el).attr('title') || '';
            const nearestHeading = extractNearestHeading($, el);
            const { caption, sourceCredit } = extractCaptionAndCredit($, el);
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: finalPageUrl,
                rawPageTitle,
                alt: linkText ? `Link: ${linkText}` : 'Imagem (Link <a>)',
                tagType: 'a',
                nearestHeading,
                caption,
                sourceCredit,
              })
            ) {
              newImagesFromPage++;
            }
          }
        }
      }
    });

    // 6. Elementos com data-* apontando para imagens
    $('[data-src], [data-original], [data-lazy], [data-bg], [data-image], [data-high-res]').each((_, el) => {
      const attribs = (el as any).attribs || {};
      const nearestHeading = extractNearestHeading($, el);
      const { caption, sourceCredit } = extractCaptionAndCredit($, el);
      for (const [attrName, attrVal] of Object.entries(attribs)) {
        if (attrName.startsWith('data-') && typeof attrVal === 'string' && attrVal) {
          const absoluteImgUrl = resolveUrl(attrVal, finalPageUrl);
          if (absoluteImgUrl) {
            const isImg =
              /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl) ||
              absoluteImgUrl.includes('/images/');
            if (isImg) {
              if (
                registerImage({
                  imageUrl: absoluteImgUrl,
                  pageUrl: finalPageUrl,
                  rawPageTitle,
                  alt: `Atributo ${attrName}`,
                  tagType: attrName,
                  nearestHeading,
                  caption,
                  sourceCredit,
                })
              ) {
                newImagesFromPage++;
              }
            }
          }
        }
      }
    });

    addLog(`Página concluída: +${newImagesFromPage} imagens únicas descobertas.`);

    // Descoberta de links internos com Set para checar duplicatas e tolerância a www./case do pathPrefix
    if (mode === 'site' && job.pagesCrawled < pageLimit && !job.stopRequested) {
      const lowerPrefix = pathPrefix.toLowerCase();
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        const absoluteLink = resolveUrl(href, finalPageUrl);
        if (!absoluteLink) return;

        try {
          const linkParsed = new URL(absoluteLink);
          const linkHost = linkParsed.hostname.toLowerCase();
          const linkBaseHost = linkHost.replace(/^www\./, '');
          const isSameDomain =
            linkHost === targetHost ||
            linkHost.endsWith('.' + targetHost) ||
            linkBaseHost === baseTargetHost ||
            linkHost.endsWith('.' + baseTargetHost);

          const pathnameLower = linkParsed.pathname.toLowerCase();
          const isStaticAsset = /\.(png|jpg|jpeg|gif|webp|svg|pdf|zip|rar|mp4|mp3|doc|docx|xls|xlsx|css|js|json|xml)$/.test(
            pathnameLower
          );

          const matchesPathPrefix = !lowerPrefix || pathnameLower.startsWith(lowerPrefix);

          if ((!sameDomainOnly || isSameDomain) && !isStaticAsset && matchesPathPrefix) {
            linkParsed.hash = '';
            const cleanLink = linkParsed.href;

            if (!robotsPolicy.isAllowed(cleanLink)) {
              if (!skippedRobotsLogged.has(cleanLink)) {
                skippedRobotsLogged.add(cleanLink);
                addLog(`Ignorada por robots.txt (Disallow): ${cleanLink}`);
              }
              return;
            }

            if (lowerPrefix) matchingPathLinksQueued++;

            if (!visitedUrls.has(cleanLink) && !queuedUrlsSet.has(cleanLink)) {
              queuedUrlsSet.add(cleanLink);
              queue.push(cleanLink);
            }
          }
        } catch {
          // ignora link inválido
        }
      });
    }
  };

  while (queue.length > 0 && job.pagesCrawled < pageLimit) {
    if (job.stopRequested) break;
    const currentUrl = queue.shift()!;

    let cleanUrl = currentUrl;
    try {
      const u = new URL(currentUrl);
      u.hash = '';
      cleanUrl = u.href;
    } catch {
      continue;
    }

    if (visitedUrls.has(cleanUrl)) continue;

    try {
      await validateSafeExternalUrl(cleanUrl, { requireAllowlist: false });
    } catch (ssrfErr: any) {
      addLog(`URL bloqueada por segurança (${cleanUrl}): ${ssrfErr.message}`);
      continue;
    }

    if (!robotsPolicy.isAllowed(cleanUrl)) {
      if (!skippedRobotsLogged.has(cleanUrl)) {
        skippedRobotsLogged.add(cleanUrl);
        addLog(`Pulada por robots.txt (Disallow): ${cleanUrl}`);
      }
      continue;
    }

    if (job.pagesCrawled > 0) {
      await sleep(requestDelayMs);
      if (job.stopRequested) break;
    }

    const isFirstPage = job.pagesCrawled === 0;
    visitedUrls.add(cleanUrl);
    addAllowedDomain(cleanUrl);
    job.pagesCrawled++;
    job.currentPageUrl = cleanUrl;
    job.totalPagesQueued = queue.length + visitedUrls.size;

    addLog(`Analisando página [${job.pagesCrawled}/${pageLimit}]: ${cleanUrl}`);

    sendEvent('page_start', {
      currentPageUrl: cleanUrl,
      pagesCrawled: job.pagesCrawled,
      pageLimit,
      totalPagesQueued: job.totalPagesQueued,
    });

    try {
      await fetchAndProcessPage(cleanUrl, isFirstPage);
    } catch (pageError: any) {
      if (isFirstPage) {
        firstPageErrorText = pageError.message || 'Falha de requisição';
      }
      addLog(`Erro ao acessar ${cleanUrl}: ${pageError.message || 'Falha de requisição'}`);
    }

    job.totalPagesQueued = queue.length + visitedUrls.size;

    // Evento page_done a cada página para atualizar barra de progresso em tempo real
    sendEvent('page_done', {
      currentPageUrl: cleanUrl,
      pagesCrawled: job.pagesCrawled,
      pageLimit,
      totalPagesQueued: job.totalPagesQueued,
      uniqueImagesCount: job.foundImagesMap.size,
    });
  }

  let stopReason = '';
  let hasFatalPageError = false;
  if (job.stopRequested) {
    stopReason =
      job.clients.size === 0
        ? 'Conexão encerrada pelo navegador por tempo prolongado sem reconexão.'
        : 'Varredura interrompida pelo usuário ("Parar e finalizar").';
    addLog(`Varredura interrompida em ${job.pagesCrawled} página(s). Executando pós-processamento...`);
  } else if (firstPageHttpStatus) {
    hasFatalPageError = true;
    stopReason =
      firstPageHttpStatus === 403
        ? `O site alvo bloqueou o acesso automatizado na página inicial (HTTP 403). Tente outro portal (ex.: Só Geografia).`
        : `A página inicial retornou erro HTTP ${firstPageHttpStatus}.`;
  } else if (firstPageErrorText) {
    hasFatalPageError = true;
    stopReason = `Falha ao acessar a página inicial: ${firstPageErrorText}`;
  } else if (job.pagesCrawled >= pageLimit) {
    stopReason = `Limite configurado de ${pageLimit} página(s) atingido.`;
  } else if (mode === 'site' && pathPrefix && matchingPathLinksQueued === 0 && job.pagesCrawled <= 1) {
    stopReason = `Nenhum link encontrado iniciando com "${pathPrefix}" na página inicial.`;
  } else {
    stopReason = `Fila concluída: todas as ${job.pagesCrawled} página(s) alcançáveis dentro do escopo foram analisadas.`;
  }

  // Pós-processamento final (executa também ao clicar em "Parar e finalizar")
  const allImages = Array.from(job.foundImagesMap.values());

  const commonSuffix = detectCommonTitleSuffix(visitedPageTitles);
  if (commonSuffix) {
    addLog(`Sufixo repetido removido dos títulos: "${commonSuffix.trim()}"`);
  }

  for (const img of allImages) {
    img.pageTitle = cleanPageTitle(img.rawPageTitle || img.pageTitle, commonSuffix);
    if (Array.isArray(img.pages)) {
      img.pages = img.pages.map((p: { url: string; title: string }) => ({
        url: p.url,
        title: cleanPageTitle(p.title, commonSuffix),
      }));
    }
    delete img.rawPageTitle;

    img.keywords = extractImageKeywords(
      img.imageUrl,
      img.alt,
      img.filename,
      img.pageTitle,
      img.tagType,
      img.nearestHeading,
      img.caption
    );
  }

  if (allImages.length > 0) {
    addLog(`Verificando dimensões reais de ${allImages.length} imagens únicas (6 conexões simultâneas)...`);
    await populateDimensionsBatch(allImages, 6);
    const detectedDims = allImages.filter((i) => Boolean(i.dimensions)).length;
    addLog(`Dimensões identificadas para ${detectedDims}/${allImages.length} imagens.`);
  }

  let boilerplateCount = 0;
  for (const img of allImages) {
    // Regra de páginas institucionais/comerciais ("Anuncie", "Contato", "Pedidos", "Dúvidas", "Fale conosco")
    if (!img.isBoilerplate) {
      const pagesList = Array.isArray(img.pages) && img.pages.length > 0
        ? img.pages
        : [{ url: img.pageUrl, title: img.pageTitle }];
      if (pagesList.every((p: { title: string }) => isNonContentPageTitle(p.title))) {
        img.isBoilerplate = true;
        img.boilerplateReason = `Página institucional/comercial (${img.pageTitle})`;
      }
    }

    // Regra de frequência (> X% das páginas quando >= 5 páginas visitadas)
    if (!img.isBoilerplate && job.pagesCrawled >= 5) {
      const pct = (img.pages.length / job.pagesCrawled) * 100;
      if (pct > boilerplateThresholdPercent) {
        img.isBoilerplate = true;
        img.boilerplateReason = `Aparece em ${Math.round(pct)}% das páginas (>${boilerplateThresholdPercent}%)`;
      }
    }

    // Regra de dimensões mínimas (< minDimensionPx)
    if (!img.isBoilerplate && img.dimensions) {
      if (img.dimensions.width < minDimensionPx || img.dimensions.height < minDimensionPx) {
        img.isBoilerplate = true;
        img.boilerplateReason = `Menor que ${minDimensionPx}×${minDimensionPx} px (${img.dimensions.width}×${img.dimensions.height})`;
      }
    }

    // Regra: Imagem SEM dimensões obtidas E (fora do pathPrefix da varredura OU de domínio diferente do alvo)
    if (!img.isBoilerplate && !img.dimensions) {
      let imgHost = '';
      let imgPath = '';
      try {
        const u = new URL(img.imageUrl);
        imgHost = u.hostname.toLowerCase();
        imgPath = u.pathname;
      } catch {
        // data URI ou URL malformada
      }
      if (imgHost) {
        const imgBaseHost = imgHost.replace(/^www\./, '');
        const isDifferentDomain =
          imgHost !== targetHost &&
          !imgHost.endsWith('.' + targetHost) &&
          imgBaseHost !== baseTargetHost &&
          !imgHost.endsWith('.' + baseTargetHost);
        const isOutsidePathPrefix =
          Boolean(pathPrefix) && !imgPath.toLowerCase().startsWith(pathPrefix.toLowerCase());
        if (isDifferentDomain || isOutsidePathPrefix) {
          img.isBoilerplate = true;
          img.boilerplateReason = 'Sem dimensões e fora da área de conteúdo';
        }
      }
    }

    if (img.isBoilerplate) {
      boilerplateCount++;
    }
  }

  const contentCount = allImages.length - boilerplateCount;
  addLog(`Motivo do encerramento: ${stopReason}`);
  addLog(
    `Varredura finalizada. ${job.pagesCrawled} páginas analisadas • ${contentCount} de conteúdo / ${boilerplateCount} descartadas.`
  );

  clearInterval(heartbeat);
  if (job.orphanTimer) {
    clearTimeout(job.orphanTimer);
    job.orphanTimer = null;
  }

  job.status = job.stopRequested ? 'stopped' : 'completed';
  job.finalizedImages = allImages;
  job.completePayload = {
    status: job.status,
    pagesCrawled: job.pagesCrawled,
    totalImagesFound: allImages.length,
    contentCount,
    boilerplateCount,
    stoppedEarly: job.stopRequested,
    stopReason,
    hasFatalPageError,
    logs: job.logs,
  };

  sendEvent('images_finalized', { images: allImages });
  sendEvent('complete', job.completePayload);

  for (const client of job.clients) {
    if (!client.writableEnded) {
      client.end();
    }
  }
  job.clients.clear();

  // Mantém o estado final em memória por 10 min caso o cliente reconecte logo após o fim
  setTimeout(() => {
    activeCrawls.delete(crawlId);
  }, 10 * 60 * 1000);
});

// Start Express Server with Vite Middleware
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor rodando em http://localhost:${PORT}`);
  });
}

startServer();
