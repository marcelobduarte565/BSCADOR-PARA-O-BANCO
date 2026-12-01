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

export function extractImageKeywords(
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

  // 1. Detect Category / Structural keywords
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
    .replace(/[0-9a-f]{8,}/gi, ''); // remove hashes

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

  // 4. Extract from Page Title if we still have few keywords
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

  // Fallback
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
