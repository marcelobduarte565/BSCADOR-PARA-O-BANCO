import express, { Request, Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import * as cheerio from 'cheerio';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Helper to determine file extension / type from URL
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
  } catch (e) {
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
  } catch (e) {
    return 'imagem';
  }
}

const STOP_WORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'por', 'pela', 'pelo', 'para', 'pra',
  'com', 'sem', 'sob', 'sobre', 'um', 'uma', 'uns', 'umas', 'o', 'a', 'os', 'as', 'e', 'ou', 'mas', 'que',
  'se', 'ao', 'aos', 'seu', 'sua', 'seus', 'suas', 'meu', 'minha', 'este', 'esta', 'esse', 'essa', 'isso',
  'the', 'a', 'an', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'about', 'as', 'of',
  'is', 'are', 'was', 'were', 'it', 'this', 'that', 'jpg', 'jpeg', 'png', 'webp', 'svg', 'gif', 'avif',
  'image', 'img', 'photo', 'foto', 'picture', 'imagem', 'icon', 'icone', 'asset', 'assets', 'upload',
  'uploads', 'wp-content', 'wp', 'static', 'media', 'files', 'default', 'thumb', 'thumbnail', 'preview',
  'src', 'source', 'srcset', 'dimension', 'size', 'full', 'small', 'medium', 'large', 'scaled', 'cropped',
  'http', 'https', 'www', 'com', 'br', 'net', 'org', 'cdn', 'assets', 'content'
]);

function extractKeywords(
  imageUrl: string,
  alt: string = '',
  filename: string = '',
  pageTitle: string = '',
  tagType: string = 'img'
): string[] {
  const keywordsSet = new Set<string>();

  const lowerUrl = (imageUrl || '').toLowerCase();
  const lowerAlt = (alt || '').toLowerCase();
  const lowerFile = (filename || '').toLowerCase();

  // 1. Structural / Category keywords
  if (lowerUrl.includes('logo') || lowerAlt.includes('logo') || lowerFile.includes('logo')) {
    keywordsSet.add('Logotipo');
  }
  if (lowerUrl.includes('banner') || lowerAlt.includes('banner') || lowerFile.includes('banner') || lowerUrl.includes('hero') || lowerUrl.includes('destaque')) {
    keywordsSet.add('Banner');
  }
  if (lowerUrl.includes('icon') || lowerAlt.includes('icon') || lowerAlt.includes('ícone') || lowerUrl.includes('favicon') || tagType === 'link') {
    keywordsSet.add('Ícone');
  }
  if (tagType === 'background' || lowerUrl.includes('background') || lowerUrl.includes('bg-')) {
    keywordsSet.add('Background');
  }
  if (lowerUrl.includes('product') || lowerAlt.includes('produto') || lowerFile.includes('produto') || lowerUrl.includes('prod-') || lowerUrl.includes('shop') || lowerUrl.includes('item')) {
    keywordsSet.add('Produto');
  }
  if (lowerUrl.includes('avatar') || lowerUrl.includes('user') || lowerUrl.includes('perfil') || lowerAlt.includes('perfil') || lowerUrl.includes('author')) {
    keywordsSet.add('Perfil');
  }
  if (lowerUrl.includes('gallery') || lowerUrl.includes('galeria') || lowerUrl.includes('slider') || lowerUrl.includes('carousel')) {
    keywordsSet.add('Galeria');
  }
  if (lowerUrl.includes('badge') || lowerUrl.includes('selo') || lowerAlt.includes('selo') || lowerAlt.includes('certificado')) {
    keywordsSet.add('Selo');
  }

  // 2. Extract from ALT text
  if (alt && !alt.startsWith('Imagem (srcset)') && !alt.startsWith('Fonte da Imagem') && !alt.startsWith('Ícone do Site') && !alt.startsWith('Atributo data-')) {
    const cleanAlt = alt.replace(/[^\p{L}\p{N}\s-]/gu, ' ');
    const altTokens = cleanAlt.split(/[\s-_,.:;/|]+/).filter((t) => t.length > 2);
    for (const token of altTokens) {
      const lower = token.toLowerCase();
      if (!STOP_WORDS.has(lower) && !/^\d+$/.test(lower) && lower.length > 2) {
        keywordsSet.add(capitalize(lower));
      }
    }
  }

  // 3. Extract from Filename
  const nameWithoutExt = filename
    .replace(/\.[a-zA-Z0-9]+$/, '')
    .replace(/^[0-9_-]+/, '')
    .replace(/[0-9a-f]{8,}/gi, '');

  const formattedName = nameWithoutExt
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ');

  const fileTokens = formattedName.split(/\s+/).filter((t) => t.length > 2);
  for (const token of fileTokens) {
    const lower = token.toLowerCase();
    if (/^[0-9a-f]{10,}$/i.test(lower) || /^\d+$/.test(lower)) continue;
    if (!STOP_WORDS.has(lower) && lower.length > 2) {
      keywordsSet.add(capitalize(lower));
    }
  }

  // 4. Extract from Page Title if needed
  if (keywordsSet.size < 3 && pageTitle && pageTitle !== 'Sem Título') {
    const cleanTitle = pageTitle.replace(/[^\p{L}\p{N}\s-]/gu, ' ');
    const titleTokens = cleanTitle.split(/[\s-_,.:;|]+/).filter((t) => t.length > 3);
    for (const token of titleTokens) {
      const lower = token.toLowerCase();
      if (!STOP_WORDS.has(lower) && !/^\d+$/.test(lower)) {
        keywordsSet.add(capitalize(lower));
        if (keywordsSet.size >= 4) break;
      }
    }
  }

  if (keywordsSet.size === 0) {
    if (tagType === 'svg' || lowerUrl.endsWith('.svg')) {
      keywordsSet.add('Vetor');
    } else {
      keywordsSet.add('Imagem');
    }
  }

  return Array.from(keywordsSet).slice(0, 5);
}

function capitalize(s: string): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function resolveUrl(relative: string, base: string): string | null {
  try {
    if (!relative || relative.startsWith('data:') || relative.startsWith('javascript:')) {
      if (relative && relative.startsWith('data:image/')) return relative;
      return null;
    }
    // Handle protocol-relative URLs
    if (relative.startsWith('//')) {
      const baseUrl = new URL(base);
      return `${baseUrl.protocol}${relative}`;
    }
    const resolved = new URL(relative, base);
    return resolved.href;
  } catch (e) {
    return null;
  }
}

// Health check endpoint
app.get('/api/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// OAuth Config endpoint
app.get('/api/auth/config', (req: Request, res: Response) => {
  res.json({
    clientId: process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '',
  });
});

// Download image endpoint with Content-Disposition attachment
app.get('/api/download-image', async (req: Request, res: Response) => {
  const imageUrl = req.query.url as string;
  const customFilename = req.query.filename as string;
  if (!imageUrl || imageUrl.startsWith('data:')) {
    res.status(400).send('URL inválida');
    return;
  }

  try {
    const origin = new URL(imageUrl).origin;
    const response = await fetch(imageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': '*/*',
        'Referer': `${origin}/`,
      },
    });

    if (!response.ok) {
      res.status(response.status).send('Erro ao baixar imagem');
      return;
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const filename = customFilename || getFilename(imageUrl);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);

    const arrayBuffer = await response.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  } catch (err: any) {
    res.status(500).send(`Erro ao baixar: ${err.message}`);
  }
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
    const sheetTitle = title || `Imagens Extraídas - ${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

    // 1. Create a new Spreadsheet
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
                frozenRowCount: 1,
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

    // 2. Prepare Rows with formula =IMAGE("url") and Keywords
    const headers = [
      '#',
      'Miniatura (Fórmula)',
      'Nome do Arquivo',
      'Palavras-chave',
      'Formato',
      'URL Direta da Imagem',
      'Texto Alternativo (ALT)',
      'Tag HTML',
      'Página Onde Foi Encontrada',
      'Título da Página',
      'Data de Extração'
    ];

    const dataRows = images.map((img: any, idx: number) => {
      const escapedUrl = (img.imageUrl || '').replace(/"/g, '""');
      const formula = escapedUrl.startsWith('http') ? `=IMAGE("${escapedUrl}")` : '';
      const kwList = Array.isArray(img.keywords) && img.keywords.length > 0
        ? img.keywords.join(', ')
        : extractKeywords(img.imageUrl, img.alt, img.filename, img.pageTitle, img.tagType).join(', ');

      return [
        idx + 1,
        formula,
        img.filename || '',
        kwList,
        img.fileType || '',
        img.imageUrl || '',
        img.alt || '',
        img.tagType || '',
        img.pageUrl || '',
        img.pageTitle || '',
        img.foundAt ? new Date(img.foundAt).toLocaleString('pt-BR') : ''
      ];
    });

    const values = [headers, ...dataRows];

    // 3. Write data with USER_ENTERED to parse formulas
    const encodedRange = encodeURIComponent("'Imagens Extraídas'!A1");
    const appendRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values,
        }),
      }
    );

    if (!appendRes.ok) {
      const errText = await appendRes.text();
      console.error('Error writing spreadsheet values:', errText);
      res.status(appendRes.status).json({ error: `Erro ao preencher os dados da planilha: ${errText}` });
      return;
    }

    // 4. Format the spreadsheet (Header colors, row heights for images, auto column resize)
    const batchRequests: any[] = [
      // Format Header Row (Dark Indigo background, white bold text)
      {
        repeatCell: {
          range: {
            sheetId: 0,
            startRowIndex: 0,
            endRowIndex: 1,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.28, green: 0.35, blue: 0.85 }, // Indigo/Blue
              textFormat: {
                foregroundColor: { red: 1.0, green: 1.0, blue: 1.0 },
                bold: true,
                fontSize: 10,
              },
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      // Set column B (Miniatura) width to 85px
      {
        updateDimensionProperties: {
          range: {
            sheetId: 0,
            dimension: 'COLUMNS',
            startIndex: 1,
            endIndex: 2,
          },
          properties: {
            pixelSize: 85,
          },
          fields: 'pixelSize',
        },
      },
      // Set row height for data rows so images are clearly visible (60px)
      {
        updateDimensionProperties: {
          range: {
            sheetId: 0,
            dimension: 'ROWS',
            startIndex: 1,
            endIndex: images.length + 1,
          },
          properties: {
            pixelSize: 60,
          },
          fields: 'pixelSize',
        },
      },
      // Align image column to center & middle
      {
        repeatCell: {
          range: {
            sheetId: 0,
            startRowIndex: 1,
            endRowIndex: images.length + 1,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: {
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields: 'userEnteredFormat(horizontalAlignment,verticalAlignment)',
        },
      },
      // Auto-resize other columns (from column C to K)
      {
        autoResizeDimensions: {
          dimensions: {
            sheetId: 0,
            dimension: 'COLUMNS',
            startIndex: 2,
            endIndex: 11,
          },
        },
      },
    ];

    await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: batchRequests,
      }),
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

// Image Proxy route to bypass CORS/Referrer blocks for previews
app.get('/api/proxy-image', async (req: Request, res: Response) => {
  const imageUrl = req.query.url as string;
  if (!imageUrl || imageUrl.startsWith('data:')) {
    res.status(400).send('URL inválida');
    return;
  }

  try {
    const origin = new URL(imageUrl).origin;
    const response = await fetch(imageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        'Referer': `${origin}/`,
        'Sec-Ch-Ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': 'image',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'cross-site',
      },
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
    res.status(500).send(`Erro proxy: ${error.message}`);
  }
});

// SSE Route for Streaming Crawler Progress & Live Results
app.get('/api/crawl/stream', async (req: Request, res: Response) => {
  const targetUrlStr = req.query.url as string;
  const maxPages = Math.min(parseInt(req.query.maxPages as string || '20', 10), 100);
  const sameDomainOnly = req.query.sameDomainOnly !== 'false';
  const extractBackgrounds = req.query.extractBackgrounds !== 'false';
  const mode = (req.query.mode as string) === 'single' ? 'single' : 'site';

  if (!targetUrlStr) {
    res.status(400).json({ error: 'Parâmetro url é obrigatório' });
    return;
  }

  let formattedStartUrl = targetUrlStr.trim();
  if (!formattedStartUrl.startsWith('http://') && !formattedStartUrl.startsWith('https://')) {
    formattedStartUrl = 'https://' + formattedStartUrl;
  }

  let targetHost = '';
  try {
    const parsed = new URL(formattedStartUrl);
    targetHost = parsed.hostname;
  } catch (err) {
    res.status(400).json({ error: 'URL do site inválida' });
    return;
  }

  // Configure SSE Headers with proxy buffering disabled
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
    } catch (err) {
      // socket closed or error writing
    }
  };

  // Heartbeat ping to keep connection alive through proxies
  const heartbeat = setInterval(() => {
    if (isClosed || res.writableEnded) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(': keep-alive\n\n');
    } catch (err) {
      clearInterval(heartbeat);
    }
  }, 15000);

  const visitedUrls = new Set<string>();
  const queue: string[] = [formattedStartUrl];
  const foundImagesMap = new Map<string, any>(); // key: imageUrl + pageUrl
  const logs: string[] = [];

  const addLog = (msg: string) => {
    const timeStr = new Date().toLocaleTimeString('pt-BR');
    const logLine = `[${timeStr}] ${msg}`;
    logs.push(logLine);
    sendEvent('log', { message: logLine });
  };

  addLog(`Iniciando escaneamento de: ${formattedStartUrl}`);
  addLog(`Modo: ${mode === 'single' ? 'Página Única' : 'Varredura Completa do Site'}`);
  addLog(`Limite de páginas: ${mode === 'single' ? 1 : maxPages}`);

  sendEvent('init', {
    status: 'crawling',
    targetUrl: formattedStartUrl,
    maxPages: mode === 'single' ? 1 : maxPages,
  });

  let pagesCrawled = 0;
  const pageLimit = mode === 'single' ? 1 : maxPages;

  while (queue.length > 0 && pagesCrawled < pageLimit) {
    if (isClosed) break;
    const currentUrl = queue.shift()!;
    
    // Normalize URL before visiting
    let cleanUrl = currentUrl;
    try {
      const u = new URL(currentUrl);
      u.hash = ''; // strip fragment
      cleanUrl = u.href;
    } catch (e) {
      continue;
    }

    if (visitedUrls.has(cleanUrl)) continue;
    visitedUrls.add(cleanUrl);
    pagesCrawled++;

    addLog(`Analisando página [${pagesCrawled}/${pageLimit}]: ${cleanUrl}`);

    sendEvent('page_start', {
      currentPageUrl: cleanUrl,
      pagesCrawled,
      totalPagesQueued: queue.length + visitedUrls.size,
    });

    try {
      const parsedOrigin = new URL(cleanUrl).origin;
      const response = await fetch(cleanUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
          'Cache-Control': 'max-age=0',
          'Sec-Ch-Ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
          'Sec-Ch-Ua-Mobile': '?0',
          'Sec-Ch-Ua-Platform': '"Windows"',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-User': '?1',
          'Upgrade-Insecure-Requests': '1',
          'Referer': `${parsedOrigin}/`,
        },
        signal: AbortSignal.timeout(12000), // 12 seconds timeout per page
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
      const pageTitle = $('title').text().trim() || 'Sem Título';

      let imagesFromPage = 0;

      // 1. Process <img> tags
      $('img').each((_, el) => {
        const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-original') || $(el).attr('data-lazy-src') || $(el).attr('data-image');
        const alt = $(el).attr('alt') || $(el).attr('title') || $(el).attr('aria-label') || '';
        
        if (src) {
          const absoluteImgUrl = resolveUrl(src, cleanUrl);
          if (absoluteImgUrl) {
            const key = `${absoluteImgUrl}||${cleanUrl}`;
            if (!foundImagesMap.has(key)) {
              const filename = getFilename(absoluteImgUrl);
              const imgObj = {
                id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                pageTitle,
                alt: alt.trim(),
                keywords: extractKeywords(absoluteImgUrl, alt.trim(), filename, pageTitle, 'img'),
                tagType: 'img',
                fileType: getFileType(absoluteImgUrl),
                filename,
                foundAt: new Date().toISOString(),
              };
              foundImagesMap.set(key, imgObj);
              imagesFromPage++;
              sendEvent('image_found', imgObj);
            }
          }
        }

        // Process srcset in img
        const srcset = $(el).attr('srcset');
        if (srcset) {
          const srcsetUrls = srcset.split(',').map(item => item.trim().split(' ')[0]);
          for (const sUrl of srcsetUrls) {
            const absoluteImgUrl = resolveUrl(sUrl, cleanUrl);
            if (absoluteImgUrl) {
              const key = `${absoluteImgUrl}||${cleanUrl}`;
              if (!foundImagesMap.has(key)) {
                const filename = getFilename(absoluteImgUrl);
                const altText = alt.trim() ? `${alt.trim()} (srcset)` : 'Imagem (srcset)';
                const imgObj = {
                  id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  pageTitle,
                  alt: altText,
                  keywords: extractKeywords(absoluteImgUrl, alt.trim(), filename, pageTitle, 'srcset'),
                  tagType: 'srcset',
                  fileType: getFileType(absoluteImgUrl),
                  filename,
                  foundAt: new Date().toISOString(),
                };
                foundImagesMap.set(key, imgObj);
                imagesFromPage++;
                sendEvent('image_found', imgObj);
              }
            }
          }
        }
      });

      // 2. Process <source> tags (inside <picture>)
      $('source').each((_, el) => {
        const srcset = $(el).attr('srcset') || $(el).attr('src');
        if (srcset) {
          const srcsetUrls = srcset.split(',').map(item => item.trim().split(' ')[0]);
          for (const sUrl of srcsetUrls) {
            const absoluteImgUrl = resolveUrl(sUrl, cleanUrl);
            if (absoluteImgUrl) {
              const key = `${absoluteImgUrl}||${cleanUrl}`;
              if (!foundImagesMap.has(key)) {
                const filename = getFilename(absoluteImgUrl);
                const imgObj = {
                  id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  pageTitle,
                  alt: 'Fonte da Imagem (<picture>)',
                  keywords: extractKeywords(absoluteImgUrl, '', filename, pageTitle, 'source'),
                  tagType: 'source',
                  fileType: getFileType(absoluteImgUrl),
                  filename,
                  foundAt: new Date().toISOString(),
                };
                foundImagesMap.set(key, imgObj);
                imagesFromPage++;
                sendEvent('image_found', imgObj);
              }
            }
          }
        }
      });

      // 3. Process CSS background-image in inline style attributes if requested
      if (extractBackgrounds) {
        $('[style*="background"]').each((_, el) => {
          const styleAttr = $(el).attr('style') || '';
          const bgMatches = styleAttr.match(/url\(['"]?([^'"]+)['"]?\)/g);
          if (bgMatches) {
            for (const match of bgMatches) {
              const rawUrl = match.replace(/url\(['"]?/, '').replace(/['"]?\)/, '');
              const absoluteImgUrl = resolveUrl(rawUrl, cleanUrl);
              if (absoluteImgUrl && !absoluteImgUrl.startsWith('data:font')) {
                const key = `${absoluteImgUrl}||${cleanUrl}`;
                if (!foundImagesMap.has(key)) {
                  const filename = getFilename(absoluteImgUrl);
                  const imgObj = {
                    id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                    imageUrl: absoluteImgUrl,
                    pageUrl: cleanUrl,
                    pageTitle,
                    alt: 'Imagem de Fundo CSS (background-image)',
                    keywords: extractKeywords(absoluteImgUrl, 'Background', filename, pageTitle, 'background'),
                    tagType: 'background',
                    fileType: getFileType(absoluteImgUrl),
                    filename,
                    foundAt: new Date().toISOString(),
                  };
                  foundImagesMap.set(key, imgObj);
                  imagesFromPage++;
                  sendEvent('image_found', imgObj);
                }
              }
            }
          }
        });
      }

      // 4. Extract favicon / icons & Meta images (og:image, twitter:image)
      $('link[rel*="icon"], link[rel*="apple-touch-icon"]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) {
          const absoluteImgUrl = resolveUrl(href, cleanUrl);
          if (absoluteImgUrl) {
            const key = `${absoluteImgUrl}||${cleanUrl}`;
            if (!foundImagesMap.has(key)) {
              const filename = getFilename(absoluteImgUrl);
              const imgObj = {
                id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                pageTitle,
                alt: 'Ícone do Site (Favicon / Icon)',
                keywords: extractKeywords(absoluteImgUrl, 'Ícone Favicon', filename, pageTitle, 'link'),
                tagType: 'link',
                fileType: getFileType(absoluteImgUrl),
                filename,
                foundAt: new Date().toISOString(),
              };
              foundImagesMap.set(key, imgObj);
              imagesFromPage++;
              sendEvent('image_found', imgObj);
            }
          }
        }
      });

      $('meta[property="og:image"], meta[name="og:image"], meta[name="twitter:image"], meta[property="twitter:image"]').each((_, el) => {
        const content = $(el).attr('content');
        if (content) {
          const absoluteImgUrl = resolveUrl(content, cleanUrl);
          if (absoluteImgUrl) {
            const key = `${absoluteImgUrl}||${cleanUrl}`;
            if (!foundImagesMap.has(key)) {
              const filename = getFilename(absoluteImgUrl);
              const imgObj = {
                id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                imageUrl: absoluteImgUrl,
                pageUrl: cleanUrl,
                pageTitle,
                alt: 'Meta Tag Imagem (og:image / twitter:image)',
                keywords: extractKeywords(absoluteImgUrl, 'Redes Sociais Meta Imagem', filename, pageTitle, 'meta'),
                tagType: 'meta',
                fileType: getFileType(absoluteImgUrl),
                filename,
                foundAt: new Date().toISOString(),
              };
              foundImagesMap.set(key, imgObj);
              imagesFromPage++;
              sendEvent('image_found', imgObj);
            }
          }
        }
      });

      // 5. Extract <a> links that point directly to image URLs
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) {
          const absoluteImgUrl = resolveUrl(href, cleanUrl);
          if (absoluteImgUrl) {
            const isImageExtension = /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl);
            const isImagePath = absoluteImgUrl.includes('/images/') || absoluteImgUrl.includes('/img/') || absoluteImgUrl.includes('/media/');
            
            if (isImageExtension || isImagePath) {
              const key = `${absoluteImgUrl}||${cleanUrl}`;
              if (!foundImagesMap.has(key)) {
                const linkText = $(el).text().trim() || $(el).attr('title') || '';
                const filename = getFilename(absoluteImgUrl);
                const imgObj = {
                  id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                  imageUrl: absoluteImgUrl,
                  pageUrl: cleanUrl,
                  pageTitle,
                  alt: linkText ? `Link: ${linkText}` : 'Imagem (Link <a>)',
                  keywords: extractKeywords(absoluteImgUrl, linkText, filename, pageTitle, 'a'),
                  tagType: 'a',
                  fileType: getFileType(absoluteImgUrl),
                  filename,
                  foundAt: new Date().toISOString(),
                };
                foundImagesMap.set(key, imgObj);
                imagesFromPage++;
                sendEvent('image_found', imgObj);
              }
            }
          }
        }
      });

      // 6. Extract elements with data-* attributes pointing to images
      $('[data-src], [data-original], [data-lazy], [data-bg], [data-image], [data-high-res]').each((_, el) => {
        const attribs = (el as any).attribs || {};
        for (const [attrName, attrVal] of Object.entries(attribs)) {
          if (attrName.startsWith('data-') && typeof attrVal === 'string' && attrVal) {
            const absoluteImgUrl = resolveUrl(attrVal, cleanUrl);
            if (absoluteImgUrl) {
              const isImg = /\.(png|jpg|jpeg|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(absoluteImgUrl) || absoluteImgUrl.includes('/images/');
              if (isImg) {
                const key = `${absoluteImgUrl}||${cleanUrl}`;
                if (!foundImagesMap.has(key)) {
                  const filename = getFilename(absoluteImgUrl);
                  const imgObj = {
                    id: `img_${foundImagesMap.size + 1}_${Date.now()}`,
                    imageUrl: absoluteImgUrl,
                    pageUrl: cleanUrl,
                    pageTitle,
                    alt: `Atributo ${attrName}`,
                    keywords: extractKeywords(absoluteImgUrl, attrName, filename, pageTitle, attrName),
                    tagType: attrName,
                    fileType: getFileType(absoluteImgUrl),
                    filename,
                    foundAt: new Date().toISOString(),
                  };
                  foundImagesMap.set(key, imgObj);
                  imagesFromPage++;
                  sendEvent('image_found', imgObj);
                }
              }
            }
          }
        }
      });

      addLog(`Página concluída: +${imagesFromPage} imagens encontradas.`);

      // 5. If site mode is active, discover internal links to continue crawling
      if (mode === 'site' && pagesCrawled < pageLimit) {
        $('a[href]').each((_, el) => {
          const href = $(el).attr('href');
          if (href) {
            const absoluteLink = resolveUrl(href, cleanUrl);
            if (absoluteLink) {
              try {
                const linkParsed = new URL(absoluteLink);
                // Check if link is on same host or domain
                const isSameDomain = linkParsed.hostname === targetHost || linkParsed.hostname.endsWith('.' + targetHost);
                
                // Exclude static assets or non-HTML files from link queue
                const pathname = linkParsed.pathname.toLowerCase();
                const isStaticAsset = /\.(png|jpg|jpeg|gif|webp|svg|pdf|zip|rar|mp4|mp3|doc|docx|xls|xlsx|css|js|json|xml)$/.test(pathname);

                if ((!sameDomainOnly || isSameDomain) && !isStaticAsset) {
                  linkParsed.hash = ''; // strip hash
                  const cleanLink = linkParsed.href;
                  if (!visitedUrls.has(cleanLink) && !queue.includes(cleanLink)) {
                    queue.push(cleanLink);
                  }
                }
              } catch (e) {
                // ignore invalid link
              }
            }
          }
        });
      }

    } catch (pageError: any) {
      addLog(`Erro ao acessar ${cleanUrl}: ${pageError.message || 'Falha de requisição'}`);
    }
  }

  addLog(`Varredura finalizada. Total de páginas analisadas: ${pagesCrawled}. Total de imagens: ${foundImagesMap.size}`);

  clearInterval(heartbeat);

  sendEvent('complete', {
    status: 'completed',
    pagesCrawled,
    totalImagesFound: foundImagesMap.size,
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
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor rodando em http://localhost:${PORT}`);
  });
}

startServer();
