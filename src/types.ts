export interface ExtractedImage {
  id: string;
  imageUrl: string;
  pageUrl: string;
  pageTitle: string;
  alt: string;
  keywords?: string[];
  tagType: 'img' | 'srcset' | 'background' | 'svg' | 'link' | 'source';
  fileType: string;
  filename: string;
  dimensions?: { width: number; height: number };
  fileSize?: string;
  foundAt: string;
}

export interface CrawlOptions {
  targetUrl: string;
  maxPages: number;
  sameDomainOnly: boolean;
  extractBackgrounds: boolean;
  extractSvg: boolean;
  mode: 'single' | 'site';
}

export interface CrawlProgressData {
  status: 'idle' | 'crawling' | 'paused' | 'completed' | 'error' | 'stopped';
  pagesCrawled: number;
  totalPagesQueued: number;
  currentPageUrl: string;
  totalImagesFound: number;
  uniqueImagesCount: number;
  logs: string[];
  errorMessage?: string;
}

export interface CrawlStreamEvent {
  type: 'init' | 'page_start' | 'image_found' | 'page_done' | 'log' | 'complete' | 'error';
  data?: any;
  progress?: CrawlProgressData;
}
