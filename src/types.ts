export interface ImagePageRef {
  url: string;
  title: string;
}

export interface ExtractedImage {
  id: string;
  imageUrl: string;
  pageUrl: string;
  pageTitle: string;
  pages: ImagePageRef[];
  occurrences: number;
  alt: string;
  caption?: string;
  nearestHeading?: string;
  sourceCredit?: string;
  keywords?: string[];
  tagType: 'img' | 'srcset' | 'background' | 'svg' | 'link' | 'source' | 'meta' | 'a' | string;
  fileType: string;
  filename: string;
  dimensions?: { width: number; height: number };
  fileSize?: string;
  foundAt: string;
  isBoilerplate?: boolean;
  boilerplateReason?: string;
  // Optional on-demand Gemini AI enrichment
  aiDescription?: string;
  aiType?: 'mapa' | 'gráfico' | 'foto' | 'esquema' | 'tabela' | 'ilustração' | 'outro';
  aiThemes?: string[];
  aiSource?: string | null;
}

export interface CrawlOptions {
  targetUrl: string;
  maxPages: number;
  sameDomainOnly: boolean;
  extractBackgrounds: boolean;
  extractSvg: boolean;
  mode: 'single' | 'site';
  pathPrefix: string;
  requestDelayMs: number;
  boilerplateThresholdPercent: number;
  minDimensionPx: number;
}

export interface CrawlProgressData {
  status: 'idle' | 'crawling' | 'stopping' | 'paused' | 'completed' | 'error' | 'stopped';
  pagesCrawled: number;
  pageLimit?: number;
  totalPagesQueued: number;
  currentPageUrl: string;
  totalImagesFound: number;
  uniqueImagesCount: number;
  logs: string[];
  errorMessage?: string;
  interruptedAtPages?: number;
  stopReason?: string;
  hasFatalPageError?: boolean;
}

export interface CrawlStreamEvent {
  type: 'init' | 'snapshot' | 'page_start' | 'image_found' | 'image_updated' | 'images_finalized' | 'page_done' | 'log' | 'complete' | 'error';
  data?: any;
  progress?: CrawlProgressData;
}

export interface DriveFolderSelection {
  id: string;
  name: string;
}
