const STOP_WORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'por', 'pela', 'pelo', 'para', 'pra',
  'com', 'sem', 'sob', 'sobre', 'um', 'uma', 'uns', 'umas', 'o', 'a', 'os', 'as', 'e', 'ou', 'mas', 'que',
  'se', 'ao', 'aos', 'seu', 'sua', 'seus', 'suas', 'meu', 'minha', 'este', 'esta', 'esse', 'essa', 'isso',
  'the', 'a', 'an', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'about', 'as', 'of',
  'is', 'are', 'was', 'were', 'it', 'this', 'that', 'jpg', 'jpeg', 'png', 'webp', 'svg', 'gif', 'avif',
  'image', 'images', 'img', 'photo', 'foto', 'fotos', 'picture', 'imagem', 'imagens', 'icon', 'icone', 'ícone',
  'clip', 'clips', 'clipart',
  'asset', 'assets', 'upload', 'uploads', 'wp-content', 'wp', 'static', 'media', 'files', 'default',
  'thumb', 'thumbnail', 'preview', 'src', 'source', 'srcset', 'dimension', 'size', 'full', 'small',
  'medium', 'large', 'scaled', 'cropped', 'http', 'https', 'www', 'com', 'br', 'net', 'org', 'cdn',
  'content', 'conteudos', 'conteudo',
  // Termos inúteis solicitados
  'clique', 'clicar', 'ampliar', 'aqui', 'veja', 'link', 'fig', 'figura', 'figuras',
  'saiba', 'mais', 'acesse', 'confira', 'portal', 'site', 'pagina', 'página', 'titulo', 'título'
]);

const KNOWN_SITE_SUFFIXES = [
  /\s*[-–—|:]\s*só\s+geografia\s*$/i,
  /\s*[-–—|:]\s*so\s+geografia\s*$/i,
];

/**
 * Detecta sufixos repetidos como " - NomeDoSite" ou " | NomeDoSite" entre os títulos das páginas.
 */
export function detectCommonTitleSuffix(titles: string[]): string | null {
  const validTitles = titles.filter((t) => t && t !== 'Sem Título');
  if (validTitles.length < 2) return null;

  const suffixCounts = new Map<string, number>();
  for (const title of validTitles) {
    const match = title.match(/(\s+(?:[-–—|:]|::|•)\s+[^-–—|:]{2,50})$/);
    if (match && match[1]) {
      const suffix = match[1];
      suffixCounts.set(suffix, (suffixCounts.get(suffix) || 0) + 1);
    }
  }

  let bestSuffix: string | null = null;
  let bestCount = 0;
  for (const [suffix, count] of suffixCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestSuffix = suffix;
    }
  }

  if (bestSuffix && bestCount >= 2 && bestCount / validTitles.length >= 0.35) {
    return bestSuffix;
  }

  return null;
}

/**
 * Remove sufixos repetidos de site (ex.: " - Só Geografia") do título da página.
 */
export function cleanPageTitle(rawTitle: string, commonSuffix?: string | null): string {
  if (!rawTitle) return 'Sem Título';
  let cleaned = rawTitle.replace(/\s+/g, ' ').trim();

  if (commonSuffix && cleaned.endsWith(commonSuffix)) {
    cleaned = cleaned.slice(0, -commonSuffix.length).trim();
  }

  for (const pattern of KNOWN_SITE_SUFFIXES) {
    cleaned = cleaned.replace(pattern, '').trim();
  }

  return cleaned || rawTitle.trim() || 'Sem Título';
}

function getPathSegments(imageUrl: string): string[] {
  try {
    const pathname = new URL(imageUrl).pathname.toLowerCase();
    return pathname.split('/').filter(Boolean);
  } catch {
    return (imageUrl || '').toLowerCase().split('/').filter(Boolean);
  }
}

function capitalize(s: string): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function countAccents(s: string): number {
  const matches = s.normalize('NFD').match(/[\u0300-\u036f]/g);
  return matches ? matches.length : 0;
}

function addTokensFromText(
  text: string,
  targetMap: Map<string, string>,
  minLen: number = 3,
  maxAdd?: number
) {
  if (!text) return;
  const clean = text.replace(/[^\p{L}\p{N}\s-]/gu, ' ');
  const tokens = clean.split(/[\s-_,.:;/|()[\]{}]+/).filter((t) => t.length >= minLen);
  let added = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    const asciiLower = stripAccents(lower);

    // Descarta "clip", "image" (inclusive sem acento), e qualquer token com dígito (ex.: image002, geologia3)
    if (
      /\d/.test(lower) ||
      STOP_WORDS.has(lower) ||
      STOP_WORDS.has(asciiLower)
    ) {
      continue;
    }

    const cap = capitalize(lower);
    const existing = targetMap.get(asciiLower);
    if (!existing) {
      targetMap.set(asciiLower, cap);
      added++;
      if (maxAdd && added >= maxAdd) break;
    } else if (countAccents(cap) > countAccents(existing)) {
      // Mantém a versão com acento ("Erupção" no lugar de "Erupcao")
      targetMap.set(asciiLower, cap);
    }
  }
}

function addCategoryToken(targetMap: Map<string, string>, label: string) {
  const key = stripAccents(label.toLowerCase());
  if (!targetMap.has(key)) {
    targetMap.set(key, label);
  }
}

export function extractImageKeywords(
  imageUrl: string,
  alt: string = '',
  filename: string = '',
  pageTitle: string = '',
  tagType: string = 'img',
  nearestHeading: string = '',
  caption: string = ''
): string[] {
  const keywordsMap = new Map<string, string>();

  const lowerUrl = (imageUrl || '').toLowerCase();
  const lowerAlt = (alt || '').toLowerCase();
  const lowerFile = (filename || '').toLowerCase();
  const pathSegments = getPathSegments(imageUrl);

  // 1. Categoria estrutural (com correção de falso positivo para item, user e shop)
  if (lowerUrl.includes('logo') || lowerAlt.includes('logo') || lowerFile.includes('logo')) {
    addCategoryToken(keywordsMap, 'Logotipo');
  }
  if (
    lowerUrl.includes('banner') ||
    lowerAlt.includes('banner') ||
    lowerFile.includes('banner') ||
    pathSegments.includes('hero') ||
    pathSegments.includes('destaque')
  ) {
    addCategoryToken(keywordsMap, 'Banner');
  }
  if (
    lowerUrl.includes('icon') ||
    lowerAlt.includes('icon') ||
    lowerAlt.includes('ícone') ||
    lowerUrl.includes('favicon') ||
    tagType === 'link'
  ) {
    addCategoryToken(keywordsMap, 'Ícone');
  }
  if (tagType === 'background' || pathSegments.includes('background') || lowerFile.startsWith('bg-')) {
    addCategoryToken(keywordsMap, 'Background');
  }
  if (
    pathSegments.includes('product') ||
    pathSegments.includes('products') ||
    pathSegments.includes('produto') ||
    pathSegments.includes('produtos') ||
    pathSegments.includes('shop') ||
    pathSegments.includes('item') ||
    lowerAlt.includes('produto') ||
    lowerFile.includes('produto')
  ) {
    addCategoryToken(keywordsMap, 'Produto');
  }
  if (
    pathSegments.includes('avatar') ||
    pathSegments.includes('user') ||
    pathSegments.includes('users') ||
    pathSegments.includes('perfil') ||
    lowerAlt.includes('perfil') ||
    pathSegments.includes('author')
  ) {
    addCategoryToken(keywordsMap, 'Perfil');
  }
  if (
    pathSegments.includes('gallery') ||
    pathSegments.includes('galeria') ||
    pathSegments.includes('slider') ||
    pathSegments.includes('carousel')
  ) {
    addCategoryToken(keywordsMap, 'Galeria');
  }
  if (pathSegments.includes('badge') || pathSegments.includes('selo') || lowerAlt.includes('selo')) {
    addCategoryToken(keywordsMap, 'Selo');
  }

  // 2. Título da página (limpo) e Heading (<h1>/<h2>) mais próximo SEMPRE entram
  const cleanedTitle = cleanPageTitle(pageTitle);
  if (cleanedTitle && cleanedTitle !== 'Sem Título') {
    addTokensFromText(cleanedTitle, keywordsMap, 3, 4);
  }
  if (nearestHeading) {
    addTokensFromText(nearestHeading, keywordsMap, 3, 4);
  }

  // 3. Texto ALT (ignorando placeholders gerados pelo crawler)
  if (
    alt &&
    !alt.startsWith('Imagem (srcset)') &&
    !alt.startsWith('Fonte da Imagem') &&
    !alt.startsWith('Ícone do Site') &&
    !alt.startsWith('Atributo data-') &&
    !alt.startsWith('Meta Tag Imagem') &&
    !alt.startsWith('Imagem de Fundo CSS') &&
    !alt.startsWith('Imagem (Link <a>)')
  ) {
    addTokensFromText(alt, keywordsMap, 3, 4);
  }

  // 4. Legenda (caption)
  if (caption) {
    addTokensFromText(caption, keywordsMap, 3, 3);
  }

  // 5. Nome do arquivo
  const nameWithoutExt = (filename || '')
    .replace(/\.[a-zA-Z0-9]+$/, '')
    .replace(/^[0-9_-]+/, '')
    .replace(/[0-9a-f]{8,}/gi, '');

  const formattedName = nameWithoutExt
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ');

  addTokensFromText(formattedName, keywordsMap, 3, 3);

  // Fallback
  if (keywordsMap.size === 0) {
    if (tagType === 'svg' || lowerUrl.endsWith('.svg')) {
      addCategoryToken(keywordsMap, 'Vetor');
    } else {
      addCategoryToken(keywordsMap, 'Geografia');
    }
  }

  return Array.from(keywordsMap.values()).slice(0, 8);
}
