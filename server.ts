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

// Cliente Gemini inicializado apenas no servidor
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
    // Trata http e https como iguais na chave de deduplicação
    u.protocol = 'http:';
    return u.href;
  } catch {
    return urlStr.split('#')[0].replace(/^https:\/\//i, 'http://');
  }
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

function extractNearestHeading($: cheerio.CheerioAPI, el: any): string {
  const $el = $(el);

  // Procura heading dentro de ancestrais próximos (figure, article, section, div, td)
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

function extractCaptionText($: cheerio.CheerioAPI, el: any): string {
  const $el = $(el);

  // 1. <figcaption> dentro de <figure>
  const figure = $el.closest('figure');
  if (figure.length > 0) {
    const figcap = figure.find('figcaption').first().text().replace(/\s+/g, ' ').trim();
    if (figcap && figcap.length <= 200) {
      return figcap;
    }
  }

  // 2. Irmão imediato (seguinte ou anterior) com até 200 caracteres
  const nextText = $el.next().clone().find('script, style').remove().end().text().replace(/\s+/g, ' ').trim();
  if (nextText && nextText.length >= 3 && nextText.length <= 200) {
    return nextText;
  }

  const prevText = $el.prev().clone().find('script, style').remove().end().text().replace(/\s+/g, ' ').trim();
  if (prevText && prevText.length >= 3 && prevText.length <= 200) {
    return prevText;
  }

  // 3. Elemento pai imediato com até 200 caracteres
  const parent = $el.parent();
  const parentTag = (parent[0] as any)?.tagName?.toLowerCase();
  if (parent.length > 0 && parentTag !== 'body' && parentTag !== 'html' && parentTag !== 'a') {
    const parentText = parent.clone().find('script, style').remove().end().text().replace(/\s+/g, ' ').trim();
    if (parentText && parentText.length >= 3 && parentText.length <= 200) {
      return parentText;
    }
  }

  return '';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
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

  // Executa com concorrência limitada (3 em paralelo)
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

// Export directly to Google Sheets via Google Sheets API v4
app.post('/api/export-sheets', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;

  if (!token) {
    res.status(401).json({ error: 'Token de acesso Google OAuth não fornecido.' });
    return;
  }

  const { images, title } = req.body;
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

    // 1. Create a new Spreadsheet with 2 tabs: "Imagens Extraídas" e "Por tema"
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
              gridProperties: {
                frozenRowCount: 2,
              },
            },
          },
          {
            properties: {
              sheetId: 1,
              title: 'Por tema',
              gridProperties: {
                frozenRowCount: 2,
              },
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
    const spreadsheetId = createData.spreadsheetId;

    const warningNotice = 'Imagens de terceiros — verificar direitos e citar a fonte antes de republicar.';

    // 2. Aba 1: Nova ordem de colunas solicitada
    const headersTab1 = [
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
      const tipoText = img.aiType || img.fileType || '';
      const legendaText = img.caption || img.alt || '';
      const occurrencesCount = img.occurrences || (Array.isArray(img.pages) ? img.pages.length : 1);

      return [
        idx + 1,
        formula,
        img.aiDescription || '',
        tipoText,
        mergedThemes,
        legendaText,
        dimsText,
        img.filename || '',
        img.imageUrl || '',
        img.pageUrl || '',
        img.pageTitle || '',
        occurrencesCount,
        img.aiSource || '',
        img.foundAt ? new Date(img.foundAt).toLocaleString('pt-BR') : '',
      ];
    });

    const valuesTab1 = [[warningNotice], headersTab1, ...dataRowsTab1];

    // 3. Aba 2: "Por tema" agrupada pelo título da página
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
          img.aiType || img.fileType || '',
          mergedThemes,
          img.caption || img.alt || '',
          img.dimensions ? `${img.dimensions.width}×${img.dimensions.height}` : '',
          img.imageUrl || '',
          img.pageUrl || '',
          img.aiSource || '',
        ]);
      }
    }

    const valuesTab2 = [[warningNotice], headersTab2, ...dataRowsTab2];

    // Escreve as duas abas via batchUpdate de valores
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
      // Mescla linha 1 (aviso) nas duas abas
      {
        mergeCells: {
          range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 14 },
          mergeType: 'MERGE_ALL',
        },
      },
      {
        mergeCells: {
          range: { sheetId: 1, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 11 },
          mergeType: 'MERGE_ALL',
        },
      },
      // Estilo linha 1 (aviso amarelo/âmbar) - Aba 1
      {
        repeatCell: {
          range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 14 },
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
      // Estilo linha 1 (aviso) - Aba 2
      {
        repeatCell: {
          range: { sheetId: 1, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 11 },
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
      // Cabeçalho linha 2 - Aba 1
      {
        repeatCell: {
          range: { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 14 },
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
      // Cabeçalho linha 2 - Aba 2
      {
        repeatCell: {
          range: { sheetId: 1, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 11 },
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
      // Largura coluna Miniatura (B na aba 1, C na aba 2)
      {
        updateDimensionProperties: {
          range: { sheetId: 0, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 },
          properties: { pixelSize: 90 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: 1, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 },
          properties: { pixelSize: 90 },
          fields: 'pixelSize',
        },
      },
      // Altura das linhas de dados (64px) nas duas abas
      {
        updateDimensionProperties: {
          range: { sheetId: 0, dimension: 'ROWS', startIndex: 2, endIndex: images.length + 2 },
          properties: { pixelSize: 64 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId: 1, dimension: 'ROWS', startIndex: 2, endIndex: dataRowsTab2.length + 2 },
          properties: { pixelSize: 64 },
          fields: 'pixelSize',
        },
      },
      // Auto-resize colunas de texto
      {
        autoResizeDimensions: {
          dimensions: { sheetId: 0, dimension: 'COLUMNS', startIndex: 2, endIndex: 14 },
        },
      },
      {
        autoResizeDimensions: {
          dimensions: { sheetId: 1, dimension: 'COLUMNS', startIndex: 0, endIndex: 2 },
        },
      },
      {
        autoResizeDimensions: {
          dimensions: { sheetId: 1, dimension: 'COLUMNS', startIndex: 3, endIndex: 11 },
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

    res.json({
      success: true,
      spreadsheetId,
      spreadsheetUrl,
      title: sheetTitle,
      totalExported: images.length,
    });
  } catch (error: any) {
    console.error('Google Sheets export failed:', error);
    res.status(500).json({ error: error.message || 'Erro ao exportar para o Google Sheets' });
  }
});

// SSE Route for Streaming Crawler Progress & Live Results
app.get('/api/crawl/stream', async (req: Request, res: Response) => {
  const targetUrlStr = req.query.url as string;
  const maxPages = Math.min(Math.max(parseInt((req.query.maxPages as string) || '20', 10) || 20, 1), 500);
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

  const targetHost = startParsed.hostname;
  const startOrigin = startParsed.origin;

  // Reinicia allowlist da sessão com o domínio alvo
  clearAllowedDomains();
  addAllowedDomain(targetHost);

  // Configure SSE Headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let isClosed = false;
  req.on('close', () => {
    isClosed = true;
  });

  const sendEvent = (event: string, data: any) => {
    if (isClosed || res.writableEnded) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (typeof (res as any).flush === 'function') {
        (res as any).flush();
      }
    } catch {
      // socket fechado
    }
  };

  const heartbeat = setInterval(() => {
    if (isClosed || res.writableEnded) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(': keep-alive\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 15000);

  const visitedUrls = new Set<string>();
  const visitedPageTitles: string[] = [];
  const queue: string[] = [startParsed.href];
  const skippedRobotsLogged = new Set<string>();
  const foundImagesMap = new Map<string, any>(); // key: normalizeImageKey(imageUrl)
  const logs: string[] = [];

  const addLog = (msg: string) => {
    const timeStr = new Date().toLocaleTimeString('pt-BR');
    const logLine = `[${timeStr}] ${msg}`;
    logs.push(logLine);
    sendEvent('log', { message: logLine });
  };

  addLog(`Iniciando escaneamento de: ${startParsed.href}`);
  addLog(`Modo: ${mode === 'single' ? 'Página Única' : 'Varredura Completa do Site'}`);
  addLog(`Limite de páginas: ${mode === 'single' ? 1 : maxPages} • Intervalo: ${requestDelayMs} ms`);
  if (pathPrefix) {
    addLog(`Restrição de caminho ativa: ${pathPrefix} (página inicial sempre visitada)`);
  }

  // Lê /robots.txt do domínio no início
  const { policy: robotsPolicy, found: robotsFound } = await fetchRobotsPolicy(startOrigin);
  addLog(
    robotsFound
      ? `robots.txt carregado para ${startOrigin} (regras de User-agent: * aplicadas).`
      : `robots.txt não encontrado em ${startOrigin}; prosseguindo normalmente.`
  );

  const pageLimit = mode === 'single' ? 1 : maxPages;

  sendEvent('init', {
    status: 'crawling',
    targetUrl: startParsed.href,
    maxPages: pageLimit,
  });

  let pagesCrawled = 0;

  const registerImage = (params: {
    imageUrl: string;
    pageUrl: string;
    rawPageTitle: string;
    alt: string;
    tagType: string;
    nearestHeading: string;
    caption: string;
  }): boolean => {
    const { imageUrl, pageUrl, rawPageTitle, alt, tagType, nearestHeading, caption } = params;
    addAllowedDomain(imageUrl);

    const key = normalizeImageKey(imageUrl);
    const cleanedTitle = cleanPageTitle(rawPageTitle);
    const existing = foundImagesMap.get(key);

    if (existing) {
      const alreadyOnPage = existing.pages.some((p: { url: string }) => p.url === pageUrl);
      if (!alreadyOnPage) {
        existing.pages.push({ url: pageUrl, title: cleanedTitle });
        existing.occurrences = existing.pages.length;

        // Enriquece alt/caption se o primeiro registro não tinha
        if (!existing.alt && alt) existing.alt = alt;
        if (!existing.caption && caption) existing.caption = caption;
        if (!existing.nearestHeading && nearestHeading) existing.nearestHeading = nearestHeading;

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
      id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
      imageUrl,
      pageUrl,
      pageTitle: cleanedTitle,
      rawPageTitle,
      pages: [{ url: pageUrl, title: cleanedTitle }],
      occurrences: 1,
      alt,
      caption,
      nearestHeading,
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

    foundImagesMap.set(key, imgObj);
    sendEvent('image_found', imgObj);
    return true;
  };

  while (queue.length > 0 && pagesCrawled < pageLimit) {
    if (isClosed) break;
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

    // Valida SSRF antes de acessar cada página
    try {
      await validateSafeExternalUrl(cleanUrl, { requireAllowlist: false });
    } catch (ssrfErr: any) {
      addLog(`URL bloqueada por segurança (${cleanUrl}): ${ssrfErr.message}`);
      continue;
    }

    // Respeita robots.txt (a página inicial ou páginas descobertas)
    if (!robotsPolicy.isAllowed(cleanUrl)) {
      if (!skippedRobotsLogged.has(cleanUrl)) {
        skippedRobotsLogged.add(cleanUrl);
        addLog(`Pulada por robots.txt (Disallow): ${cleanUrl}`);
      }
      continue;
    }

    // Intervalo educado entre requisições de página
    if (pagesCrawled > 0) {
      await sleep(requestDelayMs);
      if (isClosed) break;
    }

    visitedUrls.add(cleanUrl);
    addAllowedDomain(cleanUrl);
    pagesCrawled++;

    addLog(`Analisando página [${pagesCrawled}/${pageLimit}]: ${cleanUrl}`);

    sendEvent('page_start', {
      currentPageUrl: cleanUrl,
      pagesCrawled,
      totalPagesQueued: queue.length + visitedUrls.size,
    });

    try {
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

      if (!response.ok) {
        addLog(`Aviso: Página retornou status HTTP ${response.status}: ${cleanUrl}`);
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        addLog(`Página ignorada (não é HTML): ${contentType}`);
        continue;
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
        const caption = extractCaptionText($, el);

        if (src) {
          const absoluteImgUrl = resolveUrl(src, cleanUrl);
          if (absoluteImgUrl) {
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                rawPageTitle,
                alt,
                tagType: 'img',
                nearestHeading,
                caption,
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
            const absoluteImgUrl = resolveUrl(sUrl, cleanUrl);
            if (absoluteImgUrl) {
              const altText = alt ? `${alt} (srcset)` : 'Imagem (srcset)';
              if (
                registerImage({
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  rawPageTitle,
                  alt: altText,
                  tagType: 'srcset',
                  nearestHeading,
                  caption,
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
          const caption = extractCaptionText($, el);
          const srcsetUrls = srcset.split(',').map((item) => item.trim().split(' ')[0]);
          for (const sUrl of srcsetUrls) {
            const absoluteImgUrl = resolveUrl(sUrl, cleanUrl);
            if (absoluteImgUrl) {
              if (
                registerImage({
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  rawPageTitle,
                  alt: 'Fonte da Imagem (<picture>)',
                  tagType: 'source',
                  nearestHeading,
                  caption,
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
            const caption = extractCaptionText($, el);
            for (const match of bgMatches) {
              const rawUrl = match.replace(/url\(['"]?/, '').replace(/['"]?\)/, '');
              const absoluteImgUrl = resolveUrl(rawUrl, cleanUrl);
              if (absoluteImgUrl && !absoluteImgUrl.startsWith('data:font')) {
                if (
                  registerImage({
                    imageUrl: absoluteImgUrl,
                    pageUrl: cleanUrl,
                    rawPageTitle,
                    alt: 'Imagem de Fundo CSS (background-image)',
                    tagType: 'background',
                    nearestHeading,
                    caption,
                  })
                ) {
                  newImagesFromPage++;
                }
              }
            }
          }
        });
      }

      // 4. Favicons & Meta images (og:image, twitter:image) - marcadas como lixo
      $('link[rel*="icon"], link[rel*="apple-touch-icon"]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) {
          const absoluteImgUrl = resolveUrl(href, cleanUrl);
          if (absoluteImgUrl) {
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                rawPageTitle,
                alt: 'Ícone do Site (Favicon / Icon)',
                tagType: 'link',
                nearestHeading: '',
                caption: '',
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
          const absoluteImgUrl = resolveUrl(content, cleanUrl);
          if (absoluteImgUrl) {
            if (
              registerImage({
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                rawPageTitle,
                alt: 'Meta Tag Imagem (og:image / twitter:image)',
                tagType: 'meta',
                nearestHeading: '',
                caption: '',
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
          const absoluteImgUrl = resolveUrl(href, cleanUrl);
          if (absoluteImgUrl) {
            const isImageExtension = /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl);
            const isImagePath =
              absoluteImgUrl.includes('/images/') ||
              absoluteImgUrl.includes('/img/') ||
              absoluteImgUrl.includes('/media/');

            if (isImageExtension || isImagePath) {
              const linkText = $(el).text().replace(/\s+/g, ' ').trim() || $(el).attr('title') || '';
              const nearestHeading = extractNearestHeading($, el);
              const caption = extractCaptionText($, el);
              if (
                registerImage({
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  rawPageTitle,
                  alt: linkText ? `Link: ${linkText}` : 'Imagem (Link <a>)',
                  tagType: 'a',
                  nearestHeading,
                  caption,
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
        const caption = extractCaptionText($, el);
        for (const [attrName, attrVal] of Object.entries(attribs)) {
          if (attrName.startsWith('data-') && typeof attrVal === 'string' && attrVal) {
            const absoluteImgUrl = resolveUrl(attrVal, cleanUrl);
            if (absoluteImgUrl) {
              const isImg =
                /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl) ||
                absoluteImgUrl.includes('/images/');
              if (isImg) {
                if (
                  registerImage({
                    imageUrl: absoluteImgUrl,
                    pageUrl: cleanUrl,
                    rawPageTitle,
                    alt: `Atributo ${attrName}`,
                    tagType: attrName,
                    nearestHeading,
                    caption,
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

      // Descoberta de links internos para fila
      if (mode === 'site' && pagesCrawled < pageLimit) {
        $('a[href]').each((_, el) => {
          const href = $(el).attr('href');
          if (!href) return;
          const absoluteLink = resolveUrl(href, cleanUrl);
          if (!absoluteLink) return;

          try {
            const linkParsed = new URL(absoluteLink);
            const isSameDomain =
              linkParsed.hostname === targetHost || linkParsed.hostname.endsWith('.' + targetHost);

            const pathnameLower = linkParsed.pathname.toLowerCase();
            const isStaticAsset = /\.(png|jpg|jpeg|gif|webp|svg|pdf|zip|rar|mp4|mp3|doc|docx|xls|xlsx|css|js|json|xml)$/.test(
              pathnameLower
            );

            // Restringir ao caminho (se configurado)
            const matchesPathPrefix = !pathPrefix || linkParsed.pathname.startsWith(pathPrefix);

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

              if (!visitedUrls.has(cleanLink) && !queue.includes(cleanLink)) {
                queue.push(cleanLink);
              }
            }
          } catch {
            // ignora link inválido
          }
        });
      }
    } catch (pageError: any) {
      addLog(`Erro ao acessar ${cleanUrl}: ${pageError.message || 'Falha de requisição'}`);
    }
  }

  // Pós-processamento final
  const allImages = Array.from(foundImagesMap.values());

  // 1. Limpeza de sufixos repetidos nos títulos e atualização das palavras-chave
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

  // 2. Dimensões reais (busca apenas os primeiros bytes com concorrência máxima de 6)
  if (!isClosed && allImages.length > 0) {
    addLog(`Verificando dimensões reais de ${allImages.length} imagens únicas (6 conexões simultâneas)...`);
    await populateDimensionsBatch(allImages, 6);
    const detectedDims = allImages.filter((i) => Boolean(i.dimensions)).length;
    addLog(`Dimensões identificadas para ${detectedDims}/${allImages.length} imagens.`);
  }

  // 3. Filtro automático de "moldura do site" e imagens pequenas (< minDimensionPx)
  let boilerplateCount = 0;
  for (const img of allImages) {
    if (!img.isBoilerplate && pagesCrawled >= 5) {
      const pct = (img.pages.length / pagesCrawled) * 100;
      if (pct > boilerplateThresholdPercent) {
        img.isBoilerplate = true;
        img.boilerplateReason = `Aparece em ${Math.round(pct)}% das páginas (>${boilerplateThresholdPercent}%)`;
      }
    }

    if (!img.isBoilerplate && img.dimensions) {
      if (img.dimensions.width < minDimensionPx || img.dimensions.height < minDimensionPx) {
        img.isBoilerplate = true;
        img.boilerplateReason = `Menor que ${minDimensionPx}×${minDimensionPx} px (${img.dimensions.width}×${img.dimensions.height})`;
      }
    }

    if (img.isBoilerplate) {
      boilerplateCount++;
    }
  }

  const contentCount = allImages.length - boilerplateCount;
  addLog(
    `Varredura finalizada. ${pagesCrawled} páginas analisadas • ${contentCount} de conteúdo / ${boilerplateCount} descartadas.`
  );

  clearInterval(heartbeat);

  sendEvent('images_finalized', { images: allImages });
  sendEvent('complete', {
    status: 'completed',
    pagesCrawled,
    totalImagesFound: allImages.length,
    contentCount,
    boilerplateCount,
    logs,
  });

  res.end();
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
